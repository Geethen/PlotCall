import type { AefTileData } from "../aef/get-tile-data.js";
import { destroyTile } from "../aef/get-tile-data.js";
import type { AnalysisTask, ModelName } from "../onnx/model-runner.js";
import { needsPair } from "../onnx/model-runner.js";
import { ModelRunner } from "../onnx/model-runner.js";
import { loadOrt } from "../onnx/runtime.js";

/** Timing of one pass over the resident tiles. */
export type PassStats = {
  /** The model that ran. */
  model: ModelName;
  /** Number of tiles the pass ran the model on. */
  tiles: number;
  /** Wall time from the start of the pass to the texture writes. */
  ms: number;
  /** Sum of the per-tile model run times. */
  runMs: number;
};

/** What the UI shows about the analysis. */
export type AnalysisStatus = {
  /**
   * Bumped whenever tile textures change. Pass it in
   * `updateTriggers.renderTile` so deck.gl draws the new values.
   */
  renderVersion: number;
  /** Whether ONNX Runtime is loading or a pass is running. */
  busy: boolean;
  /** The last completed pass. */
  lastPass: PassStats | null;
  /** Time to load ONNX Runtime and create the first session. */
  firstSessionMs: number | null;
  /** The last error, if any. */
  error: string | null;
  /** Number of resident tiles. */
  tileCount: number;
  /** Bytes of int8 embeddings held on the CPU by resident tiles. */
  embeddingBytes: number;
  /** Step 3 (for the benchmark): every model run since the page loaded, and the sum of their wall times. */
  runCount: number;
  runMsTotal: number;
};

/**
 * Runs the current {@link AnalysisTask} on every resident tile and writes the
 * results into the tiles' existing textures.
 *
 * deck.gl-raster owns which tiles are loaded; this keeps its own registry of
 * them, added from `getTileData` and removed in `onTileUnload`. A new task
 * starts a pass over the registry: run every tile, then write all the new
 * values in one synchronous step and bump `renderVersion`. Tiles are never
 * refetched and textures never replaced, so nothing blanks. Passes are
 * latest-wins: a task that arrives during a pass abandons it.
 */
export class TileAnalysis {
  private readonly tiles = new Map<string, AefTileData>();
  /** The generation each tile last failed in, so a pass does not retry it. */
  private readonly failedGeneration = new WeakMap<AefTileData, number>();
  private readonly onStatus: (status: AnalysisStatus) => void;
  private runner: Promise<ModelRunner> | null = null;
  private task: AnalysisTask | null = null;
  private generation = 0;
  private passRunning = false;
  private passPending = false;
  private status: AnalysisStatus = {
    renderVersion: 0,
    busy: false,
    lastPass: null,
    firstSessionMs: null,
    error: null,
    tileCount: 0,
    embeddingBytes: 0,
    runCount: 0,
    runMsTotal: 0,
  };

  constructor(onStatus: (status: AnalysisStatus) => void) {
    this.onStatus = onStatus;
  }

  /** The resident tile with `key`, if any. */
  getTile(key: string): AefTileData | undefined {
    return this.tiles.get(key);
  }

  /** Every resident tile. */
  residentTiles(): AefTileData[] {
    return [...this.tiles.values()];
  }

  /**
   * Run the current task on a newly loaded tile, then register it. Called
   * from `getTileData`, so the tile first draws with current values.
   */
  async addTile(tile: AefTileData, signal?: AbortSignal): Promise<void> {
    const task = this.task;
    const generation = this.generation;
    // a two-year task cannot run on a one-year tile (it is about to be replaced by a pair tile)
    if (task && !signal?.aborted && this.isCurrent(tile) && !(needsPair(task) && !tile.embeddings2)) {
      try {
        const runner = await this.getRunner();
        const output = await runner.run(task, tile);
        this.countRun(output.ms);
        this.keepOutput(tile, output.values);
        tile.valueTexture.writeData(output.values);
        tile.result = { model: task.model, generation };
      } catch (error) {
        // The tile still draws its RGB composite
        this.failedGeneration.set(tile, generation);
        this.reportError(error);
      }
    }
    if (signal?.aborted) {
      destroyTile(tile);
      throw signal.reason;
    }
    const previous = this.tiles.get(tile.key);
    this.tiles.set(tile.key, tile);
    if (previous && previous !== tile) {
      // deck.gl replaced the tile's content without unloading it
      destroyTile(previous);
    }
    this.update({});
    if (this.hasStaleTiles()) {
      this.schedulePass();
    }
  }

  /** Unregister a tile and free its resources. Called from `onTileUnload`. */
  removeTile(tile: AefTileData): void {
    if (this.tiles.get(tile.key) === tile) {
      this.tiles.delete(tile.key);
    }
    this.update({});
    destroyTile(tile);
  }

  /** Step 3: which tiles are CURRENT: the year the layer is pinned to and whether it carries the second year. A tile
   *  loaded under an earlier selection is about to be replaced and must neither run a model nor be sampled. */
  private expected: { yearIdx: number; pair: boolean } | null = null;
  setExpected(e: { yearIdx: number; pair: boolean } | null): void {
    this.expected = e;
  }
  /** Whether `tile` matches the current selection (always true until one is set). */
  isCurrent(tile: AefTileData): boolean {
    return !this.expected || (tile.yearIdx === this.expected.yearIdx && !!tile.embeddings2 === this.expected.pair);
  }

  /** Set the task to run on every tile, or `null` to stop running models. */
  setTask(task: AnalysisTask | null): void {
    this.task = task;
    this.generation++;
    if (task) {
      this.schedulePass();
    }
  }

  /** Load ONNX Runtime and the model session `model` (a file name: `similarity`, `clusters_diff`, ...) ahead of the first task. */
  async prepare(model: string): Promise<void> {
    const start = performance.now();
    this.update({ busy: true });
    try {
      const runner = await this.getRunner();
      await runner.prepare(model);
      if (this.status.firstSessionMs === null) {
        this.update({ firstSessionMs: performance.now() - start });
      }
    } catch (error) {
      this.reportError(error);
    } finally {
      this.update({ busy: this.passRunning });
    }
  }

  private getRunner(): Promise<ModelRunner> {
    if (!this.runner) {
      const runner = loadOrt().then((ort) => new ModelRunner(ort));
      this.runner = runner;
      runner.catch(() => {
        // Let the next call try again
        if (this.runner === runner) {
          this.runner = null;
        }
      });
    }
    return this.runner;
  }

  private schedulePass(): void {
    if (this.passRunning) {
      this.passPending = true;
      return;
    }
    this.passRunning = true;
    this.update({ busy: true });
    void this.runPasses();
  }

  private async runPasses(): Promise<void> {
    try {
      do {
        this.passPending = false;
        await this.pass();
      } while (this.passPending || this.hasStaleTiles());
    } catch (error) {
      this.reportError(error);
    } finally {
      this.passRunning = false;
      this.update({ busy: false });
    }
  }

  private hasStaleTiles(): boolean {
    if (!this.task) {
      return false;
    }
    for (const tile of this.tiles.values()) {
      if (
        tile.result?.generation !== this.generation &&
        this.failedGeneration.get(tile) !== this.generation &&
        !(needsPair(this.task) && !tile.embeddings2) &&
        this.isCurrent(tile)
      ) {
        return true;
      }
    }
    return false;
  }

  /** Run the current task on every stale tile, then commit all at once. */
  private async pass(): Promise<void> {
    const task = this.task;
    const generation = this.generation;
    if (!task) {
      return;
    }
    const runner = await this.getRunner();
    const start = performance.now();
    const outputs: [AefTileData, Float32Array][] = [];
    let runMs = 0;
    for (const tile of this.residentTiles()) {
      if (generation !== this.generation) {
        return;
      }
      // Skip tiles done already, or unloaded since the pass started, or one-year tiles under a two-year task
      if (
        tile.result?.generation === generation ||
        this.tiles.get(tile.key) !== tile ||
        (needsPair(task) && !tile.embeddings2) ||
        !this.isCurrent(tile)
      ) {
        continue;
      }
      try {
        const output = await runner.run(task, tile);
        outputs.push([tile, output.values]);
        runMs += output.ms;
        this.countRun(output.ms);
      } catch (error) {
        this.failedGeneration.set(tile, generation);
        this.reportError(error);
      }
    }
    if (generation !== this.generation || outputs.length === 0) {
      return;
    }
    for (const [tile, values] of outputs) {
      if (this.tiles.get(tile.key) !== tile) {
        continue;
      }
      this.keepOutput(tile, values);
      tile.valueTexture.writeData(values);
      tile.result = { model: task.model, generation };
    }
    this.update({
      renderVersion: this.status.renderVersion + 1,
      lastPass: {
        model: task.model,
        tiles: outputs.length,
        ms: performance.now() - start,
        runMs,
      },
    });
  }

  /** The model outputs of resident tiles, kept only when a test asks (window.__labellerKeepOutputs). */
  readonly outputs = new Map<string, Float32Array>();
  private keepOutput(tile: AefTileData, values: Float32Array): void {
    this.lastOutput.set(tile, { values, generation: this.generation });
    if ((globalThis as { __labellerKeepOutputs?: boolean }).__labellerKeepOutputs) this.outputs.set(tile.key, values);
  }
  /** Every tile's latest model output and the task generation it came from (analysis/label-preview.ts reads it). */
  private readonly lastOutput = new WeakMap<AefTileData, { values: Float32Array; generation: number }>();
  /** The output the overlay draws for `tile` under the CURRENT task, or null (none yet, or from an earlier task). */
  outputOf(tile: AefTileData): Float32Array | null {
    const o = this.lastOutput.get(tile);
    return o && o.generation === this.generation && tile.result?.generation === this.generation && this.isCurrent(tile) ? o.values : null;
  }
  private runCount = 0;
  private runMsTotal = 0;
  private countRun(ms: number): void {
    this.runCount++;
    this.runMsTotal += ms;
    this.status = { ...this.status, runCount: this.runCount, runMsTotal: this.runMsTotal };
  }

  private reportError(error: unknown): void {
    console.error(error);
    this.update({
      error: error instanceof Error ? error.message : String(error),
    });
  }

  private update(changes: Partial<AnalysisStatus>): void {
    let embeddingBytes = 0;
    for (const tile of this.tiles.values()) {
      embeddingBytes += tile.embeddings.byteLength;
    }
    this.status = {
      ...this.status,
      ...changes,
      tileCount: this.tiles.size,
      embeddingBytes,
    };
    this.onStatus(this.status);
  }
}
