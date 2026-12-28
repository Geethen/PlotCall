// Cells on the 10 m UTM label grid drawn as IMAGES, not as polygons: the paint tool's live paint and every saved
// masked label (a painted label, or a box limited to map classes).
//
// Why. Both used to be one deck PolygonLayer feature per run of a row. The live paint rebuilt every run (sort, four
// inverse projections each) and deck re-tessellated the lot on every animation frame of a stroke, so painting slowed
// as the paint grew; and every save rebuilt and re-tessellated the strips of EVERY saved mask (up to 40,000 per label),
// so saving slowed as labels piled up. Here the grid is cut into fixed 128 x 128-cell tiles of the zone's own lattice
// (the patch map's mesh block size, patchmap/geo.ts: at 128 cells the two-triangle bitmap is ~0.02 px off the lattice),
// each tile one RGBA image drawn by a BitmapLayer between its four exactly projected corners. A dab touches a
// brush-sized handful of texels and re-uploads only its tile; a save re-draws only the tiles its label covers.
//
// Tile (tx, ty) of zone `epsg` covers columns [tx*T, tx*T+T) and rows [ty*T, ty*T+T), where a cell's (c, r) is its
// absolute UTM index (x = 10c, y = 10r: label/cell.ts, ui/paint-tool.tsx). Image row 0 is the tile's NORTH edge.
import type { LonLat, Run } from "./polygon.js";
import { meshQuads } from "../patchmap/geo.js";

export const MASK_TILE = 128;
const T = MASK_TILE;

export type Bounds4 = [LonLat, LonLat, LonLat, LonLat];
/** One drawn tile: `image` is a NEW object whenever its pixels changed (deck re-uploads on identity), else the same. */
export interface MaskTile { key: string; image: ImageData; bounds: Bounds4 }

const boundsCache = new Map<string, Bounds4>();
/** [SW, NW, NE, SE] of tile (tx, ty), exactly projected (patchmap/geo.ts meshQuads with one 128-cell block). */
function tileBounds(epsg: number, tx: number, ty: number): Bounds4 {
  const k = `${epsg}:${tx}:${ty}`;
  let b = boundsCache.get(k);
  if (!b) {
    b = meshQuads({ epsg, xmin: tx * T * 10, ymax: (ty + 1) * T * 10, w: T, h: T }, T)[0]!.bounds as Bounds4;
    if (boundsCache.size > 20_000) boundsCache.clear();
    boundsCache.set(k, b);
  }
  return b;
}
const tileOf = (v: number) => Math.floor(v / T);
/** Byte offset of cell (c, r) in its tile's RGBA buffer. */
const texel = (c: number, r: number) => (((T - 1 - (r - tileOf(r) * T)) * T) + (c - tileOf(c) * T)) * 4;

// ---- the live paint ----------------------------------------------------------------------------------------------
/** The paint tool's paint as tiles, updated one cell at a time (`set`) and handed to deck once a frame (`tiles`). */
export class PaintRaster {
  private buf = new Map<string, { tx: number; ty: number; data: Uint8ClampedArray<ArrayBuffer>; n: number; tile: MaskTile | null }>();
  private dirty = new Set<string>();
  private out: MaskTile[] = [];
  constructor(readonly epsg: number, private rgb: readonly [number, number, number]) {}
  set(c: number, r: number, on: boolean): void {
    const tx = tileOf(c), ty = tileOf(r), k = `${this.epsg}:${tx}:${ty}`;
    let b = this.buf.get(k);
    if (!b) {
      if (!on) return;
      b = { tx, ty, data: new Uint8ClampedArray(T * T * 4), n: 0, tile: null };
      this.buf.set(k, b);
    }
    const i = texel(c, r), was = b.data[i + 3] !== 0;
    if (was === on) return;
    if (on) { b.data[i] = this.rgb[0]; b.data[i + 1] = this.rgb[1]; b.data[i + 2] = this.rgb[2]; b.data[i + 3] = 255; b.n++; }
    else { b.data[i + 3] = 0; b.n--; }
    this.dirty.add(k);
  }
  /** The tiles to draw: the same array (and the same images) as last time unless a cell changed since. */
  tiles(): MaskTile[] {
    if (!this.dirty.size) return this.out;
    for (const k of this.dirty) {
      const b = this.buf.get(k)!;
      if (b.n <= 0) { this.buf.delete(k); continue; }
      // a fresh ImageData over the SAME buffer: no copy, but a new identity, so deck re-uploads this tile only
      b.tile = { key: k, image: new ImageData(b.data, T, T), bounds: b.tile?.bounds ?? tileBounds(this.epsg, b.tx, b.ty) };
    }
    this.dirty.clear();
    this.out = [...this.buf.values()].map((b) => b.tile!).filter(Boolean);
    return this.out;
  }
}

// ---- saved (and selected) masks ----------------------------------------------------------------------------------
/** One mask to draw: its cells as runs [r, c0, c1] on zone `epsg`, in colour `rgb`. `id` must change whenever the
 *  cells or the colour do (the caller keys it on the immutable label record). */
export interface MaskSrc { id: number; epsg: number; runs: Run[]; rgb: readonly [number, number, number] }

type Split = Map<string, Run[]>;
/** Composites masks into tiles, keeping every tile whose masks did not change: a new label re-draws only the tiles it
 *  covers, and their layers keep their images (and their uploaded textures). One per drawn set (saved, selected). */
export class MaskCompositor {
  private split = new Map<number, Split>();
  private tiles = new Map<string, { sig: string; tile: MaskTile }>();
  private last: MaskTile[] = [];

  private splitOf(m: MaskSrc): Split {
    let s = this.split.get(m.id);
    if (s) return s;
    s = new Map();
    for (const [r, c0, c1] of m.runs) {
      const ty = tileOf(r);
      for (let tx = tileOf(c0); tx <= tileOf(c1); tx++) {
        const k = `${m.epsg}:${tx}:${ty}`, a = Math.max(c0, tx * T), b = Math.min(c1, tx * T + T - 1);
        let l = s.get(k);
        if (!l) s.set(k, (l = []));
        l.push([r, a, b]);
      }
    }
    this.split.set(m.id, s);
    return s;
  }

  /** The tiles for `masks`, drawn in order (a later mask over an earlier one where they overlap). */
  update(masks: MaskSrc[]): MaskTile[] {
    const want = new Map<string, MaskSrc[]>();
    for (const m of masks) for (const k of this.splitOf(m).keys()) {
      let l = want.get(k);
      if (!l) want.set(k, (l = []));
      l.push(m);
    }
    const ids = new Set(masks.map((m) => m.id));
    for (const id of this.split.keys()) if (!ids.has(id)) this.split.delete(id);
    let changed = want.size !== this.tiles.size;
    const next = new Map<string, { sig: string; tile: MaskTile }>();
    for (const [k, ms] of want) {
      const sig = ms.map((m) => m.id).join(",");
      const had = this.tiles.get(k);
      if (had && had.sig === sig) { next.set(k, had); continue; }
      changed = true;
      const data = new Uint8ClampedArray(T * T * 4);
      for (const m of ms) {
        const [R, G, B] = m.rgb;
        for (const [r, c0, c1] of this.splitOf(m).get(k)!) {
          for (let c = c0, i = texel(c0, r); c <= c1; c++, i += 4) { data[i] = R; data[i + 1] = G; data[i + 2] = B; data[i + 3] = 255; }
        }
      }
      const [epsg, tx, ty] = k.split(":").map(Number) as [number, number, number];
      next.set(k, { sig, tile: { key: k, image: new ImageData(data, T, T), bounds: tileBounds(epsg, tx, ty) } });
    }
    this.tiles = next;
    if (changed) this.last = [...next.values()].map((t) => t.tile);
    return this.last;
  }
}
