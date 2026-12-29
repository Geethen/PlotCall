// Saved labels: localStorage persistence (namespaced per expert, as LS.key in app/js/app.js is),
// CSV export/import.
//
// Column names are the point mode's (app/js/scheme.js `columns`), so src/plotcall/label_rounds.py reads an export directly; the
// columns that only the map mode has (epsg ... geometry) come after them.
import { LABEL_CELL_M, type S2Cell, utmForward, utmInverse } from "./cell.js";
import type { LonLat, PolyCells, Run } from "./polygon.js";
import { runsToText, wktOfRing } from "./polygon.js";
import { ASK_YEAR, isChange, transitionLabel, UNINTERP_REASONS } from "./classes.js";
import { APP_VERSION, CAMPAIGN, CFG, COL_A, COL_B, ROSTER, rosterId, SPACE, TWO } from "../campaign.js";

export { CAMPAIGN };
export const BATCH_ID = "map";
//: Namespaced by expert, so switching identity opens a separate workspace rather than blending two
//: people's calls (LS.key in app/js/app.js).
export const lsLabelsKey = (expertId: string): string => `plotcall-map:labels:${SPACE}:${expertId}`;
/** The point mode's own key, so a name picked on open.html or in the other mode is the name here. */
const LS_EXPERT = `recover-labels:expert:${SPACE}`;

export const EXPORT_COLS = [
  "campaign", "batch_id", "point_id", "lon", "lat",
  // one date writes no transition: `is_change` 0 would claim a stability nobody assessed (scheme.js `toRecord`)
  COL_A, ...(TWO ? [COL_B, "transition", "is_change"] : []), "flags", "confidence",
  ...(TWO ? ["change_year"] : []), "notes", "calibration", "reference", "channel", "rank", "score",
  "expert_id", "labeller", "labelled_at", "seconds_on_point",
  "uninterpretable_reason", "imagery_a", "imagery_b", "app_version",
  // map mode only:
  "epsg", "cell_x", "cell_y", "year_shown",
  // a polygon/box saved in classifier mode: ONLY the cells the classifier showed inside it carry the label
  // (runs, as `runsToText`). Empty = every cell of the geometry.
  "cell_mask",
  // step 2: a polygon label is ONE row (point_id = polygon id, lon/lat = centroid) with its ring here as
  // WKT (EPSG:4326, lon lat); empty on a cell label. Always the last column.
  "geometry",
];

export type LabelRecord = {
  campaign: string;
  batch_id: string;
  /** Stable id of the cell: `<epsg>_<x0>_<y0>`. */
  point_id: string;
  /** Cell centre. */
  lon: number;
  lat: number;
  class_2018: string;
  class_2024: string;
  transition: string;
  is_change: number | "";
  flags: string[];
  confidence: number | "";
  change_year: string;
  notes: string;
  calibration: string;
  reference: string;
  channel: string;
  rank: string;
  score: string;
  expert_id: string;
  labeller: string;
  labelled_at: string;
  seconds_on_point: number | "";
  uninterpretable_reason: string;
  imagery_a: string;
  imagery_b: string;
  app_version: string;
  epsg: number;
  cell_x: number;
  cell_y: number;
  /** Calendar year of the embedding layer on screen when the label was saved. */
  year_shown: number;
  /** WKT POLYGON of a polygon label, "" (or absent in labels stored by step 1) for a cell label. */
  geometry?: string;
  /** Polygon label saved in a model mode: the cells that carry the label, `row:c0-c1;...` (absolute cell indices on
   *  the label's UTM lattice). "" / absent = every cell of `geometry`. */
  cell_mask?: string;
};

export type Draft = {
  c2018: string | null;
  c2024: string | null;
  flags: Set<string>;
  conf: number | null;
  year: string | null;
  reason: string | null;
  reasonText: string;
  /** The class pair that "cannot interpret" cleared, so un-toggling gives it back. Kept IN the
   *  draft so the reducers stay pure (StrictMode runs state updaters twice). */
  stash: { a: string | null; b: string | null } | null;
  notes: string;
};
export const emptyDraft = (): Draft => ({ c2018: null, c2024: null, flags: new Set(), conf: null, year: null, reason: null, reasonText: "", stash: null, notes: "" });

/** Only ask about timing where there is a change to time (renderForm in app/js/app.js, 1319-1322):
 *  a stale year on a stable or uninterpretable draft is cleared in the STATE, not just hidden. */
export const isTimed = (d: Draft): boolean =>
  ASK_YEAR && !d.flags.has("uninterpretable") && (isChange(d.c2018, d.c2024) || d.flags.has("transient_change"));
export const normaliseDraft = (d: Draft): Draft => (!isTimed(d) && d.year ? { ...d, year: null } : d);

export const cellId = (c: Pick<S2Cell, "epsg" | "x0" | "y0">): string => `${c.epsg}_${c.x0}_${c.y0}`;

/** Centre of the 10 m cell, lon/lat. */
export function cellCentre(c: S2Cell): [number, number] {
  return utmInverse(c.x0 + 5, c.y0 + 5, c.epsg);
}

/** Can this draft be saved? (saveable() in app/js/app.js.) "Cannot interpret" needs a reason
 *  instead of classes and a confidence. */
export function saveable(d: Draft): boolean {
  if (d.flags.has("uninterpretable"))
    return !!d.reason && (d.reason !== "other" || !!d.reasonText.trim());
  return !!(d.c2018 && (d.c2024 || !TWO) && d.conf);
}

/** Port of slugExpert() in app/js/app.js (SLUG_LETTERS included): one person typing their name
 *  several ways is one expert, and is not merged with a different one. */
const SLUG_LETTERS: Record<string, string> = { "\u00f8": "o", "\u00e6": "ae", "\u00e5": "a",
  "\u00df": "ss", "\u0111": "d", "\u00f0": "d", "\u00fe": "th", "\u0142": "l", "\u0131": "i", "\u0153": "oe" };
export function slugExpert(name: string): string {
  const s = String(name).toLowerCase()
    .replace(/[^\u0000-\u007f]/g, (ch) => (ch in SLUG_LETTERS ? SLUG_LETTERS[ch]! : ch))
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return "x-" + (s || "anon");
}

/** The id a person's labels are filed under: theirs on the campaign's list, else one made from the name they typed. */
export const expertIdOf = (name: string): string => rosterId(name) ?? slugExpert(name);

/** Who is labelling, by name. A `?expert=` link wins, then what this browser was last told. One name on the list is no
 *  question on somebody's own computer, and a demo has nobody to ask; a shared site always asks (as app.js `restore`). */
export function loadExpert(): string {
  const want = new URLSearchParams(location.search).get("expert");
  if (want) return ROSTER.find((e) => e.id === want)?.name ?? want;
  try {
    const s = JSON.parse(localStorage.getItem(LS_EXPERT) ?? "null") as { id?: string; name?: string } | null;
    if (s?.id && s.name) {
      const listed = ROSTER.find((e) => e.id === s.id);
      if (listed) return listed.name;
      if (!ROSTER.length || s.id.startsWith("x-")) return s.name;
    }
  } catch { /* storage unavailable */ }
  return ROSTER[0] && ((CFG.localServer && ROSTER.length === 1) || CFG.demo) ? ROSTER[0].name : "";
}
export function saveExpert(name: string): void {
  try { localStorage.setItem(LS_EXPERT, JSON.stringify({ id: expertIdOf(name), name: name.trim() })); } catch { /* storage unavailable */ }
}

export function buildRecord(cell: S2Cell, d: Draft, yearShown: number, expert: string, secondsOnPoint: number,
                            imagery: { a: string; b: string } = { a: "", b: "" }): LabelRecord {
  const un = d.flags.has("uninterpretable");
  const [lon, lat] = cellCentre(cell);
  return {
    campaign: CAMPAIGN, batch_id: BATCH_ID, point_id: cellId(cell), lon, lat,
    class_2018: un ? "" : d.c2018 ?? "",
    class_2024: un ? "" : d.c2024 ?? "",
    transition: un ? "" : transitionLabel(d.c2018 ?? "", d.c2024 ?? ""),
    is_change: un || !TWO ? "" : isChange(d.c2018, d.c2024) ? 1 : 0,
    flags: [...d.flags],
    confidence: un ? "" : d.conf ?? "",
    change_year: isTimed(d) ? d.year ?? "" : "", notes: d.notes.trim(),
    calibration: "", reference: "", channel: "map", rank: "", score: "",
    expert_id: expertIdOf(expert), labeller: expert.trim(),
    labelled_at: new Date().toISOString(), seconds_on_point: secondsOnPoint,
    uninterpretable_reason: un ? (d.reason === "other" ? "other: " + d.reasonText.trim() : d.reason ?? "") : "",
    imagery_a: imagery.a, imagery_b: imagery.b, app_version: APP_VERSION,
    epsg: cell.epsg, cell_x: cell.x0, cell_y: cell.y0, year_shown: yearShown, geometry: "", cell_mask: "",
  };
}

export const isPolygonRecord = (r: Pick<LabelRecord, "geometry">): boolean => !!r.geometry;

/** A polygon label: the same record as a cell's (same draft, same columns), one row, positioned at the
 *  centroid; its cells are DERIVED from `geometry` (polygonCells), never stored. `id` re-saves an
 *  existing polygon under its own id (editing a label must not mint a second one). */
export function buildPolygonRecord(ring: LonLat[], pc: PolyCells, d: Draft, yearShown: number, expert: string,
                                   secondsOnPoint: number, id?: string, imagery?: { a: string; b: string },
                                   mask?: { runs: Run[] } | null): LabelRecord {
  const [lon, lat] = pc.centroid;
  const [cx, cy] = utmForward(lon, lat, pc.epsg);
  const cell = { epsg: pc.epsg, x0: Math.floor(cx / LABEL_CELL_M) * LABEL_CELL_M, y0: Math.floor(cy / LABEL_CELL_M) * LABEL_CELL_M, ring: [] as [number, number][] };
  const rec = buildRecord(cell, d, yearShown, expert, secondsOnPoint, imagery);
  return { ...rec, point_id: id ?? `poly_${pc.epsg}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
           lon, lat, channel: mask ? "map_polygon_masked" : "map_polygon", geometry: wktOfRing(ring),
           cell_mask: mask ? runsToText(mask.runs) : "" };
}

/** loadForm() in app/js/app.js: `<key>` or `other: <what they typed>` back apart. */
function reasonFrom(raw: string): { reason: string | null; reasonText: string } {
  let reason = raw ? raw.split(":")[0]! : null;
  let reasonText = raw ? raw.split(":").slice(1).join(":").trim() : "";
  if (reason && !UNINTERP_REASONS.some((r) => r.key === reason)) { reasonText = raw; reason = "other"; }
  return { reason, reasonText };
}

export function draftFromRecord(r: LabelRecord): Draft {
  return {
    c2018: r.class_2018 || null, c2024: r.class_2024 || null,
    flags: new Set(r.flags), conf: r.confidence === "" ? null : Number(r.confidence), notes: r.notes,
    year: r.change_year || null, stash: null, ...reasonFrom(r.uninterpretable_reason),
  };
}

export function loadLabels(expert: string): Record<string, LabelRecord> {
  try {
    const raw = localStorage.getItem(lsLabelsKey(expertIdOf(expert)));
    return raw ? (JSON.parse(raw) as Record<string, LabelRecord>) : {};
  } catch {
    return {};
  }
}

/** A record's JSON, made once per record object: records are replaced on every change, never edited, so the object is
 *  the version. A painted label's `cell_mask` can be hundreds of kB, and every save used to re-serialise every one. */
const recJson = new WeakMap<LabelRecord, string>();
/** Exactly `JSON.stringify(labels)`, from the per-record cache: a save serialises only the record it changed. */
export function labelsJson(labels: Record<string, LabelRecord>): string {
  const parts: string[] = [];
  for (const [k, r] of Object.entries(labels)) {
    // anything but a record object (a hand-edited or damaged store) is serialised as JSON.stringify would, uncached
    let j = r && typeof r === "object" ? recJson.get(r) : JSON.stringify(r);
    if (j === undefined && r && typeof r === "object") { j = JSON.stringify(r); recJson.set(r, j); }
    if (j === undefined) continue;
    parts.push(`${JSON.stringify(k)}:${j}`);
  }
  return `{${parts.join(",")}}`;
}

/** Write the labels; `null` on success, otherwise the reason it was NOT stored (quota, private
 *  mode). The caller must not announce "Saved" on a failure. */
export function persistLabels(expert: string, labels: Record<string, LabelRecord>): string | null {
  try {
    localStorage.setItem(lsLabelsKey(expertIdOf(expert)), labelsJson(labels));
    return null;
  } catch (e) {
    console.warn("localStorage write failed", e);
    return e instanceof DOMException && (e.name === "QuotaExceededError" || e.code === 22)
      ? "browser storage is full" : "browser storage is unavailable";
  }
}

/** The 10 m cell's ring (closed, lon/lat) from its UTM address: what saved labels are drawn from,
 *  so a label never moves by being re-snapped from a rounded lon/lat. */
export function cellRing(epsg: number, x0: number, y0: number): [number, number][] {
  const m = LABEL_CELL_M;
  const ring = ([[x0, y0], [x0 + m, y0], [x0 + m, y0 + m], [x0, y0 + m]] as [number, number][])
    .map((c) => utmInverse(c[0], c[1], epsg));
  ring.push([ring[0]![0], ring[0]![1]]);
  return ring;
}

export type MergeResult = {
  next: Record<string, LabelRecord>;
  added: number;
  replaced: number;
  /** Rows whose cell already has a NEWER label here; the existing one is kept. */
  older: number;
  /** Rows with non-finite lon/lat/cell values, or not label rows at all. */
  rejected: number;
  /** Cells whose stored label was overwritten. */
  replacedIds: string[];
};

/** Merge imported rows. `labelled_at` is compared as a parsed date, never as a string (an offset
 *  or a millisecond-less timestamp sorts wrongly as text). Ties go to the import. */
export function mergeImport(existing: Record<string, LabelRecord>, rows: (LabelRecord | null)[]): MergeResult {
  const next = { ...existing };
  const r: MergeResult = { next, added: 0, replaced: 0, older: 0, rejected: 0, replacedIds: [] };
  for (const row of rows) {
    if (!row || ![row.lon, row.lat, row.epsg, row.cell_x, row.cell_y].every(Number.isFinite)) { r.rejected++; continue; }
    const t = Date.parse(row.labelled_at);
    if (Number.isNaN(t)) { r.rejected++; continue; }
    const have = next[row.point_id];
    if (!have) { next[row.point_id] = row; r.added++; continue; }
    if (t >= Date.parse(have.labelled_at) || Number.isNaN(Date.parse(have.labelled_at))) {
      next[row.point_id] = row; r.replaced++; r.replacedIds.push(row.point_id);
    } else r.older++;
  }
  return r;
}

/** Saved labels, oldest first: the order ←/→ walk through. */
export function orderedIds(labels: Record<string, LabelRecord>): string[] {
  return Object.values(labels)
    .sort((a, b) => a.labelled_at.localeCompare(b.labelled_at) || a.point_id.localeCompare(b.point_id))
    .map((r) => r.point_id);
}

/** A record under the campaign's own column names: the one place `class_2018` / `class_2024` become them. */
export function exportRow(r: LabelRecord): Record<string, unknown> {
  const { class_2018, class_2024, transition, is_change, change_year, ...rest } = r;
  return { ...rest, [COL_A]: class_2018, ...(TWO ? { [COL_B]: class_2024, transition, is_change, change_year } : {}) };
}

// ── CSV (same dialect as the deployed app's toCSV / parseCSV) ────────────────
export function toCSV(records: LabelRecord[], cols: readonly string[] = EXPORT_COLS): string {
  const q = (v: unknown): string => {
    const s = Array.isArray(v) ? v.join("|") : v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const rows = records.map(exportRow);
  return cols.join(",") + "\n" + rows.map((r) => cols.map((c) => q(r[c])).join(",")).join("\n") + "\n";
}

/** Minimal RFC4180-ish reader. Every field stays a string. */
export function parseCSV(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const head = (rows.shift() ?? []).map((h) => h.trim());
  return rows.filter((r) => r.some((v) => v !== "")).map((r) => {
    const o: Record<string, string> = {};
    head.forEach((h, j) => { o[h] = (r[j] ?? "").trim(); });
    return o;
  });
}

/** A blank cell is NaN, not 0 (Number("") is 0, which is a valid longitude). */
const fin = (v: string | undefined): number => (v == null || v.trim() === "" ? NaN : Number(v));

/** One exported row back into a record; `null` if it is not one of ours. */
export function recordFromExport(r: Record<string, string>): LabelRecord | null {
  if (!r.point_id || !r.labelled_at) return null;
  const num = (v: string | undefined): number | "" => (v === "" || v == null ? "" : Number(v));
  const m = /^(\d+)_(-?\d+)_(-?\d+)$/.exec(r.point_id);
  const epsg = fin(r.epsg || m?.[1]);
  const cx = fin(r.cell_x || m?.[2]);
  const cy = fin(r.cell_y || m?.[3]);
  return {
    campaign: r.campaign || CAMPAIGN, batch_id: r.batch_id || BATCH_ID, point_id: r.point_id,
    lon: fin(r.lon), lat: fin(r.lat),
    class_2018: r[COL_A] ?? "", class_2024: TWO ? r[COL_B] ?? "" : "", transition: TWO ? r.transition ?? "" : r[COL_A] ?? "",
    is_change: num(r.is_change),
    flags: String(r.flags || "").split("|").map((s) => s.trim()).filter(Boolean),
    confidence: num(r.confidence), change_year: r.change_year ?? "", notes: r.notes ?? "",
    calibration: r.calibration ?? "", reference: r.reference ?? "", channel: r.channel ?? "",
    rank: r.rank ?? "", score: r.score ?? "",
    expert_id: r.expert_id ?? "", labeller: r.labeller ?? "", labelled_at: r.labelled_at,
    seconds_on_point: num(r.seconds_on_point),
    uninterpretable_reason: r.uninterpretable_reason ?? "", imagery_a: r.imagery_a ?? "", imagery_b: r.imagery_b ?? "",
    app_version: r.app_version ?? "",
    epsg, cell_x: cx, cell_y: cy, year_shown: Number(r.year_shown || 0), geometry: r.geometry ?? "",
    cell_mask: r.cell_mask ?? "",
  };
}

export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8"): void {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ── Checked patches ─────────────────────────────────────────────────────────
// A patch the labeller has looked over and judged, whether or not it got a label. "No polygons" alone cannot
// tell "the model is right here" from "never looked": the mark is what says the first. Kept per expert, beside
// the labels (same namespacing), and exported as its own CSV (one row per patch).
export const lsCheckedKey = (expertId: string): string => `plotcall-map:checked:${SPACE}:${expertId}`;

export type CheckedPatch = {
  patch: string;
  /** the seed block / run shown when it was marked (what was judged) */
  block: string;
  run: string;
  expert_id: string;
  labeller: string;
  checked_at: string;
  /** saved labels inside the patch's bounding box at the time it was marked (0 = judged correct as mapped) */
  labels_at_check: number;
};

export function loadChecked(expert: string): Record<string, CheckedPatch> {
  try {
    const raw = localStorage.getItem(lsCheckedKey(expertIdOf(expert)));
    return raw ? (JSON.parse(raw) as Record<string, CheckedPatch>) : {};
  } catch {
    return {};
  }
}

/** `null` on success, else why it was not stored (as persistLabels). */
export function persistChecked(expert: string, checked: Record<string, CheckedPatch>): string | null {
  try {
    localStorage.setItem(lsCheckedKey(expertIdOf(expert)), JSON.stringify(checked));
    return null;
  } catch (e) {
    console.warn("localStorage write failed", e);
    return e instanceof DOMException && (e.name === "QuotaExceededError" || e.code === 22)
      ? "browser storage is full" : "browser storage is unavailable";
  }
}

export const CHECKED_COLS = ["campaign", "patch_id", "block", "run", "expert_id", "labeller", "checked_at", "labels_at_check"] as const;

export function checkedCsv(rows: CheckedPatch[]): string {
  const q = (v: unknown): string => { const s = String(v ?? ""); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const out = [CHECKED_COLS.join(",")];
  for (const r of [...rows].sort((a, b) => a.patch.localeCompare(b.patch)))
    out.push([CAMPAIGN, r.patch, r.block, r.run, r.expert_id, r.labeller, r.checked_at, r.labels_at_check].map(q).join(","));
  return out.join("\n") + "\n";
}
