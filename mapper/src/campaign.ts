// What this campaign is, from plotcall.yaml. app/js/settings.js has read and checked the file before this module runs
// (map_app.html loads it first), so nothing here validates; everything campaign-specific in the app is asked from here.
//
// Internally the two answers are still `c2018` and `c2024` (Draft) and `class_2018` / `class_2024` (LabelRecord): the
// first and the second date of whatever campaign it is. `COL_A` / `COL_B` are the names they have in every file, Sheet
// and CSV, and store.ts translates at that edge only. With one date the second is always null.

export type ClassDef = { key: string; name: string; hint: string; css: string; colour: string; k: string; k2: string };
export type DateDef = { label: string; slug: string; col: string; date: string; year: number; hint: string };
export type Person = { id: string; name: string };
export type BatchEntry = { file: string; batch_id: string; campaign?: string; n?: number; assigned?: Record<string, number> };
export type MapValue = { value: number; label: string; colour: string };
export type UserLayer = { key: string; name: string; type: string; basemap?: boolean; endYear?: number; note?: string } & Record<string, unknown>;

type Config = {
  campaign?: string; title?: string; heading?: string; cribsheetUrl?: string; experts?: Person[]; manifest?: string;
  sheetUrl?: string; submitToken?: string; labelsFile?: string; localServer?: boolean; demo?: boolean;
  dates?: DateDef[]; classes?: ClassDef[]; flags?: string[]; rules?: string[]; askChangeYear?: boolean;
  evidence?: { wayback: boolean; maps: string[] }; layers?: UserLayer[]; pointZoom?: number;
  modelMap?: { url?: string; values?: MapValue[] };
  fileId?: string; fileVersion?: string; fileBatches?: BatchEntry[];
};
type Shared = { space(campaign: string, fileId?: string): string; REFERENCE_MAPS: Record<string, unknown> };
const g = globalThis as unknown as { LABEL_APP_CONFIG?: Config; LABEL_APP_CONFIG_ERRORS?: string[]; PlotCallConfig?: Shared;
  CampaignFile?: { batch(id: string, file: string): Promise<string> } };

export const CFG: Config = { ...g.LABEL_APP_CONFIG };
// The point mode's URL overrides (app.js), refused in the same places: nothing in a link may re-point a demo or a file.
if (!CFG.demo && !CFG.fileId) {
  const q = new URLSearchParams(globalThis.location?.search ?? "");
  const c = CFG as Record<string, unknown>;
  for (const [param, key] of [["sheetUrl"], ["manifest"], ["campaign"], ["submitToken"], ["eeProject"], ["eeClientId"], ["eeAuthMode"], ["eeTokenUrl"],
    ["eeAuth", "eeAuthMode"], ["ee_project_id", "eeProject"], ["ee_client_id", "eeClientId"], ["zoom", "pointZoom"]] as [string, string?][]) {
    const v = q.get(param);
    if (v) c[key ?? param] = param === "zoom" ? Number(v) : v;
  }
}
export const CONFIG_ERRORS: string[] = g.LABEL_APP_CONFIG_ERRORS ?? [];
export const CAMPAIGN = CFG.campaign || "map";
/** The name this campaign's work is stored under in this browser (settings.js `space`). */
export const SPACE = g.PlotCallConfig?.space(CAMPAIGN, CFG.fileId) ?? CAMPAIGN;

const DEFAULT_DATES: DateDef[] = [2018, 2024].map((y) => ({ label: String(y), slug: String(y), col: `class_${y}`, date: `${y}-07-01`, year: y, hint: "" }));
export const DATES: DateDef[] = CFG.dates?.length ? CFG.dates : DEFAULT_DATES;
export const TWO = DATES.length > 1;
export const DATE_A = DATES[0]!;
/** The second date; with one date, the same one, so year arithmetic never needs a special case. */
export const DATE_B = DATES[DATES.length - 1]!;
/** Evidence the campaign asked for; without an `evidence:` block, everything. */
export const EVIDENCE = CFG.evidence ?? { wayback: true, maps: Object.keys(g.PlotCallConfig?.REFERENCE_MAPS ?? {}) };
export const COL_A = DATE_A.col;
export const COL_B = DATE_B.col;

/** Which of the campaign's people is `name`? Their id, or null for somebody who typed their own. */
export const ROSTER: Person[] = CFG.experts ?? [];
export const rosterId = (name: string): string | null => ROSTER.find((e) => e.name === name.trim())?.id ?? null;

/** Written on every label: which build, and which campaign file it was made from. */
export const APP_VERSION = "map-1.0.0" + (CFG.fileVersion ? `+${CFG.fileVersion}` : "");

/** A square to go and look at: one point of a batch. */
export type Area = { id: string; lon: number; lat: number; km: number; readers: string[] };

/** The campaign's areas, from the same batches the point mode labels. None is normal: the map is then free to roam. */
export async function loadAreas(): Promise<Area[]> {
  const base = (CFG.manifest || "batches/index.json").replace(/[^/]*$/, "");
  let list = CFG.fileBatches;
  try {
    if (!list) {
      const r = await fetch(CFG.manifest || "batches/index.json", { cache: "no-store" });
      if (!r.ok) return [];
      const j = await r.json();
      list = ((j.batches ?? j) as BatchEntry[]).filter((b) => !b.campaign || b.campaign === CAMPAIGN);
    }
  } catch { return []; }
  const read = async (b: BatchEntry): Promise<Area[]> => {
    const text = CFG.fileId ? await g.CampaignFile!.batch(CFG.fileId, b.file) : await (await fetch(base + b.file, { cache: "no-store" })).text();
    const { points } = JSON.parse(text) as { points: Record<string, unknown>[] };
    return points.map((p) => ({
      id: String(p.id), lon: Number(p.lon), lat: Number(p.lat), km: Number(p.cell_km) || 5,
      readers: (Array.isArray(p.required_readers) ? p.required_readers.map(String) : p.primary_expert ? [String(p.primary_expert)] : []),
    })).filter((a) => Number.isFinite(a.lon) && Number.isFinite(a.lat));
  };
  return (await Promise.all(list.map(read))).flat();
}
/** An area given to nobody in particular is for everybody, as in the point mode. */
export const areaIsMine = (a: Area, expertId: string): boolean => !a.readers.length || a.readers.includes(expertId);
export function areaBounds(a: Area): [number, number, number, number] {
  const dLat = a.km / 2 / 110.574, dLon = a.km / 2 / (111.32 * Math.cos((a.lat * Math.PI) / 180));
  return [a.lon - dLon, a.lat - dLat, a.lon + dLon, a.lat + dLat];
}
