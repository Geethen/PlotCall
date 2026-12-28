// Exact grid geometry for a patch map. COPIED from errapp/web/src/geo.ts (tests/test_errapp_geo.py ties
// that file to pyproj) and generalised in ONE way: errapp's tile is always 1024 x 1024 cells, a patch map
// here is any w x h on a north-up 10 m UTM lattice (Oslo is 1722 x 1716), so SIZE became `g.w` / `g.h` and
// the mesh is cut into blocks of at most `maxPx` cells instead of a fixed 8 x 8. Nothing else changed:
// every vertex goes lon/lat <-> the raster's own EPSG with proj4 and then the lattice's north-up
// transform (x = xmin + 10*col, y = ymax - 10*row); nothing is interpolated between corners.
//
// WHY A MESH. deck's BitmapLayer is two triangles with linear interpolation in Web Mercator between four
// exactly projected corners; over a whole tile that is up to ~1 px off the UTM lattice. The map is
// therefore drawn as quads of <= 128 cells, every corner exactly projected (errapp: worst residual 0.017
// px at 8 x 8 over 1024; tests/test_labeller_step2.py measures THIS code on every served map).
import proj4 from "proj4";

export const RES = 10;
export interface GridGeo { epsg: number; xmin: number; ymax: number; w: number; h: number }
export type LonLat = [number, number];

const known = new Set<number>();
export function crs(epsg: number): string {
  const name = `EPSG:${epsg}`;
  // only WGS84 UTM is defined here (north 326xx, south 327xx): anything else would be silently drawn wrong
  if (!Number.isInteger(epsg) || !((epsg >= 32601 && epsg <= 32660) || (epsg >= 32701 && epsg <= 32760)))
    throw new Error(`EPSG:${epsg} is not a WGS84 UTM zone (326xx / 327xx)`);
  if (!known.has(epsg)) {
    const south = epsg >= 32700;
    proj4.defs(name, `+proj=utm +zone=${epsg % 100}${south ? " +south" : ""} +datum=WGS84 +units=m +no_defs`);
    known.add(epsg);
  }
  return name;
}
export const toUTM = (g: Pick<GridGeo, "epsg">, lon: number, lat: number): [number, number] =>
  proj4("EPSG:4326", crs(g.epsg), [lon, lat]) as [number, number];
export const fromUTM = (g: Pick<GridGeo, "epsg">, x: number, y: number): LonLat =>
  proj4(crs(g.epsg), "EPSG:4326", [x, y]) as LonLat;

/** Pixel coordinates (float; (0,0) = the NW corner of cell (0,0), (w,h) = the SE corner) to lon/lat. */
export const pixelToLonLat = (g: GridGeo, colF: number, rowF: number): LonLat =>
  fromUTM(g, g.xmin + RES * colF, g.ymax - RES * rowF);

/** The 10 m cell holding a lon/lat. `inside` is false outside the raster. */
export function cellAt(g: GridGeo, lon: number, lat: number): { col: number; row: number; inside: boolean } {
  const [x, y] = toUTM(g, lon, lat);
  const col = Math.floor((x - g.xmin) / RES), row = Math.floor((g.ymax - y) / RES);
  return { col, row, inside: col >= 0 && col < g.w && row >= 0 && row < g.h };
}
/** The raster's outline as a closed lon/lat ring; edges are straight in UTM and curved in lon/lat, so
 *  they are densified. */
export function gridRing(g: GridGeo, per = 16): LonLat[] {
  const out: LonLat[] = [], sx = g.w / per, sy = g.h / per;
  for (let i = 0; i < per; i++) out.push(pixelToLonLat(g, i * sx, 0));
  for (let i = 0; i < per; i++) out.push(pixelToLonLat(g, g.w, i * sy));
  for (let i = 0; i < per; i++) out.push(pixelToLonLat(g, g.w - i * sx, g.h));
  for (let i = 0; i < per; i++) out.push(pixelToLonLat(g, 0, g.h - i * sy));
  out.push(out[0]!);
  return out;
}
/** [west, south, east, north] of the outline, for fitBounds. */
export function gridBounds(g: GridGeo): [number, number, number, number] {
  const r = gridRing(g);
  return [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))];
}

// ---- Web Mercator (what a web map interpolates in) -------------------------------------------
const R = 6378137;
export const merc = (lon: number, lat: number): [number, number] =>
  [(lon * Math.PI / 180) * R, Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI / 180) / 2)) * R];

// ---- the textured mesh ---------------------------------------------------------------------
export const MESH_MAX_PX = 128;
export interface Quad {
  i: number; j: number;
  /** [SW, NW, NE, SE] as BitmapLayer wants them */
  bounds: [LonLat, LonLat, LonLat, LonLat];
  /** source rectangle in the raster's pixel grid (integers; blocks tile the raster exactly) */
  sx: number; sy: number; sw: number; sh: number;
}
/** Number of blocks along each axis: the fewest with every block <= maxPx cells. */
export const meshDims = (g: GridGeo, maxPx = MESH_MAX_PX): [number, number] => [Math.ceil(g.w / maxPx), Math.ceil(g.h / maxPx)];
export function meshQuads(g: GridGeo, maxPx = MESH_MAX_PX): Quad[] {
  const [nx, ny] = meshDims(g, maxPx), out: Quad[] = [];
  const edge = (k: number, n: number, size: number) => Math.round((k * size) / n);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x0 = edge(i, nx, g.w), x1 = edge(i + 1, nx, g.w), y0 = edge(j, ny, g.h), y1 = edge(j + 1, ny, g.h);
    out.push({ i, j, sx: x0, sy: y0, sw: x1 - x0, sh: y1 - y0,
      bounds: [pixelToLonLat(g, x0, y1), pixelToLonLat(g, x0, y0), pixelToLonLat(g, x1, y0), pixelToLonLat(g, x1, y1)] });
  }
  return out;
}

/** Worst displacement, in source pixels, between where the exact projection puts a point of the raster
 * and where a triangle-interpolated mesh draws it (both diagonals considered; the larger is reported).
 * Sampled on a (g+1)^2 grid per quad. errapp's meshResidual, with the quads of `meshQuads`. */
export function meshResidual(t: GridGeo, maxPx = MESH_MAX_PX, grid = 24): { max: number } {
  const exact = (c: number, r: number) => merc(...pixelToLonLat(t, c, r));
  let worst = 0;
  for (const q of meshQuads(t, maxPx)) {
    const NW = exact(q.sx, q.sy), NE = exact(q.sx + q.sw, q.sy), SW = exact(q.sx, q.sy + q.sh), SE = exact(q.sx + q.sw, q.sy + q.sh);
    for (let a = 0; a <= grid; a++) for (let b = 0; b <= grid; b++) {
      const u = a / grid, v = b / grid;
      const M = exact(q.sx + u * q.sw, q.sy + v * q.sh);
      const px = Math.hypot(...(exact(q.sx + u * q.sw + 1, q.sy + v * q.sh).map((p, k) => p - M[k]!) as [number, number]));
      const ex = (P: number[]) => Math.hypot(P[0]! - M[0], P[1]! - M[1]) / px;
      const lin = (o: number[], e1: number[], e2: number[], x: number, y: number) =>
        [o[0]! + x * (e1[0]! - o[0]!) + y * (e2[0]! - o[0]!), o[1]! + x * (e1[1]! - o[1]!) + y * (e2[1]! - o[1]!)];
      const d1 = u + v <= 1 ? lin(NW, NE, SW, u, v) : lin(SE, SW, NE, 1 - u, 1 - v);
      const d2 = u >= v ? lin(NW, NE, SE, u - v, v) : lin(NW, SW, SE, v - u, u);
      worst = Math.max(worst, ex(d1), ex(d2));
    }
  }
  return { max: worst };
}
