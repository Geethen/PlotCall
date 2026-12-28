// Opening a model map: any single-band GeoTIFF of class codes on a 10 m UTM grid, from this computer or from a web address.
// What the codes MEAN comes from the `.qml` beside the file or from the campaign's `model_map: values:`, and is never
// guessed: a map without either is refused, because a wrong legend is worse than no map.
import { fromArrayBuffer, fromBlob, fromUrl, type GeoTIFF } from "geotiff";
import { CFG } from "../campaign.js";
import { type BigMap, type Bytes, openBigMap } from "../layers/big-map.js";
import { decodeMap, decodeProbs, gridOf, NODATA, PROB_SCALE } from "./decode.js";
import type { GridGeo } from "./geo.js";
import { cellAt, fromUTM, RES } from "./geo.js";
import { type Legend, legendOf, parseQml } from "./qml.js";

export { NODATA, PROB_SCALE };

/** A map drawn from memory. */
export interface PatchMap {
  name: string;
  grid: GridGeo;
  /** the class codes, row-major, 255 = no data */
  codes: Uint8Array;
  legend: Legend;
  bounds: [number, number, number, number];
  /** codes in the file that the legend does not name: not drawn, and said so */
  unnamed: number[];
  /** the probabilities beside it (`<name>_probs.tif`), read when first asked for */
  readProbs: (() => Promise<ArrayBuffer>) | null;
  probs?: PatchProbs;
}
/** `bands[c][i]` = P(class code c) x 250 at cell i (255 = no data; empty for a code that is no class). `maxp` / `arg`: the
 *  largest and its class. `k`: how many classes, so 1/k is the least a maximum can be. */
export interface PatchProbs { bands: Uint8Array[]; maxp: Uint8Array; arg: Uint8Array; k: number }

/** Above this many cells a map is drawn tile by tile (layers/big-map.ts) and not read whole. */
const MAX_CELLS = 40_000_000;
/** Above this many bytes a web address is read in parts from the start. */
const MAX_WHOLE = 64 * 2 ** 20;

// ---- decoding off the main thread (decode.worker.ts) -------------------------------------------------------------
// One worker, started on first use. The bytes are posted as a copy; the decoded arrays
// come back transferred. A worker that cannot start (or dies) is not an error: that decode, and every later one, runs
// here instead.
class WorkerDown extends Error {}
let worker: Worker | null | undefined;
let seq = 0;
const waiting = new Map<number, { ok: (v: unknown) => void; bad: (e: Error) => void }>();
function decoder(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const w = new Worker(new URL("./decode.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (ev: MessageEvent<{ id: number; error?: string }>) => {
      const cb = waiting.get(ev.data.id);
      if (!cb) return;
      waiting.delete(ev.data.id);
      if (ev.data.error !== undefined) cb.bad(new Error(ev.data.error)); else cb.ok(ev.data);
    };
    // the worker died, or a reply could not be read (no id to answer it by): everything waiting is decoded here instead
    const down = () => {
      worker = null;
      w.terminate();
      for (const cb of waiting.values()) cb.bad(new WorkerDown());
      waiting.clear();
    };
    w.onerror = down;
    w.onmessageerror = down;
    worker = w;
  } catch { worker = null; }
  return worker;
}
async function offThread<T>(msg: Record<string, unknown>, here: () => Promise<T>): Promise<T> {
  const w = typeof Worker === "undefined" ? null : decoder();
  if (!w) return here();
  try {
    return await new Promise<T>((ok, bad) => {
      const id = ++seq;
      waiting.set(id, { ok: ok as (v: unknown) => void, bad });
      try { w.postMessage({ ...msg, id }); }
      catch { waiting.delete(id); bad(new WorkerDown()); }       // could not be sent (cloning failed): decode it here
    });
  } catch (e) {
    if (e instanceof WorkerDown) return here();
    throw e;
  }
}

/** One map to open: its file, and the files beside it that were found. */
export interface MapSource { name: string; tif: File | string; qml?: File | string; probs?: File | string }

const text = async (f: File | string): Promise<string> => (typeof f === "string" ? await (await get(f)).text() : f.text());
const bytes = async (f: File | string): Promise<ArrayBuffer> => (typeof f === "string" ? (await get(f)).arrayBuffer() : f.arrayBuffer());
async function get(url: string, init?: RequestInit): Promise<Response> {
  let r: Response;
  try { r = await fetch(url, init); }
  catch { throw new Error(`${url} did not answer. Either the address is wrong, or that site does not let other pages read its files (CORS)`); }
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r;
}

/** The chosen or dropped files as maps: each GeoTIFF with the .qml and the _probs.tif that carry its name. */
export function mapsIn(files: Iterable<File>): MapSource[] {
  const byName = new Map([...files].map((f) => [f.name.toLowerCase(), f]));
  const out: MapSource[] = [];
  for (const [low, tif] of byName) {
    const m = /^(.*)\.tiff?$/.exec(low);
    if (!m || (m[1]!.endsWith("_probs") && byName.has(m[1]!.replace(/_probs$/, ".tif")))) continue;
    out.push({ name: tif.name.replace(/\.tiff?$/i, ""), tif, qml: byName.get(m[1] + ".qml") ?? byName.get(low + ".qml"), probs: byName.get(m[1] + "_probs.tif") });
  }
  return out;
}
/** The campaign's own map, when `model_map: url:` names one. */
export function campaignMap(): MapSource | null {
  const url = CFG.modelMap?.url;
  if (!url) return null;
  const full = new URL(url, document.baseURI).href;
  return { name: decodeURIComponent(full.split(/[?#]/)[0]!.split("/").pop()!).replace(/\.tiff?$/i, ""), tif: full,
    qml: CFG.modelMap?.values?.length ? undefined : full.replace(/\.tiff?(?=$|[?#])/i, ".qml") };
}

export type OpenedMap = { patch: PatchMap; big?: undefined } | { big: BigMap; patch?: undefined };

export async function openMap(src: MapSource): Promise<OpenedMap> {
  let legend: Legend;
  if (src.qml) legend = parseQml(await text(src.qml));
  else if (CFG.modelMap?.values?.length) legend = legendOf(CFG.modelMap.values);
  else throw new Error(`${src.name} has no legend. Put the QGIS style file ${src.name}.qml beside it and choose both, or list what each value means on the Setup page, under The model’s map`);

  const { tif, name } = src;
  let whole: ArrayBuffer | null = null, tiff: GeoTIFF, file: Bytes;
  if (typeof tif === "string") {
    const size = Number((await fetch(tif, { method: "HEAD" }).catch(() => null))?.headers.get("content-length") ?? 0);
    if (size > MAX_WHOLE) {
      tiff = await fromUrl(tif);
      file = { name, read: async (lo, hi) => {
        const r = await get(tif, { headers: { Range: `bytes=${lo}-${hi - 1}` } });
        if (r.status !== 206) throw new Error(`${tif} cannot be read in parts (its server ignores Range requests)`);
        return r.arrayBuffer();
      } };
    } else {
      whole = await bytes(tif);
      const held = whole;
      tiff = await fromArrayBuffer(held);
      file = { name, read: async (lo, hi) => held.slice(lo, hi) };
    }
  } else {
    tiff = await fromBlob(tif);
    file = { name, read: (lo, hi) => tif.slice(lo, hi).arrayBuffer() };
  }
  const grid = gridOf(await tiff.getImage(0), name);
  if (grid.w * grid.h > MAX_CELLS) return { big: await openBigMap(name, file, tiff, grid, legend) };
  const tb = whole ?? await bytes(tif);
  const r = await offThread({ kind: "map", name, tif: tb, legend }, () => decodeMap(name, tb, legend));
  const { probs } = src;
  return { patch: { grid: r.grid, codes: r.codes, bounds: r.bounds, unnamed: r.unnamed, name, legend, readProbs: probs ? () => bytes(probs) : null } };
}

export async function loadProbs(p: PatchMap): Promise<PatchProbs> {
  const tif = await p.readProbs!();
  const light = { name: p.name, grid: p.grid, legend: p.legend, codes: p.codes };
  return (await offThread<{ probs: PatchProbs }>({ kind: "probs", p: light, tif }, async () => ({ probs: await decodeProbs(p, tif) }))).probs;
}

/** The model's read at a lon/lat, or null outside the raster. */
export function classAt(p: PatchMap, lon: number, lat: number): { col: number; row: number; code: number; name: string } | null {
  const c = cellAt(p.grid, lon, lat);
  if (!c.inside) return null;
  const code = p.codes[c.row * p.grid.w + c.col]!;
  return { col: c.col, row: c.row, code, name: code === NODATA ? "" : p.legend.names[code] ?? "" };
}

/** The same for a 10 m cell given by its UTM corner in ITS zone (which may not be the raster's). When the
 *  zones agree the lattices coincide and the lookup is exact integer arithmetic. */
export function classAtUtmCell(p: PatchMap, epsg: number, x0: number, y0: number): { col: number; row: number; code: number; name: string } | null {
  if (epsg === p.grid.epsg) {
    const col = Math.floor((x0 + RES / 2 - p.grid.xmin) / RES), row = Math.floor((p.grid.ymax - (y0 + RES / 2)) / RES);
    if (col < 0 || col >= p.grid.w || row < 0 || row >= p.grid.h) return null;
    const code = p.codes[row * p.grid.w + col]!;
    return { col, row, code, name: code === NODATA ? "" : p.legend.names[code] ?? "" };
  }
  const [lon, lat] = fromUTM({ epsg }, x0 + RES / 2, y0 + RES / 2);
  return classAt(p, lon, lat);
}
