import { currentBackend, demoteToCpu } from "./runtime.js";
import type { InferenceSession, Tensor } from "onnxruntime-web/webgpu";
import { NUM_BANDS } from "../aef/constants.js";
import type { FeatureSet } from "../aef/dequantize.js";
import { featureDims } from "../aef/dequantize.js";
import type { Ort } from "./runtime.js";

/**
 * Work for one model run: the model and its weights. Step 3: `feature` picks the feature space ("year": one
 * 64-d year as upstream; "diff": 128-d eA ++ (eB - eA), computed in-graph from TWO int8 tiles), and
 * `change` is the per-pixel 1 - cos(eA, eB).
 */
export type AnalysisTask =
  | {
      /** Cosine similarity to one pixel. */
      model: "similarity";
      feature: FeatureSet;
      /** The query pixel's feature vector (`featureDims(feature)` values; UNIT length for `diff`). */
      query: Float32Array;
    }
  | {
      /** Index of the best of `k` centroids: argmax of `centroids . pixel + bias`. */
      model: "clusters";
      feature: FeatureSet;
      /** `k` row-major centroids. */
      centroids: Float32Array;
      /** `k` per-centroid biases: zeros for dot-product (spherical) assignment, -|c|^2/2 for Euclidean. */
      bias: Float32Array;
      /** Number of centroids. */
      k: number;
    }
  | {
      /** Probability from a logistic regression. */
      model: "classifier";
      feature: FeatureSet;
      /** `featureDims(feature)` weights. */
      weights: Float32Array;
      /** The intercept. */
      bias: number;
    }
  | {
      /** 1 - cosine of the two years' embeddings, -1 on nodata. */
      model: "change";
    };

/** The model name of an {@link AnalysisTask}. */
export type ModelName = AnalysisTask["model"];

/** The ONNX file a task runs: `<model>` or `<model>_diff`. */
export const sessionName = (task: AnalysisTask): string =>
  task.model === "change" ? "change" : task.feature === "diff" ? `${task.model}_diff` : task.model;
/** Whether a task needs the second year's tile. */
export const needsPair = (task: AnalysisTask): boolean => task.model === "change" || task.feature === "diff";

/** What a model needs from a tile. */
export type ModelInput = {
  /** The tile's raw `[64, height, width]` embeddings (the first date's in a pair tile). */
  embeddings: Int8Array;
  /** The same for the second date, for the two-year models. */
  embeddings2?: Int8Array | null;
  /** Tile height in pixels. */
  height: number;
  /** Tile width in pixels. */
  width: number;
};

/** One model output and how long the run took. */
export type ModelOutput = {
  /** One value per pixel, row-major, `height × width`. */
  values: Float32Array;
  /** Wall time of the run, including upload and readback. */
  ms: number;
};

const OUTPUT_NAMES: Record<ModelName, string> = {
  similarity: "similarity",
  clusters: "cluster",
  classifier: "probability",
  change: "change_value",
};

/**
 * Runs this example's ONNX models on tiles, one run at a time.
 *
 * With the WebGPU provider, two `run` calls in flight on one session never
 * resolve, so every run goes through one queue.
 */
export class ModelRunner {
  private readonly ort: Ort;
  private readonly sessions = new Map<string, Promise<InferenceSession>>();
  /** Which provider each live session was created on. */
  private readonly onGpu = new Set<string>();
  /** A session that could not be created stays failed (no per-tile re-fetch storm); reload retries. */
  private readonly failed = new Map<string, Error>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(ort: Ort) {
    this.ort = ort;
  }

  /** Create the session for `model` now, rather than on its first run. */
  prepare(model: string): Promise<InferenceSession> {
    const failure = this.failed.get(model);
    if (failure) {
      return Promise.reject(failure);
    }
    let session = this.sessions.get(model);
    if (!session) {
      session = this.createSession(model);
      this.sessions.set(model, session);
      session.catch((error) => {
        this.failed.set(model, error instanceof Error ? error : new Error(String(error)));
        this.sessions.delete(model);
      });
    }
    return session;
  }

  /** Run `task` on one tile. Runs are queued, so one runs at a time. */
  run(task: AnalysisTask, input: ModelInput): Promise<ModelOutput> {
    const result = this.queue.then(() => this.runNow(task, input));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async createSession(model: string): Promise<InferenceSession> {
    const url = `${import.meta.env.BASE_URL}map/models/${model}.onnx`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch ${url}: ${response.status}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    // Local patch: WebGPU when available, else the WebAssembly CPU provider. If WebGPU is there
    // but the session cannot be made (requestDevice or a node without a kernel), demote once.
    if (currentBackend() === "webgpu") {
      try {
        const session = await this.ort.InferenceSession.create(bytes, {
          executionProviders: ["webgpu"],
          // Every node must run on WebGPU: fail rather than fall back to the CPU
          extra: { session: { disable_cpu_ep_fallback: "1" } },
        });
        if (currentBackend() === "webgpu") {
          this.onGpu.add(model);
          return session;
        }
        void session.release(); // another model's session already demoted us
      } catch (error) {
        demoteToCpu(error);
        this.releaseGpuSessions();
      }
    }
    return this.ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
  }

  /** Release every WebGPU session and forget it, so the next run recreates it on the CPU. */
  private releaseGpuSessions(): void {
    for (const model of [...this.onGpu]) {
      const old = this.sessions.get(model);
      this.sessions.delete(model);
      this.onGpu.delete(model);
      void old?.then((s) => s.release()).catch(() => undefined);
    }
  }

  private async runNow(
    task: AnalysisTask,
    input: ModelInput,
  ): Promise<ModelOutput> {
    const startedOn = currentBackend();
    try {
      return await this.runOnce(task, input);
    } catch (error) {
      // A WebGPU session that dies mid-run (device lost) is dropped and recreated on the CPU. If ANOTHER session's
      // creation demoted the backend while this run was in flight (prepare() runs outside the queue) the run died
      // with its released session: that is retried on the CPU too, not failed.
      if (startedOn !== "webgpu") {
        throw error;
      }
      if (currentBackend() === "webgpu") {
        demoteToCpu(error);
        this.releaseGpuSessions();
      }
      return this.runOnce(task, input);
    }
  }

  private async runOnce(
    task: AnalysisTask,
    input: ModelInput,
  ): Promise<ModelOutput> {
    // a two-year task on a one-year tile is a bug in the caller: zeros are a VALID embedding, so never substitute them
    if (needsPair(task) && !input.embeddings2) {
      throw new Error(`${sessionName(task)} needs both years, and this tile has only one year`);
    }
    const session = await this.prepare(sessionName(task));
    const start = performance.now();
    const shape = [1, NUM_BANDS, input.height, input.width];
    // The model dequantizes the raw int8 values (and, for the two-year models, differences them) in-graph
    const tiles: Record<string, Tensor> = needsPair(task)
      ? {
          // the graphs' own input names: the first and the second date, whatever years they are
          embeddings_2018: new this.ort.Tensor("int8", input.embeddings, shape),
          embeddings_2024: new this.ort.Tensor("int8", input.embeddings2!, shape),
        }
      : { embeddings: new this.ort.Tensor("int8", input.embeddings, shape) };
    const feeds: Record<string, Tensor> = { ...tiles, ...this.taskFeeds(task) };
    const results = await session.run(feeds);
    const output = results[OUTPUT_NAMES[task.model]];
    if (!output) {
      throw new Error(`Model ${task.model} has no output`);
    }
    const values = (await output.getData()) as Float32Array;
    output.dispose();
    return { values, ms: performance.now() - start };
  }

  private taskFeeds(task: AnalysisTask): Record<string, Tensor> {
    const { Tensor } = this.ort;
    switch (task.model) {
      case "change":
        return {};
      case "similarity":
        return { query: new Tensor("float32", task.query, [1, featureDims(task.feature)]) };
      case "clusters":
        return {
          centroids: new Tensor("float32", task.centroids, [task.k, featureDims(task.feature)]),
          bias: new Tensor("float32", task.bias, [task.k, 1]),
          cluster_ids: new Tensor(
            "float32",
            Float32Array.from({ length: task.k }, (_, i) => i),
            [1, task.k],
          ),
        };
      case "classifier":
        return {
          weights: new Tensor("float32", task.weights, [1, featureDims(task.feature)]),
          bias: new Tensor("float32", new Float32Array([task.bias]), [1]),
        };
    }
  }
}
