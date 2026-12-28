import type { MinimalTileData } from "@developmentseed/deck.gl-raster";
import type { GetTileDataOptions } from "@developmentseed/deck.gl-zarr";
import type { Texture } from "@luma.gl/core";
import * as zarr from "zarrita";
import type { ModelName } from "../onnx/model-runner.js";
import { NUM_BANDS, YEAR_IDX_B } from "./constants.js";

/** Which model output a tile's `valueTexture` holds. */
export type TileResult = {
  /** The model that wrote the values. */
  model: ModelName;
  /** The analysis generation the values belong to. */
  generation: number;
};

/**
 * Per-tile data: the raw embeddings stay on the CPU, for the models and for
 * reading clicked pixels, next to two textures on deck.gl's device.
 */
export type AefTileData = MinimalTileData & {
  /** `z/x/y` of the tile in the source's tile grid. */
  key: string;
  /** Raw int8 embeddings, `[64, height, width]` in C order (row-major). In a PAIR tile (step 3: Change mode and
   *  the difference features) this is the first date. */
  embeddings: Int8Array;
  /** Step 3: the same tile for the second date, only in a pair tile, else `null`. Uploaded to nothing: only the models read it. */
  embeddings2: Int8Array | null;
  /** Step 3: the time index `embeddings` was fetched for (the selection's year, or the first date's in a pair tile). A tile loaded under
   *  an earlier selection is stale: analysis and sampling only use tiles that match the current one. */
  yearIdx: number;
  /** r8sint 2D array texture; layer `i` is band `i`. Draws the RGB composite. */
  bandTexture: Texture;
  /** r32float texture holding the latest model output, one value per pixel. */
  valueTexture: Texture;
  /** What `valueTexture` holds, or `null` before the first model run. */
  result: TileResult | null;
};

/**
 * Fetch one spatial chunk × all 64 bands for the pinned year, keep the int8
 * array, and upload it as an `r8sint` 2D array texture. Zarrita's row-major
 * `[band, y, x]` layout matches the texture's layer-major storage, so no
 * transpose is required.
 */
export async function loadTile(
  arr: zarr.Array<"int8", zarr.Readable>,
  options: GetTileDataOptions,
  /** step 3: also fetch the second date (the layer's selection is then pinned to the first) */
  pair = false,
): Promise<AefTileData> {
  const { device, sliceSpec, height, width, signal, x, y, z } = options;

  // The ZarrLayer builds one slice per array dim, with the pinned `time` as a plain number (the band dim is
  // `null`, the two spatial dims are slices): the second year is the same slice with that number replaced.
  const timeAt = sliceSpec.findIndex((s) => typeof s === "number");
  const [chunk, chunk2] = await Promise.all([
    zarr.get(arr, sliceSpec, { signal }),
    pair && timeAt >= 0
      ? zarr.get(arr, sliceSpec.map((s, i) => (i === timeAt ? YEAR_IDX_B : s)), { signal })
      : Promise.resolve(null),
  ]);
  const { data } = chunk;
  if (pair && !chunk2) throw new Error("pair tile requested but the array has no pinned time dimension");

  // The `time` dim is pinned by `selection` to a single index and collapses
  // out, leaving [band, y, x].
  if (
    chunk.shape.length !== 3 ||
    chunk.shape[0] !== NUM_BANDS ||
    chunk.shape[1] !== height ||
    chunk.shape[2] !== width
  ) {
    throw new Error(
      `Expected a chunk of shape [${NUM_BANDS}, ${height}, ${width}], ` +
        `got [${chunk.shape.join(", ")}]`,
    );
  }

  const sampler = {
    minFilter: "nearest",
    magFilter: "nearest",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  } as const;
  const bandTexture = device.createTexture({
    dimension: "2d-array",
    format: "r8sint",
    width,
    height,
    depth: NUM_BANDS,
    mipLevels: 1,
    data,
    sampler,
  });
  const valueTexture = device.createTexture({
    format: "r32float",
    width,
    height,
    mipLevels: 1,
    sampler,
  });

  return {
    key: tileKey(z, x, y),
    embeddings: data,
    embeddings2: chunk2 ? (chunk2.data as Int8Array) : null,
    yearIdx: timeAt >= 0 ? (sliceSpec[timeAt] as number) : -1,
    bandTexture,
    valueTexture,
    result: null,
    width,
    height,
    byteLength: data.byteLength,
  };
}

/** The key of a tile in the source's tile grid. */
export function tileKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

/** Free a tile's textures. */
export function destroyTile(tile: AefTileData): void {
  tile.bandTexture.destroy();
  tile.valueTexture.destroy();
}
