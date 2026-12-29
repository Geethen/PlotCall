// TypeScript port of app/js/cell.js (the JS twin of src/plotcall/label_cell.py). The LOGIC is unchanged;
// only types and `export` were added. tests/test_labeller_cell.py bundles this file with esbuild and
// runs it against label_cell.py. If app/js/cell.js changes, change this the same way.
// The labelling cell: one Sentinel-2 pixel, named the same way in every place
// that has to agree about it.
//
// Split out of app.js because this is the code with a SECOND IMPLEMENTATION --
// `src/plotcall/label_cell.py` -- and the two drifting apart is a silent scientific
// fault: the interpreter judges one footprint while the builders reduce over
// another. `tests/test_label_cell.py` runs the two against each other.
//
// That test used to reach into label_app.html and cut these functions out with
// regular expressions that stopped at the first `}` in column 0 -- so a
// reindent could hand it the wrong source, or silently a shorter one. It now
// `require()`s this file and calls the same functions the browser calls,
// because of the export at the foot.
//

// The edge of the unit being labelled, in metres. The original sampling called
// each 10 m cell by MAJORITY COVER, and the model this trains is a 10 m model,
// so the app must ask for the same thing the targets were defined as. WHICH
// 10 m square that is, is the next block: it is a Sentinel-2 pixel, not a
// square around the point. It is drawn on the map (the `cell` layer), it is
// painted into every chip, it is the pixel the dense series reads
// (`denseFetchLive`, and `build_batch_dense.py`), and it is what the brief
// tells the interpreter to judge.
export const LABEL_CELL_M = 10;

// ── THE LABELLING CELL IS ONE SENTINEL-2 PIXEL ──────────────────────────────
// `src/plotcall/label_cell.py` is this code in Python and its header is the reasoning;
// `tests/test_label_cell.py` runs the two against each other in node. In one
// line: a square *centred on the point* straddles four Sentinel-2 pixels and
// covers no one of them, so the interpreter judged one footprint, the dense
// series read a second and the model predicts a third. Snapping the point's
// UTM coordinates down to a multiple of 10 m names the same square in the
// imagery, in the evidence and in the deployed raster (which is written on
// exactly this grid: EPSG:32632, 10 m, origin an exact multiple of 10).
//
// A batch from build_label_batches.py carries its cells BAKED, and that is
// what gets drawn. This path is for a .csv/.geojson dropped on the window,
// which has no bake and is still owed the same unit.
export const WGS_A = 6378137.0, WGS_F = 1 / 298.257223563;
export const WGS_E2 = WGS_F * (2 - WGS_F), WGS_EP2 = WGS_E2 / (1 - WGS_E2);
export const UTM_K0 = 0.9996, DEG = Math.PI / 180;

/** The EPSG code of the UTM zone ALPHAEARTH puts this point in: the standard 6-degree zone, with NO
 *  MGRS exceptions (`aef_epsg` in src/plotcall/label_cell.py). The labeller's cell is the AlphaEarth pixel the
 *  model is trained and mapped on -- every AlphaEarth tile sits in its standard zone on the 10 m lattice,
 *  and inference writes its maps in the covering tile's CRS -- so this is NOT the deployed app's
 *  Sentinel-2/MGRS cell: the two differ in the 32V strip (south-west Norway) and the Svalbard row. */
export function utmEpsg(lon: number, lat: number): number {
  const z = Math.min(Math.max(Math.floor((lon + 180) / 6) + 1, 1), 60);
  return (lat >= 0 ? 32600 : 32700) + z;
}

// The zone's central meridian. On its own lines because the test pulls
// these functions out of this file by brace, and a one-line body has no
// closing brace in column zero to stop at.
export function utmLon0(epsg: number): number {
  return ((epsg % 100) - 1) * 6 - 180 + 3;
}

/** WGS84 -> UTM. Snyder's series, which is good to well under a millimetre
 *  inside a zone — three orders of magnitude finer than the 10 m it is about
 *  to be floored to. */
export function utmForward(lon: number, lat: number, epsg: number): [number, number] {
  const ph = lat * DEG, sp = Math.sin(ph), cp = Math.cos(ph), tp = Math.tan(ph);
  let dl = (lon - utmLon0(epsg)) * DEG;
  while (dl > Math.PI) dl -= 2 * Math.PI;
  while (dl < -Math.PI) dl += 2 * Math.PI;
  const N = WGS_A / Math.sqrt(1 - WGS_E2 * sp * sp);
  const T = tp * tp, C = WGS_EP2 * cp * cp, A1 = cp * dl;
  const e2 = WGS_E2, e4 = e2 * e2, e6 = e4 * e2;
  const M = WGS_A * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * ph
    - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * ph)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * ph)
    - (35 * e6 / 3072) * Math.sin(6 * ph));
  const x = UTM_K0 * N * (A1 + (1 - T + C) * Math.pow(A1, 3) / 6
      + (5 - 18 * T + T * T + 72 * C - 58 * WGS_EP2) * Math.pow(A1, 5) / 120)
    + 500000;
  let y = UTM_K0 * (M + N * tp * (A1 * A1 / 2
    + (5 - T + 9 * C + 4 * C * C) * Math.pow(A1, 4) / 24
    + (61 - 58 * T + T * T + 600 * C - 330 * WGS_EP2) * Math.pow(A1, 6) / 720));
  if (epsg >= 32700) y += 10000000;
  return [x, y];
}

/** UTM -> WGS84. The corners go back one at a time and not as a lon/lat box:
 *  grid convergence rotates the square by up to ~3° at a zone edge, which is
 *  0.45 m over a 10 m cell — 4.5% of the thing being judged. */
export function utmInverse(x: number, y: number, epsg: number): [number, number] {
  const e2 = WGS_E2, e4 = e2 * e2, e6 = e4 * e2;
  x -= 500000;
  if (epsg >= 32700) y -= 10000000;
  const M = y / UTM_K0;
  const mu = M / (WGS_A * (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p1 = mu
    + (3 * e1 / 2 - 27 * Math.pow(e1, 3) / 32) * Math.sin(2 * mu)
    + (21 * e1 * e1 / 16 - 55 * Math.pow(e1, 4) / 32) * Math.sin(4 * mu)
    + (151 * Math.pow(e1, 3) / 96) * Math.sin(6 * mu)
    + (1097 * Math.pow(e1, 4) / 512) * Math.sin(8 * mu);
  const s1 = Math.sin(p1), c1 = Math.cos(p1), t1 = Math.tan(p1);
  const C1 = WGS_EP2 * c1 * c1, T1 = t1 * t1;
  const N1 = WGS_A / Math.sqrt(1 - e2 * s1 * s1);
  const R1 = WGS_A * (1 - e2) / Math.pow(1 - e2 * s1 * s1, 1.5);
  const D = x / (N1 * UTM_K0);
  const lat = p1 - (N1 * t1 / R1) * (D * D / 2
    - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * WGS_EP2) * Math.pow(D, 4) / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * WGS_EP2 - 3 * C1 * C1)
      * Math.pow(D, 6) / 720);
  const lon = utmLon0(epsg) * DEG + (D - (1 + 2 * T1 + C1) * Math.pow(D, 3) / 6
    + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * WGS_EP2 + 24 * T1 * T1)
      * Math.pow(D, 5) / 120) / c1;
  return [lon / DEG, lat / DEG];
}

export interface S2Cell { epsg: number; x0: number; y0: number; ring: [number, number][]; }

/** The AlphaEarth pixel containing (lon, lat), as a lon/lat ring (the name is the deployed app's). Without a zone given,
 *  a cell whose CENTRE lands across a zone meridian is taken in the centre's zone (no tile of the click's zone reaches
 *  it): `aef_cell` in src/plotcall/label_cell.py. */
export function s2Cell(lon: number, lat: number, epsgIn?: number | string): S2Cell {
  if (!Number(epsgIn)) {
    // ... if THAT cell's centre is on its own side; in the few-metre sliver where neither is, the click's zone is kept
    const centreZone = (c: S2Cell): number => {
      const [clon, clat] = utmInverse(c.x0 + LABEL_CELL_M / 2, c.y0 + LABEL_CELL_M / 2, c.epsg);
      return utmEpsg(clon, clat);
    };
    const c = s2Cell(lon, lat, utmEpsg(lon, lat));
    const z = centreZone(c);
    if (z === c.epsg) return c;
    const c2 = s2Cell(lon, lat, z);
    return centreZone(c2) === z ? c2 : c;
  }
  const epsg = Number(epsgIn);
  const [x, y] = utmForward(lon, lat, epsg);
  const x0 = Math.floor(x / LABEL_CELL_M) * LABEL_CELL_M;
  const y0 = Math.floor(y / LABEL_CELL_M) * LABEL_CELL_M;
  const m = LABEL_CELL_M;
  const ring = ([[x0, y0], [x0 + m, y0], [x0 + m, y0 + m], [x0, y0 + m]] as [number, number][])
    .map(c => utmInverse(c[0], c[1], epsg));
  ring.push([ring[0]![0], ring[0]![1]]);
  return { epsg: epsg, x0: x0, y0: y0, ring: ring };
}
