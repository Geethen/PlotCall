import { NODATA_INT8, NUM_BANDS } from "../aef/constants.js";
import type { FeatureSet } from "../aef/dequantize.js";
import { dequantize, featureDims } from "../aef/dequantize.js";
import type { AefTileData } from "../aef/get-tile-data.js";

/**
 * Sample up to `maxSamples` valid pixels, spread evenly over `tiles` on a
 * regular grid, and return their feature vectors, row-major: dequantized
 * 64-band vectors (`year`), or the 128-d "eA ++ (eB - eA)" vectors
 * (`diff`, pair tiles only; a pixel that is nodata in either year is skipped).
 */
export function samplePixels(
  tiles: readonly AefTileData[],
  maxSamples: number,
  feature: FeatureSet = "year",
): Float32Array {
  if (tiles.length === 0) {
    return new Float32Array(0);
  }
  const dims = featureDims(feature);
  const perTile = Math.max(1, Math.floor(maxSamples / tiles.length));
  const vectors: number[] = [];
  for (const tile of tiles) {
    const { embeddings, embeddings2, height, width } = tile;
    if (feature === "diff" && !embeddings2) {
      continue;
    }
    const planeSize = height * width;
    // A grid of at most `perTile` pixels
    const step = Math.max(1, Math.ceil(Math.sqrt(planeSize / perTile)));
    for (let row = Math.floor(step / 2); row < height; row += step) {
      for (let col = Math.floor(step / 2); col < width; col += step) {
        const offset = row * width + col;
        if (embeddings[offset] === NODATA_INT8 || (feature === "diff" && embeddings2![offset] === NODATA_INT8)) {
          continue;
        }
        for (let band = 0; band < NUM_BANDS; band++) {
          vectors.push(dequantize(embeddings[band * planeSize + offset]!));
        }
        if (feature === "diff") {
          for (let band = 0; band < NUM_BANDS; band++) {
            const i = band * planeSize + offset;
            vectors.push(dequantize(embeddings2![i]!) - dequantize(embeddings[i]!));
          }
        }
      }
    }
  }
  return Float32Array.from(vectors);
}
