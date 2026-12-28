// The picture of a patch map: one RGBA ImageData cut into the mesh's blocks.
// Three layers: "class", coloured by the legend; "prob", the largest of the class probabilities on a sequential ramp from
// 1/K (the least it can be with K classes) to 1; "blend", the class colour carried by that confidence, either fading to one
// grey ("suppress") or darkening ("shade"). The change / stable filters go by the class NAME. `maxBelow` keeps only the cells
// less certain than that. `differsFrom` is another map's cells on the same grid, given as class names: only where the two
// disagree is drawn.
import type { GridGeo, Quad } from "./geo.js";
import { meshQuads } from "./geo.js";
import type { PatchMap } from "./load.js";
import { NODATA, PROB_SCALE } from "./decode.js";

export type PatchFilter = "all" | "change" | "stable";
export type PatchLayerKind = "class" | "prob" | "blend";
export type BlendStyle = "suppress" | "shade";
export interface RenderOpts { filter: PatchFilter; layer: PatchLayerKind; maxBelow: number | null; blend?: BlendStyle; differsFrom?: PatchMap | null;
  /** class names picked for the class mask: drawn in the selection's yellow (what a shape will label), the rest faded */
  hi?: readonly string[] }
/** The selection's yellow, and how faded the classes that are not picked are drawn beside it. */
export const HI_RGB: readonly [number, number, number] = [255, 235, 0];
export const HI_FADE = 0.3;

/** The neutral every class converges to under "suppress". */
export const SUPPRESS_GREY: [number, number, number] = [190, 190, 190];
/** "shade": the brightness at the 1/k floor (1 at max p = 1). */
export const SHADE_FLOOR = 0.2;
/** Confidence in [0, 1]: max p rescaled from [1/k, 1]. */
export const confidenceOf = (p: number, k: number): number => Math.min(1, Math.max(0, (p - 1 / k) / (1 - 1 / k)));
/** A class colour carried by confidence t in [0, 1]. */
export function blendColor(c: readonly [number, number, number] | readonly number[], t: number, style: BlendStyle): [number, number, number] {
  if (style === "shade") {
    const k = SHADE_FLOOR + (1 - SHADE_FLOOR) * t;
    return [Math.round(c[0]! * k), Math.round(c[1]! * k), Math.round(c[2]! * k)];
  }
  const g = SUPPRESS_GREY;
  return [Math.round(g[0] + (c[0]! - g[0]) * t), Math.round(g[1] + (c[1]! - g[1]) * t), Math.round(g[2] + (c[2]! - g[2]) * t)];
}
/** CSS gradient of the blend legend for one class colour: low confidence (left) to high (right). */
export const blendGradient = (c: readonly number[], style: BlendStyle): string =>
  `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1].map((t) => `rgb(${blendColor(c, t, style).join(",")})`).join(", ")})`;

/** viridis at 0, 1/8 ... 1 */
export const PROB_STOPS: [number, number, number][] = [
  [68, 1, 84], [71, 45, 123], [59, 82, 139], [44, 114, 142], [33, 145, 140], [40, 174, 128], [94, 201, 98], [173, 220, 48], [253, 231, 37],
];
/** The colour of a max probability p in [1/k, 1] (clamped), linearly between the viridis stops. */
export function probColor(p: number, k: number): [number, number, number] {
  const t = confidenceOf(p, k) * (PROB_STOPS.length - 1);
  const i = Math.min(PROB_STOPS.length - 2, Math.floor(t)), f = t - i;
  const a = PROB_STOPS[i]!, b = PROB_STOPS[i + 1]!;
  return [Math.round(a[0] + f * (b[0] - a[0])), Math.round(a[1] + f * (b[1] - a[1])), Math.round(a[2] + f * (b[2] - a[2]))];
}
/** CSS gradient of the legend bar. */
export const probGradient = (): string => `linear-gradient(to right, ${PROB_STOPS.map((c) => `rgb(${c.join(",")})`).join(", ")})`;

/** 256 colours indexed by the uint8 posterior value: v / 250 on the ramp; 251..254 (outside the x 250 scale) clamp to the top
 *  of the ramp; 255 is no data (never drawn, black here). */
export function probLut(k: number): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  for (let v = 0; v < 255; v++) lut.set(probColor(Math.min(v, PROB_SCALE) / PROB_SCALE, k), v * 3);
  return lut;
}

export function buildImage(p: PatchMap, o: RenderOpts): ImageData {
  const { w, h } = p.grid, lg = p.legend, pr = p.probs;
  const out = new Uint8ClampedArray(w * h * 4);
  const k0 = pr?.k ?? 2, lut = probLut(k0);
  const needProbs = o.layer !== "class" || o.maxBelow !== null;
  const style: BlendStyle = o.blend ?? "suppress";
  // the blend colour per (class, uint8 max p): 256 x classes, built once
  const blendLut = o.layer === "blend" ? new Uint8Array(256 * lg.colors.length * 3) : null;
  if (blendLut) for (let k = 0; k < lg.colors.length; k++) {
    const c = lg.colors[k];
    if (!c || !lg.has[k]) continue;
    for (let v = 0; v < 256; v++) blendLut.set(blendColor(c, confidenceOf(Math.min(v, PROB_SCALE) / PROB_SCALE, k0), style), (k * 256 + v) * 3);
  }
  const hiOn = !!o.hi?.length, hi = new Set(o.hi ?? []);
  const hiFlag = lg.names.map((n) => !!n && hi.has(n));
  for (let i = 0; i < p.codes.length; i++) {
    const v = p.codes[i]!;
    if (v === NODATA || !lg.has[v] || lg.alpha[v] === 0) continue;     // alpha="0" in the qml = transparent
    if (o.differsFrom) { const r = o.differsFrom.codes[i]!; if (r === NODATA || o.differsFrom.legend.names[r] === lg.names[v]) continue; }
    let cls = v;
    if (needProbs) {
      if (!pr) continue;                                              // not loaded yet: nothing to draw
      const m = pr.maxp[i]!;
      if (m === NODATA) continue;
      if (o.maxBelow !== null && m / PROB_SCALE >= o.maxBelow) continue;
      if (o.layer === "prob") cls = pr.arg[i]!;
    }
    if (o.filter === "change" && lg.stable[cls]) continue;
    if (o.filter === "stable" && !lg.stable[cls]) continue;
    if (hiOn && hiFlag[v]) {                                          // picked for the class mask (by the class map's class)
      out[i * 4] = HI_RGB[0]; out[i * 4 + 1] = HI_RGB[1]; out[i * 4 + 2] = HI_RGB[2]; out[i * 4 + 3] = 255;
      continue;
    }
    if (o.layer === "prob") {
      const m = pr!.maxp[i]!;
      out[i * 4] = lut[m * 3]!; out[i * 4 + 1] = lut[m * 3 + 1]!; out[i * 4 + 2] = lut[m * 3 + 2]!; out[i * 4 + 3] = 255;
    } else if (blendLut) {
      // the class map's own class (it wins a tie with the argmax), carried by its max p
      const j = (v * 256 + pr!.maxp[i]!) * 3;
      out[i * 4] = blendLut[j]!; out[i * 4 + 1] = blendLut[j + 1]!; out[i * 4 + 2] = blendLut[j + 2]!; out[i * 4 + 3] = lg.alpha[v]!;
    } else {
      const c = lg.colors[v]!;
      out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = lg.alpha[v]!;
    }
    if (hiOn) out[i * 4 + 3] = Math.round(out[i * 4 + 3]! * HI_FADE);
  }
  return new ImageData(out, w, h);
}

export interface QuadImage { quad: Quad; image: ImageBitmap }
export async function buildQuadImages(p: PatchMap, o: RenderOpts): Promise<QuadImage[]> {
  const img = buildImage(p, o);
  const quads = meshQuads(p.grid as GridGeo);
  return Promise.all(quads.map(async (quad) => ({
    quad, image: await createImageBitmap(img, quad.sx, quad.sy, quad.sw, quad.sh, { premultiplyAlpha: "none" }),
  })));
}
export function closeQuadImages(q: QuadImage[]): void { for (const x of q) x.image.close(); }
