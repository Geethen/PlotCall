// Ambient declarations for the globals the app's classic scripts share.
//
// This file is NOT TypeScript creeping in: nothing compiles it, nothing ships
// it, and deleting it changes what the browser does by exactly nothing. It is
// what makes `// @ts-check` usable in an editor -- without it every reference
// to `maplibregl`, `ee` or a name defined in a sibling file is reported as
// undefined, which is noise rather than a finding.
//
// tools/check_names.mjs reads it too.

/** MapLibre GL, loaded from vendor/ with an unpkg fallback (js/boot.js). */
declare const maplibregl: any;

/** vendor/. */
declare const jsyaml: any;
declare const MaplibreCOGProtocol: any;

/** The Earth Engine client, loaded on demand for the auxiliary overlays. */
declare const ee: any;

/** js/boot.js: files of the app that did not load. */
declare var MISSING_FILES: string[];

/** Set by config.js, which js/boot.js loads before the app. */
declare const LABEL_APP_CONFIG: any;

/** js/settings.js and js/campaign_file.js. */
declare const PlotCallConfig: any;
declare const CampaignFile: any;
/** js/scheme.js. */
declare function makeScheme(dates: any): any;

// --- defined in js/cell.js, used by the app -------------------------------
declare const LABEL_CELL_M: number;
declare function utmEpsg(lon: number, lat: number): number;
declare function s2Cell(lon: number, lat: number, epsg?: number | string): {
  epsg: number; x0: number; y0: number; ring: number[][];
};

// --- defined in js/chips.js, used by the app ------------------------------
declare const CHIP_RGB: Record<string, any>;
declare const CHIP_INDEX: Record<string, any>;
declare const INDEX_RAMP: string[];
declare function chipIsIndex(combo: string): boolean;
declare function chipSpec(combo: string): any;
declare function comboBounds(p: any, combo: string): any;
declare function indexComboForSeries(series: string): string | null;
declare function rampColor(stops: string[], t: number): string;

// Nothing is declared here for the other direction -- `chipStretch` and
// `evSeries`, which js/chips.js calls and js/filmstrip.js and js/evidence.js define. It does not need
// to be: they have no `module.exports`, so TypeScript reads them as global
// scripts and their top-level names are already in scope everywhere. Declaring
// `evSeries` a second time here is in fact an error (TS2451), which is how
// this comment came to exist.
