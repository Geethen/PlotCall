// Decoding a patch map's GeoTIFFs: pure work on bytes in hand (no files, no DOM), so it runs in the decode worker
// (decode.worker.ts, off the main thread) and in the node tests alike. load.ts re-exports both.
import { fromArrayBuffer, type GeoTIFFImage } from "geotiff";
import "./zstd-tiff.js";
import type { GridGeo } from "./geo.js";
import { gridBounds, RES } from "./geo.js";
import { decodeEntities, type Legend, parseAttrs } from "./qml.js";
import type { PatchMap, PatchProbs } from "./load.js";

export const NODATA = 255;

/** Where the raster is, from its own header. Refuses what the label grid cannot be compared with cell for cell, and says
 *  how to make a file that can be. */
export function gridOf(img: GeoTIFFImage, name: string): GridGeo {
  const keys = (img.getGeoKeys() ?? {}) as { ProjectedCSTypeGeoKey?: number; GeographicTypeGeoKey?: number; GTRasterTypeGeoKey?: number };
  const epsg = keys.ProjectedCSTypeGeoKey ?? 0;
  const utm = (epsg >= 32601 && epsg <= 32660) || (epsg >= 32701 && epsg <= 32760);
  // From the tags themselves: getResolution() loses the sign that tells a map stored bottom row first, and any rotation.
  const { ModelTransformation: t, ModelPixelScale: p } = img.getFileDirectory() as { ModelTransformation?: ArrayLike<number>; ModelPixelScale?: ArrayLike<number> };
  const [rx = NaN, ry = NaN] = p ? [p[0], p[1]] : t ? [t[0], -t[5]!] : [];
  if (rx < 0 || ry < 0 || (t && (t[1] || t[4] || t[0]! < 0 || t[5]! > 0))) throw new Error(`${name} is stored rotated, mirrored or upside down. In R, terra::project(x, "EPSG:326xx", res = 10, method = "near") writes it the usual way round`);
  if (!utm || Math.abs(rx - RES) > 1e-6 || Math.abs(ry - RES) > 1e-6) {
    const is = !utm ? (epsg ? `in EPSG:${epsg}` : keys.GeographicTypeGeoKey ? "in degrees (longitude and latitude)" : "without a known coordinate system") : `at ${rx === ry ? rx : `${rx} × ${ry}`} m`;
    throw new Error(`${name} is ${is}. A model map has to be 10 m cells in a WGS84 UTM zone, the grid labels are made on. `
      + `Earth Engine: Export.image.toDrive({…, crs: "EPSG:326xx", scale: 10}). R: terra::project(x, "EPSG:326xx", res = 10, method = "near").`);
  }
  const [ox = NaN, oy = NaN] = img.getOrigin();
  const half = img.pixelIsArea() || keys.GTRasterTypeGeoKey !== 2 ? 0 : RES / 2;      // "pixel is point": the origin is a cell's middle
  return { epsg, xmin: ox - half, ymax: oy + half, w: img.getWidth(), h: img.getHeight() };
}

/** Class codes as bytes, 255 = no data. The file may store them as anything (R writes floats unless told otherwise), but
 *  every value has to be a whole number a code can be: a probability or a reflectance is not a class map. */
function codesOf(a: ArrayLike<number>, none: number | null, name: string): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) {
    const v = a[i]!;
    if (v === none || v !== v || v === NODATA) { out[i] = NODATA; continue; }
    if (v < 0 || v > 254 || v !== Math.floor(v)) throw new Error(`${name} holds the value ${v}, so it is not a map of classes: those are whole numbers from 0 to 254`);
    out[i] = v;
  }
  return out;
}

/** A whole map from bytes already in hand. */
export async function decodeMap(name: string, tif: ArrayBuffer, legend: Legend): Promise<Pick<PatchMap, "grid" | "codes" | "bounds" | "unnamed">> {
  const img = await (await fromArrayBuffer(tif)).getImage();
  const grid = gridOf(img, name);
  const bands = img.getSamplesPerPixel();
  if (bands !== 1) throw new Error(`${name} has ${bands} bands; a class map has one`);
  const [band] = (await img.readRasters({ interleave: false })) as unknown as ArrayLike<number>[];
  const codes = codesOf(band!, img.getGDALNoData(), name);
  const seen = new Uint8Array(256);
  for (const c of codes) seen[c] = 1;
  const unnamed: number[] = [];
  for (let c = 0; c < NODATA; c++) if (seen[c] && !legend.has[c]) unnamed.push(c);
  return { grid, codes, bounds: gridBounds(grid), unnamed };
}

/** The probabilities beside a map: one band per class. Which band is which class is read from the bands' own names and
 *  never assumed. Accepts 0-1, percent, or the 0-250 byte scale; `P(<class>)` or just the class's name. */
export async function decodeProbs(p: PatchMap, tif: ArrayBuffer): Promise<PatchProbs> {
  const name = `${p.name}_probs.tif`;
  const img = await (await fromArrayBuffer(tif)).getImage();
  const codes = p.legend.names.flatMap((n, c) => (p.legend.has[c] && n ? [c] : [])), K = codes.length;
  if (img.getWidth() !== p.grid.w || img.getHeight() !== p.grid.h || img.getSamplesPerPixel() !== K)
    throw new Error(`${name} is ${img.getWidth()} × ${img.getHeight()} with ${img.getSamplesPerPixel()} bands; the map is ${p.grid.w} × ${p.grid.h} with ${K} classes`);
  const meta = (img.getFileDirectory() as { GDAL_METADATA?: string }).GDAL_METADATA ?? "";
  const bandOf = new Map<string, number>();
  for (const m of meta.matchAll(/<Item\b([^>]*)>([^<]*)<\/Item>/g)) {
    const attrs = parseAttrs("<Item " + m[1]);
    // GDAL writes the description XML-escaped inside an XML string
    if (attrs.role === "description" && attrs.sample !== undefined)
      bandOf.set(decodeEntities(decodeEntities(m[2]!)).trim().replace(/^P\((.+)\)(?: x 250)?$/, "$1"), Number(attrs.sample));
  }
  const at = codes.map((c) => {
    const b = bandOf.get(p.legend.names[c]!);
    if (b === undefined) throw new Error(`${name} has no band named "${p.legend.names[c]}". Name each band after its class (in R: names(x) <- …)`);
    return b;
  });
  const raw = (await img.readRasters({ interleave: false })) as unknown as ArrayLike<number>[];
  const none = img.getGDALNoData(), n = p.grid.w * p.grid.h;
  let top = 0;
  for (const b of raw) for (let i = 0; i < n; i++) if (b[i] !== none && b[i]! > top) top = b[i]!;
  const scale = top <= 1 ? PROB_SCALE : top <= 100 ? PROB_SCALE / 100 : 1;
  const bands: Uint8Array[] = Array.from({ length: 256 }, () => EMPTY);
  codes.forEach((c, k) => {
    const src = raw[at[k]!]!, out = (bands[c] = new Uint8Array(n));
    for (let i = 0; i < n; i++) { const v = src[i]!; out[i] = v === none || v !== v || v * scale > 254 ? NODATA : Math.round(v * scale); }
  });
  const maxp = new Uint8Array(n), arg = new Uint8Array(n).fill(NODATA);
  for (let i = 0; i < n; i++) {
    let best = -1, bk = 0, hole = false;
    for (const c of codes) { const v = bands[c]![i]!; if (v === NODATA) { hole = true; break; } if (v > best) { best = v; bk = c; } }
    if (hole) { maxp[i] = NODATA; continue; }
    // the class map picked one of two equal maxima, and its pick stands
    const c = p.codes[i]!;
    if (c !== NODATA && bands[c]!.length && bands[c]![i] === best) bk = c;
    maxp[i] = best; arg[i] = bk;
  }
  return { bands, maxp, arg, k: K };
}
const EMPTY = new Uint8Array(0);
export const PROB_SCALE = 250;
