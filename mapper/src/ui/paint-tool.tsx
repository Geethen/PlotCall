// The paint tool: a round brush over the 10 m UTM label grid. Left button held paints cells, right button held
// erases them, the middle button pans, Ctrl+= / Ctrl+- (or the bar's − / +) change the brush. The painted cells
// become ONE label exactly as a box does: "Label these cells" (Enter) makes them the selection -- a polygon whose ring
// is their bounding rectangle and whose cell mask is the painted cells (the same masked-polygon record a box drawn in
// Clusters mode saves) -- and the label panel then assigns the class pair.
// NEW (labeller): the deployed app has no such tool. The bar is the box tool's (draw-toolbar.css `#box-tool .bar`).
import type { MapRef } from "react-map-gl/maplibre";
import { LABEL_CELL_M, utmInverse } from "../label/cell.js";
import type { LonLat, Run } from "../label/polygon.js";
import { freeBand } from "./box-tool.js";
import "./draw-toolbar.css";

/** brush diameter in 10 m cells */
export const BRUSH_MIN = 1, BRUSH_MAX = 81;
export const BRUSH_STORE = "plotcall-map:brush";
/** Brush sizes Ctrl+= / Ctrl+- step through: fine where it matters (a cell or two), coarser above. */
const STEPS = [1, 2, 3, 4, 5, 7, 9, 11, 15, 21, 31, 41, 61, 81];
export function nextBrush(cur: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((s) => s > cur) ?? BRUSH_MAX;
  return [...STEPS].reverse().find((s) => s < cur) ?? BRUSH_MIN;
}

/** Painted cells on one UTM zone's 10 m lattice: row (y index) -> the set of columns (x index), absolute indices. */
export type Paint = { epsg: number; rows: Map<number, Set<number>>; count: number };
export const emptyPaint = (epsg: number): Paint => ({ epsg, rows: new Map(), count: 0 });

/** The cells one brush dab covers, centred at (x, y) in CELL units (UTM metres / 10): every cell whose centre lies
 *  within half the diameter, and for a 1-cell brush the cell under the point (whose centre may be 0.7 cells away). */
export function brushCells(x: number, y: number, diam: number): [number, number][] {
  if (diam <= 1) return [[Math.floor(x), Math.floor(y)]];
  const rad = diam / 2, out: [number, number][] = [];
  for (let r = Math.floor(y - rad); r <= Math.ceil(y + rad); r++) {
    for (let c = Math.floor(x - rad); c <= Math.ceil(x + rad); c++) {
      const dx = c + 0.5 - x, dy = r + 0.5 - y;
      if (dx * dx + dy * dy <= rad * rad) out.push([c, r]);
    }
  }
  return out;
}

/** Called for every cell a stroke actually changes: `on` = painted, false = erased. The raster (paint-raster.ts) and the
 *  stroke's undo record are kept from it, so neither is ever rebuilt from the whole paint. */
export type Touch = (c: number, r: number, on: boolean) => void;

/** Set one cell on or off. @return whether it changed */
export function paintSet(p: Paint, c: number, r: number, on: boolean): boolean {
  let row = p.rows.get(r);
  if (!on) {
    if (!row?.delete(c)) return false;
    p.count--; if (!row.size) p.rows.delete(r);
    return true;
  }
  if (!row) { row = new Set(); p.rows.set(r, row); }
  if (row.has(c)) return false;
  row.add(c); p.count++;
  return true;
}

/** Paint (or erase) a stroke segment from a to b (cell units), dabbing often enough that a fast drag leaves no gaps.
 *  @return false when painting stopped at `cap` cells */
export function strokeSegment(p: Paint, a: [number, number] | null, b: [number, number], diam: number, erase: boolean, cap: number, touch?: Touch): boolean {
  const from = a ?? b;
  const d = Math.hypot(b[0] - from[0], b[1] - from[1]);
  const n = Math.max(1, Math.ceil(d / Math.max(0.5, diam / 4)));
  for (let k = a ? 1 : 0; k <= n; k++) {
    const t = k / n, x = from[0] + (b[0] - from[0]) * t, y = from[1] + (b[1] - from[1]) * t;
    for (const [c, r] of brushCells(x, y, diam)) {
      if (!erase && p.count >= cap && !p.rows.get(r)?.has(c)) return false;
      if (paintSet(p, c, r, !erase)) touch?.(c, r, !erase);
    }
  }
  return true;
}

/** What one stroke changed, for Undo: the cells it painted and the cells it erased, as flat [c, r, c, r, ...] lists.
 *  Undo applies the inverse; memory is the stroke's, not a copy of the whole paint per stroke. */
export type StrokeDelta = { epsg: number; added: number[]; removed: number[] };
export const emptyDelta = (epsg: number): StrokeDelta => ({ epsg, added: [], removed: [] });
/** Every painted cell as a delta that erases it (the bar's Clear, undoable). */
export function clearDelta(p: Paint): StrokeDelta {
  const d = emptyDelta(p.epsg);
  for (const [r, row] of p.rows) for (const c of row) d.removed.push(c, r);
  return d;
}
/** Undo `d` on `p`, reporting each changed cell to `touch`. */
export function undoDelta(p: Paint, d: StrokeDelta, touch?: Touch): void {
  for (let i = 0; i < d.added.length; i += 2) if (paintSet(p, d.added[i]!, d.added[i + 1]!, false)) touch?.(d.added[i]!, d.added[i + 1]!, false);
  for (let i = 0; i < d.removed.length; i += 2) if (paintSet(p, d.removed[i]!, d.removed[i + 1]!, true)) touch?.(d.removed[i]!, d.removed[i + 1]!, true);
}

/** Runs [row, c0, c1] in row-major order (the order `runsToText` stores). */
export function paintRuns(p: Paint): Run[] {
  const out: Run[] = [];
  for (const r of [...p.rows.keys()].sort((a, b) => a - b)) {
    const cols = [...p.rows.get(r)!].sort((a, b) => a - b);
    for (const c of cols) {
      const last = out[out.length - 1];
      if (last && last[0] === r && last[2] === c - 1) last[2] = c;
      else out.push([r, c, c]);
    }
  }
  return out;
}

/** The painted cells' bounding rectangle as a closed lon/lat ring: its four UTM corners, so that the ring, taken back to
 *  UTM with straight edges (as `polygonCells` does), is exactly that rectangle and holds every painted cell's centre. */
export function paintRing(epsg: number, runs: Run[]): LonLat[] {
  let r0 = Infinity, r1 = -Infinity, c0 = Infinity, c1 = -Infinity;
  for (const [r, a, b] of runs) { r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, a); c1 = Math.max(c1, b); }
  const M = LABEL_CELL_M;
  const ring = ([[c0 * M, r0 * M], [(c1 + 1) * M, r0 * M], [(c1 + 1) * M, (r1 + 1) * M], [c0 * M, (r1 + 1) * M]] as [number, number][])
    .map(([x, y]) => utmInverse(x, y, epsg) as LonLat);
  ring.push([ring[0]![0], ring[0]![1]]);
  return ring;
}

export function PaintBar({ map, count, brush, full, classes, onBrush, onCommit, onClear, onUndo, canUndo, onDone }: {
  map: MapRef; count: number; brush: number; full: boolean; canUndo: boolean;
  /** the picked map classes ("Label only these classes"): only painted cells mapped as one of them are labelled */
  classes: string[];
  onBrush: (dir: 1 | -1) => void; onCommit: () => void; onClear: () => void; onUndo: () => void; onDone: () => void;
}) {
  const [x0, x1] = freeBand(map);
  const stop = (e: React.PointerEvent | React.MouseEvent) => e.stopPropagation();
  return (
    <div id="box-tool" data-testid="paint-tool">
      <div className="bar" data-testid="paint-bar" onPointerDown={stop} onContextMenu={stop}
        style={{ top: 62, left: x0, maxWidth: x1 - x0, borderRadius: 18 }}>
        <span className={"n" + (full ? " err" : "")} data-testid="paint-count">
          {count ? `${count.toLocaleString("en")} cells · ${(count / 100).toFixed(count < 10_000 ? 2 : 0)} ha` : "left paints · right erases"}
          {full ? " · at the limit" : ""}
          {classes.length ? <span data-testid="paint-classes" title={classes.join(", ")}>{` · labels only ${classes.length === 1 ? classes[0] : `${classes.length} picked classes`}`}</span> : null}
        </span>
        <span className="n" title="Brush diameter: Ctrl+= larger, Ctrl+- smaller">brush</span>
        <button type="button" data-testid="brush-down" disabled={brush <= BRUSH_MIN} onClick={(e) => { onBrush(-1); e.currentTarget.blur(); }}
          title="Smaller brush (Ctrl+-)" style={{ padding: "4px 8px" }}>−</button>
        <span className="n" data-testid="brush-size" style={{ minWidth: 64, textAlign: "center", color: "var(--ink)" }}>
          {brush} cell{brush === 1 ? "" : "s"} · {brush * LABEL_CELL_M} m</span>
        <button type="button" data-testid="brush-up" disabled={brush >= BRUSH_MAX} onClick={(e) => { onBrush(1); e.currentTarget.blur(); }}
          title="Larger brush (Ctrl+=)" style={{ padding: "4px 8px" }}>+</button>
        <button type="button" data-testid="paint-undo" disabled={!canUndo} onClick={(e) => { onUndo(); e.currentTarget.blur(); }}
          title="Undo the last stroke (Backspace)">Undo</button>
        <button type="button" data-testid="paint-clear" disabled={!count} onClick={(e) => { onClear(); e.currentTarget.blur(); }}
          title="Clear what is painted">Clear</button>
        <button type="button" className="go" data-testid="paint-commit" disabled={!count} onClick={(e) => { onCommit(); e.currentTarget.blur(); }}
          title="Make the painted cells the selection, as one label (Enter)">Label these cells <kbd>⏎</kbd></button>
        <button type="button" data-testid="paint-done" onClick={(e) => { onDone(); e.currentTarget.blur(); }} title="Leave the paint tool (Esc)">Done</button>
      </div>
    </div>
  );
}
