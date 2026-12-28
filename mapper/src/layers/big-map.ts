// Model maps too large to read whole (a country at 10 m is billions of cells): drawn tile by tile, straight from the file
// or the web address, with nothing read up front but the header.
//
// The file has to be a cloud-optimised GeoTIFF: tiled, with overviews. Each map tile reads only the COG tiles under it at
// the overview that matches the zoom; every output pixel is projected exactly (Web Mercator -> lon/lat -> the raster's UTM)
// and sampled nearest-neighbour, so what is drawn is a class in the file and never a blend of two.
//   * COG tiles are read by this module, not geotiff.js's readRasters: one slice per tile, decoded once and kept in a
//     byte-capped LRU shared by the map tiles, the cell read-out and the class mask;
//   * at most MAX_IO reads are in flight, newest first, and a queued read nobody still wants is dropped;
//   * each map tile projects a coarse grid exactly and interpolates between (the residual is far below a pixel).
// Tiles reach MapLibre through a protocol, `bigmap://<id>/<z>/<x>/<y>?<options>`: a changed option is a different tile,
// never a stale cached one.
import type { GeoTIFF, GeoTIFFImage } from "geotiff";
import { getDecoder } from "geotiff";
import proj4 from "proj4";
import "../patchmap/zstd-tiff.js";
import type { GridGeo } from "../patchmap/geo.js";
import { crs, gridBounds, RES } from "../patchmap/geo.js";
import type { Legend } from "../patchmap/qml.js";
import type { PatchFilter } from "../patchmap/render.js";
import { HI_FADE, HI_RGB } from "../patchmap/render.js";

const NODATA = 255;
const TILE = 256;
const WEB_R = 6378137;

/** `hi`: class names picked for the class mask, drawn in the selection's yellow (what a shape will label), the rest faded */
export interface BigOpts { filter: PatchFilter; hi: readonly string[] }
/** Bytes `lo` to `hi` of a file or a web address. */
export interface Bytes { name: string; read(lo: number, hi: number): Promise<ArrayBuffer> }
interface Level {
  img: GeoTIFFImage; res: number; w: number; h: number;
  /** the COG tile size, the tiles per row, and where each tile's bytes are */
  tw: number; th: number; across: number; offsets: ArrayLike<number>; counts: ArrayLike<number>;
}
interface Raster { file: Bytes; key: number; levels: Level[] }
export interface BigMap { id: string; name: string; legend: Legend; bounds: [number, number, number, number] }
interface Opened extends BigMap {
  epsg: number; xmin: number; ymax: number; cls: Raster;
  lut: Uint8Array;
  fwd: (p: [number, number]) => [number, number];
}

const opened = new Map<string, Opened>();
let ids = 0;

/** Open a large map; one of the same name replaces it. `grid` and `legend` are already checked (patchmap/open.ts). */
export async function openBigMap(name: string, file: Bytes, tiff: GeoTIFF, grid: GridGeo, legend: Legend): Promise<BigMap> {
  const levels: Level[] = [];
  for (let i = 0, n = await tiff.getImageCount(); i < n; i++) {
    const img = await tiff.getImage(i);
    const fd = img.getFileDirectory() as { NewSubfileType?: number; TileOffsets?: ArrayLike<number>; TileByteCounts?: ArrayLike<number> };
    if (i > 0 && ((fd.NewSubfileType ?? 0) & 4)) continue;       // a mask beside the overviews
    if (!img.isTiled || !fd.TileOffsets || !fd.TileByteCounts || Number(img.getBitsPerSample()) !== 8 || img.getSamplesPerPixel() !== 1)
      throw new Error(`${name} is ${grid.w.toLocaleString("en")} × ${grid.h.toLocaleString("en")} cells, too large to read whole, so it has to be a cloud-optimised GeoTIFF of whole numbers 0–254. `
        + `In R: writeRaster(x, "map.tif", filetype = "COG", datatype = "INT1U", gdal = "OVERVIEW_RESAMPLING=NEAREST")`);
    levels.push({ img, w: img.getWidth(), h: img.getHeight(), res: RES * (grid.w / img.getWidth()), tw: img.getTileWidth(), th: img.getTileHeight(),
      across: Math.ceil(img.getWidth() / img.getTileWidth()), offsets: fd.TileOffsets, counts: fd.TileByteCounts });
  }
  const lut = new Uint8Array(256 * 4);                           // every code not in the legend (no data too) is transparent
  const none = levels[0]!.img.getGDALNoData();
  for (let c = 0; c < 255; c++) if (legend.has[c] && c !== none) lut.set([...legend.colors[c]!, legend.alpha[c]!], c * 4);
  for (const [k, o] of opened) if (o.name === name) opened.delete(k);
  const map: Opened = { id: `m${++ids}`, name, legend, bounds: gridBounds(grid), epsg: grid.epsg, xmin: grid.xmin, ymax: grid.ymax,
    cls: { file, key: ids, levels }, lut, fwd: proj4("EPSG:4326", crs(grid.epsg)).forward as Opened["fwd"] };
  opened.set(map.id, map);
  return map;
}
export const bigMaps = (): BigMap[] => [...opened.values()];

// ---- COG tiles: read once, kept decoded, shared ---------------------------------------------------------------
/** Decoded COG tiles kept in memory: 512 x 512 uint8 is 256 KB, so ~1000 tiles. */
const TILE_CACHE_BYTES = 256 * 1024 * 1024;
/** Tile reads in flight at once: enough to keep the drive busy, few enough that a new view is not queued behind an
 *  old one (MapLibre asks for up to 16 map tiles at once, and a probability view is several COG tiles each). */
const MAX_IO = 8;
const tileCache = new Map<string, Uint8Array>();                // insertion order = LRU order
let cacheBytes = 0;
interface Job { key: string; r: Raster; li: number; tx: number; ty: number; signals: (AbortSignal | undefined)[];
  ok: (b: Uint8Array) => void; bad: (e: unknown) => void; promise: Promise<Uint8Array> }
const inflight = new Map<string, Job>();
const queue: Job[] = [];
let active = 0;
type Decoder = { decode(fd: object, b: ArrayBuffer): Promise<ArrayBuffer> };
const decoders = new WeakMap<Level, Promise<Decoder>>();
const abortError = () => new DOMException("aborted", "AbortError");

function remember(key: string, band: Uint8Array): void {
  tileCache.set(key, band); cacheBytes += band.byteLength;
  for (const [k, v] of tileCache) {
    if (cacheBytes <= TILE_CACHE_BYTES) break;
    tileCache.delete(k); cacheBytes -= v.byteLength;
  }
}
/** Coalescing (the idea of @developmentseed/range-reader): a COG stores a row of tiles back to back, so the
 *  queued tiles of one level whose bytes adjoin (or sit within RUN_GAP of each other) are read as ONE slice of at
 *  most RUN_BYTES. On a network drive every read is a round trip; a window of four tiles becomes one. */
const RUN_BYTES = 8 * 1024 * 1024, RUN_GAP = 64 * 1024;
const span = (j: Job): [number, number] => {
  const lv = j.r.levels[j.li]!, i = j.ty * lv.across + j.tx;
  return [lv.offsets[i]!, lv.counts[i]!];
};
const dead = (j: Job) => j.signals.every((s) => s?.aborted);
let pumpQueued = false;
/** Pump after the current task, so the tiles asked for together (one window, one frame) are merged. */
function schedulePump(): void {
  if (pumpQueued) return;
  pumpQueued = true;
  queueMicrotask(() => { pumpQueued = false; pump(); });
}
function pump(): void {
  while (active < MAX_IO && queue.length) {
    const job = queue.pop()!;                                  // newest first: the view the user is looking at now
    // nobody waiting still wants it (every map tile that asked was cancelled): drop it unread
    if (dead(job)) { inflight.delete(job.key); job.bad(abortError()); continue; }
    const group = [job];
    let [lo, n] = span(job), hi = lo + n;
    for (let grown = n > 0; grown && hi - lo < RUN_BYTES;) {
      grown = false;
      for (let i = queue.length - 1; i >= 0; i--) {
        const q = queue[i]!;
        if (q.r !== job.r || q.li !== job.li || dead(q)) continue;
        const [o, m] = span(q);
        if (!m) continue;
        if (o >= hi && o - hi <= RUN_GAP) hi = o + m;
        else if (o + m <= lo && lo - (o + m) <= RUN_GAP) lo = o;
        else continue;
        group.push(q); queue.splice(i, 1); grown = true;
      }
    }
    active++;
    void runGroup(group, lo, hi).finally(() => { active--; pump(); });
  }
}
async function decodeTile(lv: Level, bytes: ArrayBuffer): Promise<Uint8Array> {
  let dec = decoders.get(lv);
  if (!dec) { dec = getDecoder(lv.img.getFileDirectory()) as unknown as Promise<Decoder>; decoders.set(lv, dec); }
  return new Uint8Array(await (await dec).decode(lv.img.getFileDirectory(), bytes));
}
async function runGroup(group: Job[], lo: number, hi: number): Promise<void> {
  let bytes: ArrayBuffer | null = null;
  try {
    if (hi > lo) bytes = await group[0]!.r.file.read(lo, hi);
    // past the end of the file a slice is just shorter, and zstd pads its output: a cut-off file would draw as p = 0
    if (bytes && bytes.byteLength < hi - lo) throw new Error(`${group[0]!.r.file.name} is shorter than its own index (cut off, or still being written)`);
  }
  catch (e) { for (const j of group) { inflight.delete(j.key); j.bad(e); } return; }
  await Promise.all(group.map(async (j) => {
    try {
      const lv = j.r.levels[j.li]!, [o, m] = span(j);
      // a sparse COG leaves empty tiles unwritten
      const band = !m ? new Uint8Array(lv.tw * lv.th).fill(NODATA) : await decodeTile(lv, bytes!.slice(o - lo, o - lo + m));
      remember(j.key, band);
      j.ok(band);
    } catch (e) { j.bad(e); }
    finally { inflight.delete(j.key); }
  }));
}
/** One decoded COG tile (row-major, tw x th), from memory or the drive. */
function cogTile(r: Raster, li: number, tx: number, ty: number, signal?: AbortSignal): Promise<Uint8Array> {
  const key = `${r.key}/${li}/${tx}/${ty}`;
  const hit = tileCache.get(key);
  if (hit) { tileCache.delete(key); tileCache.set(key, hit); return Promise.resolve(hit); }
  const busy = inflight.get(key);
  if (busy) { busy.signals.push(signal); return busy.promise; }
  let ok!: (b: Uint8Array) => void, bad!: (e: unknown) => void;
  const promise = new Promise<Uint8Array>((a, b) => { ok = a; bad = b; });
  const job: Job = { key, r, li, tx, ty, signals: [signal], ok, bad, promise };
  inflight.set(key, job); queue.push(job); schedulePump();
  return promise;
}

/** A window of one raster covering a UTM box, at the coarsest overview no coarser than `ground` metres. */
interface Win { band: Uint8Array; res: number; c0: number; r0: number; w: number; h: number }
function levelFor(r: Raster, ground: number): number {
  let li = 0;
  r.levels.forEach((l, i) => { if (l.res <= ground && l.res > r.levels[li]!.res) li = i; });
  return li;
}
async function readWin(r: Raster, ground: number, box: [number, number, number, number], L: Opened, signal?: AbortSignal): Promise<Win | null> {
  const li = levelFor(r, ground), lv = r.levels[li]!;
  const [x0, y0, x1, y1] = box;
  const c0 = Math.max(0, Math.floor((x0 - L.xmin) / lv.res)), c1 = Math.min(lv.w, Math.floor((x1 - L.xmin) / lv.res) + 1);
  const r0 = Math.max(0, Math.floor((L.ymax - y1) / lv.res)), r1 = Math.min(lv.h, Math.floor((L.ymax - y0) / lv.res) + 1);
  if (c1 <= c0 || r1 <= r0) return null;
  const tx0 = Math.floor(c0 / lv.tw), tx1 = Math.floor((c1 - 1) / lv.tw), ty0 = Math.floor(r0 / lv.th), ty1 = Math.floor((r1 - 1) / lv.th);
  const jobs: Promise<[number, number, Uint8Array]>[] = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++)
    jobs.push(cogTile(r, li, tx, ty, signal).then((b) => [tx, ty, b]));
  const tiles = await Promise.all(jobs);
  if (signal?.aborted) throw abortError();
  const w = c1 - c0, h = r1 - r0, band = new Uint8Array(w * h);
  for (const [tx, ty, b] of tiles) {
    // the part of this COG tile inside the window, row by row
    const ca = Math.max(c0, tx * lv.tw), cb = Math.min(c1, (tx + 1) * lv.tw);
    const ra = Math.max(r0, ty * lv.th), rb = Math.min(r1, (ty + 1) * lv.th);
    for (let row = ra; row < rb; row++) {
      const src = (row - ty * lv.th) * lv.tw + (ca - tx * lv.tw);
      band.set(b.subarray(src, src + (cb - ca)), (row - r0) * w + (ca - c0));
    }
  }
  return { band, res: lv.res, c0, r0, w, h };
}
function sample(wn: Win, L: Opened, x: number, y: number): number {
  const col = Math.floor((x - L.xmin) / wn.res) - wn.c0, row = Math.floor((L.ymax - y) / wn.res) - wn.r0;
  return col < 0 || col >= wn.w || row < 0 || row >= wn.h ? NODATA : wn.band[row * wn.w + col]!;
}

/** A map tile goes to MapLibre as an ImageBitmap (it takes one from a protocol as is: no PNG encode and decode). */
const bitmap = (rgba: Uint8ClampedArray<ArrayBuffer> | null): Promise<ImageBitmap> =>
  createImageBitmap(rgba ? new ImageData(rgba, TILE, TILE) : new ImageData(TILE, TILE));

/** Every output pixel centre of a Web Mercator tile in the raster's UTM: a GRID x GRID lattice projected exactly,
 *  bilinear in between (Transverse Mercator is smooth at this scale: far below a pixel). */
function projectTile(L: Opened, z: number, x: number, y: number): { xs: Float64Array; ys: Float64Array; box: [number, number, number, number]; lat0: number } {
  const n = 2 ** z, size = (2 * Math.PI * WEB_R) / n, px = size / TILE;
  const left = -Math.PI * WEB_R + x * size, top = Math.PI * WEB_R - y * size;
  const G = z < 8 ? 33 : 17, step = (TILE - 1) / (G - 1);
  const lat = (my: number) => (2 * Math.atan(Math.exp(my / WEB_R)) - Math.PI / 2) * 180 / Math.PI;
  const gx = new Float64Array(G * G), gy = new Float64Array(G * G);
  for (let j = 0; j < G; j++) {
    const la = lat(top - (j * step + 0.5) * px);
    for (let i = 0; i < G; i++) {
      const [ux, uy] = L.fwd([((left + (i * step + 0.5) * px) / WEB_R) * 180 / Math.PI, la]);
      gx[j * G + i] = ux; gy[j * G + i] = uy;
    }
  }
  const k = new Int32Array(TILE), f = new Float64Array(TILE);
  for (let c = 0; c < TILE; c++) { const u = c / step; k[c] = Math.min(G - 2, Math.floor(u)); f[c] = u - k[c]!; }
  const xs = new Float64Array(TILE * TILE), ys = new Float64Array(TILE * TILE);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let r = 0; r < TILE; r++) {
    const kr = k[r]!, fr = f[r]!;
    for (let c = 0; c < TILE; c++) {
      const kc = k[c]!, fc = f[c]!, a = kr * G + kc, b = a + G;
      const ux = (gx[a]! * (1 - fc) + gx[a + 1]! * fc) * (1 - fr) + (gx[b]! * (1 - fc) + gx[b + 1]! * fc) * fr;
      const uy = (gy[a]! * (1 - fc) + gy[a + 1]! * fc) * (1 - fr) + (gy[b]! * (1 - fc) + gy[b + 1]! * fc) * fr;
      const i = r * TILE + c;
      xs[i] = ux; ys[i] = uy;
      if (ux < x0) x0 = ux; if (ux > x1) x1 = ux; if (uy < y0) y0 = uy; if (uy > y1) y1 = uy;
    }
  }
  return { xs, ys, box: [x0, y0, x1, y1], lat0: lat(top - size / 2) };
}

/** One 256 px Web Mercator tile of a layer. */
export async function renderTile(id: string, z: number, x: number, y: number, o: BigOpts, signal?: AbortSignal): Promise<ImageBitmap> {
  const L = opened.get(id);
  if (!L || signal?.aborted) return bitmap(null);              // re-picked while this tile was in flight: the new layer redraws
  const n = 2 ** z, size = (2 * Math.PI * WEB_R) / n, px = size / TILE;
  const left = -Math.PI * WEB_R + x * size, top = Math.PI * WEB_R - y * size;
  const lon = (mx: number) => (mx / WEB_R) * 180 / Math.PI;
  const lat = (my: number) => (2 * Math.atan(Math.exp(my / WEB_R)) - Math.PI / 2) * 180 / Math.PI;
  const [bw, bs, be, bn] = L.bounds;
  if (lon(left + size) < bw || lon(left) > be || lat(top) < bs || lat(top - size) > bn) return bitmap(null);
  const { xs, ys, box, lat0 } = projectTile(L, z, x, y);
  // the coarsest overview still at least as fine as one screen pixel on the ground (as GDAL's overview choice)
  const ground = px * Math.cos((lat0 * Math.PI) / 180);
  const cw = await readWin(L.cls, ground, box, L, signal);
  if (!cw) return bitmap(null);
  const N = TILE * TILE, codes = new Uint8Array(N);
  const present = new Set<number>();
  for (let i = 0; i < N; i++) {
    const c = sample(cw, L, xs[i]!, ys[i]!);
    codes[i] = c;
    if (c !== NODATA && L.lut[c * 4 + 3]) present.add(c);
  }
  if (!present.size) return bitmap(null);
  if (signal?.aborted) return bitmap(null);
  const rgba = new Uint8ClampedArray(N * 4);
  const hiOn = o.hi.length > 0, hiCode = L.legend.names.map((n) => !!n && o.hi.includes(n));
  let any = false;
  for (let i = 0; i < N; i++) {
    const code = codes[i]!;
    if (code === NODATA) continue;
    const a = L.lut[code * 4 + 3]!;
    if (!a) continue;
    if (o.filter === "change" && L.legend.stable[code]) continue;
    if (o.filter === "stable" && !L.legend.stable[code]) continue;
    let col: readonly number[] = L.legend.colors[code]!;
    let alpha = a;
    if (hiOn) { if (hiCode[code]) { col = HI_RGB; alpha = 255; } else alpha = Math.round(alpha * HI_FADE); }
    rgba[i * 4] = col[0]!; rgba[i * 4 + 1] = col[1]!; rgba[i * 4 + 2] = col[2]!; rgba[i * 4 + 3] = alpha;
    any = true;
  }
  return bitmap(any ? rgba : null);
}

/** The class at a lon/lat from the full-resolution pixel, or null. Cached tiles make a repeat click free. */
export async function bigMapValue(id: string, lon: number, lat: number, signal?: AbortSignal): Promise<{ code: number; label: string } | null> {
  const L = opened.get(id);
  if (!L) return null;
  const [ux, uy] = L.fwd([lon, lat]);
  const lv = L.cls.levels[0]!;
  const col = Math.floor((ux - L.xmin) / RES), row = Math.floor((L.ymax - uy) / RES);
  if (col < 0 || row < 0 || col >= lv.w || row >= lv.h) return null;
  const tx = Math.floor(col / lv.tw), ty = Math.floor(row / lv.th);
  const code = (await cogTile(L.cls, 0, tx, ty, signal))[(row - ty * lv.th) * lv.tw + (col - tx * lv.tw)]!;
  return L.lut[code * 4 + 3] ? { code, label: L.legend.names[code]! } : null;
}

/** The options as a URL query (part of the tile URL, so a changed option is a new tile). */
export const optsQuery = (o: BigOpts): string => `f=${o.filter}&h=${encodeURIComponent(o.hi.join("|"))}`;

/** A tile that fails to draw is otherwise silent: MapLibre keeps the previous picture, so a broken map
 *  looks like a slow one. The first failure of each kind is handed to whoever listens (the Display panel). */
let errorListener: ((msg: string | null) => void) | null = null;
let lastError: string | null = null;
export function onBigMapError(cb: ((msg: string | null) => void) | null): void { errorListener = cb; cb?.(lastError); }
function reportError(msg: string | null): void {
  if (msg === lastError) return;
  lastError = msg;
  if (msg) console.warn("model map:", msg);
  errorListener?.(msg);
}

/** The MapLibre protocol handler: `bigmap://<id>/<z>/<x>/<y>?<optsQuery>`. */
export async function bigMapProtocol(params: { url: string }, abort: AbortController): Promise<{ data: ImageBitmap }> {
  const m = /^bigmap:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)(?:\?(.*))?$/.exec(params.url);
  if (!m) throw new Error(`bad map tile url ${params.url}`);
  const q = new URLSearchParams(m[5] ?? "");
  const o: BigOpts = { filter: (q.get("f") as PatchFilter) || "all", hi: q.get("h") ? q.get("h")!.split("|") : [] };
  try {
    const data = await renderTile(m[1]!, Number(m[2]), Number(m[3]), Number(m[4]), o, abort.signal);
    if (lastError && !abort.signal.aborted) reportError(null);    // a tile drew: whatever failed before is fixed
    return { data };
  } catch (e) {
    if ((e as Error)?.name !== "AbortError") reportError(`a tile did not draw: ${(e as Error)?.message ?? e}`);
    throw e;
  }
}

/** The most full-resolution cells one class lookup reads (the box around the cells, in the raster's grid): the same
 *  5 million as the polygon scan limit (polygon.ts MAX_SCAN_CELLS), a few MB of uint8 and ~20 COG tiles. */
export const MAX_LOOKUP_CELLS = 6_000_000;

/** The map class of each 10 m cell (given by its centre in UTM `epsg`), for the "label only these classes" mask: one
 *  full-resolution read of the window under all of them, then nearest-pixel lookups. A label per cell, or null
 *  outside the map / on no data. Throws when the window is over MAX_LOOKUP_CELLS (the caller says: draw smaller). */
export async function classesAtCells(id: string, epsg: number, centres: [number, number][], toLonLat: (x: number, y: number) => [number, number]): Promise<(string | null)[]> {
  const L = opened.get(id);
  if (!L || !centres.length) return centres.map(() => null);
  // the centres in the raster's own UTM: integer-exact when the zones agree, projected when not
  const same = epsg === L.epsg;
  const xs = new Float64Array(centres.length), ys = new Float64Array(centres.length);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  centres.forEach(([x, y], i) => {
    const [ux, uy] = same ? [x, y] : L.fwd(toLonLat(x, y));
    xs[i] = ux; ys[i] = uy;
    if (ux < x0) x0 = ux; if (ux > x1) x1 = ux; if (uy < y0) y0 = uy; if (uy > y1) y1 = uy;
  });
  const area = ((x1 - x0) / RES + 1) * ((y1 - y0) / RES + 1);
  if (area > MAX_LOOKUP_CELLS) throw new Error(`the shape covers ${Math.round(area).toLocaleString("en")} cells of ${L.name}; the class mask reads at most ${MAX_LOOKUP_CELLS.toLocaleString("en")}`);
  const wn = await readWin(L.cls, 0, [x0, y0, x1, y1], L);
  if (!wn) return centres.map(() => null);
  return centres.map((_, i) => {
    const v = sample(wn, L, xs[i]!, ys[i]!);
    return L.lut[v * 4 + 3] ? L.legend.names[v]! : null;
  });
}
