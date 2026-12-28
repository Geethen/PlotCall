// What a polygon or box will label, drawn on the LABEL grid: the 10 m UTM cells a label is stored on (label/cell.ts),
// which are the patch maps' and country maps' cells too.
//
// Why not simply colour the embedding overlay: the AlphaEarth mosaic (source.coop tge-labs/aef-mosaic) is EPSG:4326
// at 0.0000898 deg, a resample of the UTM originals. Its pixels are ~10 m tall but only cos(lat) x 10 m wide (5 m at
// 60 N) and on no UTM grid, so a highlight in those pixels can never line up with a 10 m class-map cell, and it is not
// exactly what gets labelled either: a shape's mask is decided per UTM CELL, at its centre's mosaic pixel
// (App.tsx `modelMask`). Here every cell in view is tested the same way, against the model output the overlay draws
// (TileAnalysis.outputOf), and the result is a cell-grid image drawn through the patch map's mesh (patchmap/geo.ts).
import type { RasterSource } from "@developmentseed/deck.gl-raster";
import type { AefTileData } from "../aef/get-tile-data.js";
import { locatePixel } from "../aef/locate-pixel.js";
import { utmEpsg, utmForward, utmInverse } from "../label/cell.js";
import type { GridGeo } from "../patchmap/geo.js";

/** Most cells a preview is built for: beyond it (zoomed out) the overlay's own, approximate highlight is drawn,
 *  where a 10 m cell is about one screen pixel and the difference cannot be seen. */
export const MAX_PREVIEW_CELLS = 1_500_000;
const CELL = 10;
export const PREVIEW_RGB: readonly [number, number, number] = [255, 235, 0];

/** The 10 m UTM cell grid over a lon/lat box, in the zone of its centre (as a shape drawn there would use), or null
 *  when it holds more than `maxCells` cells. */
export function previewGrid(w: number, s: number, e: number, n: number, maxCells = MAX_PREVIEW_CELLS): GridGeo | null {
  const epsg = utmEpsg((w + e) / 2, (s + n) / 2);
  const xs: number[] = [], ys: number[] = [];
  for (const lon of [w, (w + e) / 2, e]) for (const lat of [s, (s + n) / 2, n]) {
    const [x, y] = utmForward(lon, lat, epsg);
    xs.push(x); ys.push(y);
  }
  const xmin = Math.floor(Math.min(...xs) / CELL) * CELL, xmax = Math.ceil(Math.max(...xs) / CELL) * CELL;
  const ymin = Math.floor(Math.min(...ys) / CELL) * CELL, ymax = Math.ceil(Math.max(...ys) / CELL) * CELL;
  const gw = Math.round((xmax - xmin) / CELL), gh = Math.round((ymax - ymin) / CELL);
  if (gw <= 0 || gh <= 0 || gw * gh > maxCells) return null;
  return { epsg, xmin, ymax, w: gw, h: gh };
}

/** The preview image over `g`: the selection's yellow where `keep(output at the cell centre's mosaic pixel)`, clear
 *  elsewhere and wherever no current output is loaded. `null` when no cell is kept. */
export function buildPreview(
  g: GridGeo,
  source: RasterSource,
  tileOf: (key: string) => AefTileData | undefined,
  outputOf: (tile: AefTileData) => Float32Array | null,
  keep: (v: number) => boolean,
): ImageData | null {
  const out = new Uint8ClampedArray(g.w * g.h * 4);
  let any = false;
  let lastKey = "", lastTile: AefTileData | undefined, lastOut: Float32Array | null = null;
  for (let r = 0; r < g.h; r++) {
    const y = g.ymax - (r + 0.5) * CELL;
    for (let c = 0; c < g.w; c++) {
      const [lon, lat] = utmInverse(g.xmin + (c + 0.5) * CELL, y, g.epsg);
      const loc = locatePixel(source, lon, lat);
      if (!loc) continue;
      if (loc.key !== lastKey) {
        lastKey = loc.key; lastTile = tileOf(loc.key); lastOut = lastTile ? outputOf(lastTile) : null;
      }
      if (!lastTile || !lastOut) continue;
      const v = lastOut[loc.row * lastTile.width + loc.col];
      if (v === undefined || !keep(v)) continue;
      const i = (r * g.w + c) * 4;
      out[i] = PREVIEW_RGB[0]; out[i + 1] = PREVIEW_RGB[1]; out[i + 2] = PREVIEW_RGB[2]; out[i + 3] = 255;
      any = true;
    }
  }
  return any ? new ImageData(out, g.w, g.h) : null;
}
