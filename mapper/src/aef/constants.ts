import { DATE_A, DATE_B } from "../campaign.js";

/**
 * URL for the AlphaEarth Foundations GeoZarr Mosaic.
 *
 * See https://source.coop/tge-labs/aef-mosaic.
 */
// We use the S3 URL directly to work around current source.coop bug of not sending Content-Length header
// export const ZARR_URL = "https://data.source.coop/tge-labs/aef-mosaic";
export const ZARR_URL =
  "https://s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop/tge-labs/aef-mosaic";

/** Path to the embeddings array within the root group. */
export const VARIABLE = "embeddings";

/** Number of embedding dimensions. */
export const NUM_BANDS = 64;

/** Number of annual snapshots (2017 through 2025 inclusive). */
export const NUM_YEARS = 9;

/** Calendar year corresponding to time index 0. */
export const YEAR_ORIGIN = 2017;

const LAST_YEAR = YEAR_ORIGIN + NUM_YEARS - 1;
const clampYear = (y: number) => Math.min(LAST_YEAR, Math.max(YEAR_ORIGIN, y));
/** The embedding years for the campaign's dates: a date before 2017 or after the last year gets the nearest there is, and
 *  the panel says which year that was. */
export const YEAR_A = clampYear(DATE_A.year);
export const YEAR_B = clampYear(DATE_B.year);
export const YEAR_IDX_A = YEAR_A - YEAR_ORIGIN;
export const YEAR_IDX_B = YEAR_B - YEAR_ORIGIN;
/** The change views need two different embedding years. */
export const CAN_COMPARE = YEAR_A !== YEAR_B;

/** Dimensions of the "first year + difference" feature: dequantised eA ++ (eB - eA). */
export const DIFF_BANDS = 2 * NUM_BANDS;

/** int8 sentinel written by the producer for missing pixels. */
export const NODATA_INT8 = -128;

/** Dequantization divisor: `(v / 127.5)² · sign(v)`. */
export const DEQUANT_DIVISOR = 127.5;

/**
 * Minimum viewport zoom at which the layer fetches and renders tiles.
 *
 * The AEF source is a single-level zarr at ~10 m/px with no overviews, so
 * lowering this value increases the number of native-resolution tiles fetched
 * per viewport (roughly 4× per step). Every loaded tile keeps 4 MB of
 * embeddings on the CPU and as much again on the GPU, and each model pass
 * runs on all of them, so this is higher than in `aef-mosaic`: a large window
 * shows a few hundred tiles at this zoom.
 */
export const MIN_ZOOM = 12.5;
