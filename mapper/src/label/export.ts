// The exports beside the labels CSV: polygons and points as GeoJSON, and every labelled CELL as a CSV row -- the table a
// model is retrained on. Where a model map is open, each cell also says what the map has there.
import { classAtUtmCell } from "../patchmap/load.js";
import { LABEL_CELL_M, utmForward, utmInverse } from "./cell.js";
import { CAMPAIGN, COL_A, COL_B, TWO } from "../campaign.js";
import type { LonLat, PolyCells } from "./polygon.js";
import { cellCentreUtm, cellsOfRuns, polygonCells, ringFromWkt, runCount, runsFromText, signedArea } from "./polygon.js";
import type { LabelRecord } from "./store.js";
import { sameAnswer } from "./classes.js";
import { exportRow, isPolygonRecord } from "./store.js";

/** What a label says, under the campaign's own column names; the same in every export. */
function properties(r: LabelRecord): Record<string, unknown> {
  const all = exportRow(r), out: Record<string, unknown> = {};
  for (const k of ["point_id", COL_A, ...(TWO ? [COL_B, "transition", "is_change", "change_year"] : []), "confidence", "notes",
    "uninterpretable_reason", "expert_id", "labeller", "labelled_at", "year_shown"]) out[k] = all[k];
  return { ...out, flags: r.flags.join("|") };
}

/** A record's cells: a polygon's from its ring, a point label's the one cell it is. */
export function cellsOfRecord(r: LabelRecord): { epsg: number; cells: [number, number][]; pc: PolyCells | null } {
  if (isPolygonRecord(r)) {
    const ring = ringFromWkt(r.geometry!);
    if (!ring) return { epsg: r.epsg, cells: [], pc: null };
    const pc = polygonCells(ring);
    // a masked polygon: only the cells the model showed (on the polygon's own lattice, so `pc.epsg`)
    // indices are on the lattice of the zone the label was SAVED in (r.epsg), never a re-derived one; a malformed mask
    // is no cells, never "every cell of the geometry"
    if (r.cell_mask) {
      const runs = runsFromText(r.cell_mask);
      return { epsg: r.epsg, cells: runs ? [...cellsOfRuns(runs)] : [], pc };
    }
    return { epsg: pc.epsg, cells: [...cellsOfRuns(pc.runs)], pc };
  }
  return { epsg: r.epsg, cells: [[r.cell_x / LABEL_CELL_M, r.cell_y / LABEL_CELL_M]], pc: null };
}

// ---- GeoJSON ------------------------------------------------------------------------------------
/** RFC 7946: exterior ring counter-clockwise. */
const ccw = (ring: LonLat[]): LonLat[] => (signedArea(ring) < 0 ? ring.slice().reverse() : ring);

export function polygonsGeoJSON(records: LabelRecord[]): object {
  const feats = [];
  for (const r of records) {
    if (!isPolygonRecord(r)) continue;
    const ring = ringFromWkt(r.geometry!);
    if (!ring) continue;
    const pc = polygonCells(ring);
    feats.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [ccw(ring)] },
      properties: {
        ...properties(r), epsg: r.cell_mask ? r.epsg : pc.epsg,
        n_cells: r.cell_mask ? runCount(runsFromText(r.cell_mask) ?? []) : pc.count, n_cells_geometry: pc.count,
        cell_mask: r.cell_mask ?? "",
        area_m2: r.cell_mask ? runCount(runsFromText(r.cell_mask) ?? []) * 100 : pc.areaM2, crosses_utm_seam: pc.crossesSeam,
      },
    });
  }
  return { type: "FeatureCollection", name: `${CAMPAIGN}_polygons`, crs: { type: "name", properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" } }, features: feats };
}

/** The point samples (every label that is one 10 m cell, not a polygon) as GeoJSON Points at the cell's centre,
 *  with the cell itself (epsg, cell_x, cell_y: its lower-left corner on the UTM 10 m grid) so the exact pixel
 *  can be recovered. */
export function pointsGeoJSON(records: LabelRecord[]): object {
  const feats = records.filter((r) => !isPolygonRecord(r)).map((r) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [r.lon, r.lat] },
    properties: {
      ...properties(r), epsg: r.epsg, cell_x: r.cell_x, cell_y: r.cell_y,
    },
  }));
  return { type: "FeatureCollection", name: `${CAMPAIGN}_points`, crs: { type: "name", properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" } }, features: feats };
}

// ---- cells CSV ----------------------------------------------------------------------------------
const CLASS_COLS = [COL_A, ...(TWO ? [COL_B, "transition"] : [])];
export const CELLS_COLUMNS = ["campaign", "point_id", "expert_id", "epsg", "x", "y", "lon", "lat", ...CLASS_COLS, "confidence", "flags",
  "model_map", "model_class", "model_agrees"];

const q = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export interface CellsCsvResult { csv: string; rows: number; marks: number; skipped: number; unread: number }
/** An open model map, asked for its class (a legend name, or null) at each cell index of zone `epsg`. */
export interface ModelAt { name: string; names: readonly string[]; at(epsg: number, cells: [number, number][]): Promise<(string | null)[]> }

/** One row per labelled cell, at its centre (`x`, `y` in `epsg`). "Cannot interpret" has no class and is left out. The
 *  `model_` columns are blank where no open map covers the cell, and `model_agrees` also where the map's classes are not
 *  the label's kind (a one-date map against a two-date label): a blank never means "agrees". Of several maps, the first
 *  that covers a cell answers for it, and `model_map` says which that was. */
export async function cellsCsv(records: LabelRecord[], maps: ModelAt[]): Promise<CellsCsvResult> {
  const lines: string[] = [CELLS_COLUMNS.join(",")];
  const arrows = maps.map((m) => m.names.some((n) => n.includes("->")));
  let marks = 0, skipped = 0, unread = 0;
  for (const r of records) {
    const { epsg, cells } = r.transition ? cellsOfRecord(r) : { epsg: 0, cells: [] };
    if (!cells.length) { skipped++; continue; }
    const row = exportRow(r), said = TWO ? r.transition : r.class_2018;
    const classes = CLASS_COLS.map((c) => row[c]);
    const there: (string | null)[] = cells.map(() => null), by: number[] = [];
    try {
      for (let m = 0; m < maps.length; m++) {
        const todo = there.flatMap((v, i) => (v === null ? [i] : []));
        if (!todo.length) break;
        (await maps[m]!.at(epsg, todo.map((i) => cells[i]!))).forEach((v, k) => { if (v !== null) { there[todo[k]!] = v; by[todo[k]!] = m; } });
      }
    } catch { unread++; }
    for (let i = 0; i < cells.length; i++) {
      const [cx, cy] = cells[i]!;
      const [x, y] = cellCentreUtm(cx, cy);
      const [lon, lat] = utmInverse(x, y, epsg);
      const model = there[i] ?? "";
      lines.push([CAMPAIGN, r.point_id, r.expert_id, epsg, x, y, lon.toFixed(7), lat.toFixed(7), ...classes, r.confidence, r.flags.join("|"),
        model && maps[by[i]!]!.name, model, model && arrows[by[i]!] === TWO ? Number(sameAnswer(model, said)) : ""].map(q).join(","));
    }
    marks++;
  }
  return { csv: lines.join("\n") + "\n", rows: lines.length - 1, marks, skipped, unread };
}
