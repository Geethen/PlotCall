import { DEQUANT_DIVISOR, DIFF_BANDS, NODATA_INT8, NUM_BANDS } from "./constants.js";

/**
 * Dequantized value of every int8, indexed by the value's unsigned byte
 * (`v & 0xff`): `(v / 127.5)² · sign(v)`.
 */
const DEQUANT_LUT = (() => {
  const lut = new Float32Array(256);
  for (let v = -128; v < 128; v++) {
    lut[v & 0xff] = (v * Math.abs(v)) / (DEQUANT_DIVISOR * DEQUANT_DIVISOR);
  }
  return lut;
})();

/** Dequantize one int8 value. */
export function dequantize(value: number): number {
  return DEQUANT_LUT[value & 0xff]!;
}

/**
 * Read the dequantized 64-band vector of one pixel from a
 * `[64, height, width]` tile, or `null` if the pixel is nodata.
 */
export function readPixelVector(
  embeddings: Int8Array,
  height: number,
  width: number,
  row: number,
  col: number,
): Float32Array | null {
  const planeSize = height * width;
  const offset = row * width + col;
  if (embeddings[offset] === NODATA_INT8) {
    return null;
  }
  const vector = new Float32Array(NUM_BANDS);
  for (let band = 0; band < NUM_BANDS; band++) {
    vector[band] = dequantize(embeddings[band * planeSize + offset]!);
  }
  return vector;
}

/** The model's feature space: one year (64-d, as the upstream example) or first year + difference (128-d). */
export type FeatureSet = "year" | "diff";
export const featureDims = (f: FeatureSet): number => (f === "diff" ? DIFF_BANDS : NUM_BANDS);

/**
 * The feature vector of one pixel of a tile: `year` is the dequantised 64-band vector; `diff` is
 * [dequantised eA ; eB - eA] (128 values; needs a pair tile). `null` for nodata in either year.
 * The same arithmetic as the `*_diff` ONNX graphs (models/make_models.py `pixels_diff_from_int8`).
 */
export function readPixelFeature(
  tile: { embeddings: Int8Array; embeddings2: Int8Array | null; height: number; width: number },
  row: number,
  col: number,
  feature: FeatureSet,
): Float32Array | null {
  const a = readPixelVector(tile.embeddings, tile.height, tile.width, row, col);
  if (!a || feature === "year") return a;
  if (!tile.embeddings2) return null;
  const b = readPixelVector(tile.embeddings2, tile.height, tile.width, row, col);
  if (!b) return null;
  const out = new Float32Array(DIFF_BANDS);
  for (let i = 0; i < NUM_BANDS; i++) { out[i] = a[i]!; out[NUM_BANDS + i] = b[i]! - a[i]!; }
  return out;
}
