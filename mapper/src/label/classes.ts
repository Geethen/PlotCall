// The campaign's classes and flags, in the shapes the label panel and the keys use. The classes come from plotcall.yaml;
// the flags are app/js/app.js's ALL_FLAGS (same ids, keys and wording: tests/test_map_app.py), narrowed by `flags:`.
import { CFG, type ClassDef, DATE_A, DATE_B, DATES, TWO } from "../campaign.js";

export type ClassKey = string;
const WHEN = DATES.map((d) => d.label).join(" or ");

const BUILT_IN: ClassDef[] = [
  { key: "Nature", name: "Nature", k: "A", k2: "Z", css: "nature", colour: "#2f9e44", hint: "neither farmed nor built" },
  { key: "Cropland", name: "Cropland", k: "S", k2: "X", css: "cropland", colour: "#f0a30a", hint: "planted and cultivated" },
  { key: "Artificial", name: "Artificial", k: "D", k2: "C", css: "artificial", colour: "#d6336c", hint: "man-made cover" },
];
/** `key` is what is written in the data, `name` what is shown. A class without a colour in the file keeps the built-in one. */
export const CLASSES: readonly ClassDef[] = (CFG.classes?.length ? CFG.classes : BUILT_IN).map((c) => ({
  ...c, colour: c.colour || BUILT_IN.find((b) => b.key.toLowerCase() === c.key.toLowerCase())?.colour || "#868e96",
}));
const nameOf = (key: string): string => CLASSES.find((c) => c.key === key)?.name ?? key;

const ALL_FLAGS: readonly { key: string; label: string; k: string; tone?: "caution"; tip: string }[] = [
  { key: "unsure", label: "unsure", k: "U", tone: "caution",
    tip: "Use when you can make a best interpretation but the evidence is weak or ambiguous." },
  { key: "uninterpretable", label: "cannot interpret", k: "K", tone: "caution",
    tip: "No defensible class can be assigned . This sample will be excluded from training." },
  { key: "mixed", label: "mixed 10 m square", k: "M", tone: "caution",
    tip: "The 10 m label square contains more than one class and the majority is uncertain." },
  { key: "imagery_gap", label: "imagery date gap", k: "G", tone: "caution",
    tip: `The nearest captures are far from ${WHEN}, so an apparent difference may reflect the date gap.` },
  { key: "transient_change", label: "change seen, endpoints match", k: "T",
    tip: `A temporary change occurred between ${DATE_A.label} and ${DATE_B.label}, but the class is the same at both dates.` },
  { key: "interesting", label: "flag for review", k: "R",
    tip: "Mark an unusual or difficult sample for later discussion." },
];

export const FLAGS = ALL_FLAGS.filter((f) => !CFG.flags || CFG.flags.includes(f.key)).filter((f) => TWO || f.key !== "transient_change");

export const ASK_YEAR = TWO && CFG.askChangeYear !== false;
export const CHANGE_YEARS = [`<${DATE_A.year}`, ...Array.from({ length: DATE_B.year - DATE_A.year + 1 }, (_, i) => String(DATE_A.year + i)), "unclear"];

// Why a point could not be interpreted (app/js/app.js UNINTERP_REASONS): a structured answer
// because the useful read is a count per cause.
export const UNINTERP_REASONS = [
  { key: "cloud", label: "cloud or shadow" },
  { key: "no_imagery", label: "no imagery at one date" },
  { key: "resolution", label: "resolution too coarse" },
  { key: "date_gap", label: "capture dates too far from targets" },
  { key: "artefact", label: "image artefact or loading failure" },
  { key: "other", label: "other" },
];

export const isChange = (a: string | null, b: string | null): boolean => TWO && !!(a && b && a !== b);
/** What a label says, as stored: "A -> B", or with one date just the class. */
export const transitionLabel = (a: string, b: string): string => (TWO ? a + " -> " + b : a);
/** The same with the names people see. */
export const shownTransition = (t: string): string => t.split(" -> ").map(nameOf).join(" → ");

type RGB = [number, number, number];
const hex = (c: string): RGB => { const n = parseInt(c.replace("#", ""), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
/** Changes need colours apart from the classes' own and from each other: hues round the wheel, in class order. */
function changeColour(i: number, n: number): RGB {
  const h = (i / Math.max(1, n)) * 360, f = (k: number) => { const x = (k + h / 60) % 6; return 0.9 - 0.75 * Math.max(0, Math.min(x, 4 - x, 1)); };
  return [Math.round(f(5) * 255), Math.round(f(3) * 255), Math.round(f(1) * 255)];
}
const COLOURS: Record<string, RGB> = {};
for (const c of CLASSES) COLOURS[transitionLabel(c.key, c.key)] = hex(c.colour);
if (TWO) {
  const changes = CLASSES.flatMap((a) => CLASSES.filter((b) => b !== a).map((b) => transitionLabel(a.key, b.key)));
  changes.forEach((t, i) => { COLOURS[t] = changeColour(i, changes.length); });
}
/** Colour of a saved label: a stable one in its class's colour, each change in its own. */
export function transitionRgb(t: string, uninterpretable = false): RGB {
  return uninterpretable ? [160, 160, 160] : COLOURS[t] ?? [160, 160, 160];
}
export const TRANSITION_LEGEND = Object.entries(COLOURS);

/** The campaign's full guidelines, when it has them. */
export const cribsheetUrl = (): string => CFG.cribsheetUrl ?? "";

/** Is a model map's class the same answer as `t`? A map may be written with the campaign's class codes or its names. */
export function sameAnswer(mapClass: string, t: string): boolean {
  const plain = (x: string) => x.split(/\s*(?:->|→)\s*/).map((c) => c.trim().toLowerCase()).join(">");
  return plain(mapClass) === plain(t) || plain(mapClass) === plain(shownTransition(t));
}
