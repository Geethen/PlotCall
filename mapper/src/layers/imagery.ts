// @ts-nocheck -- a port of untyped app code: it is kept as close to app/js/app.js as it can be, so that
// a fix there is a diff here. Each block below says which lines it is.
//
// STEP 2, LAYER CONTROLS. The deployed app's three imagery sources and the rule that makes them one:
//   * basemaps (Esri, EOX Sentinel-2 cloudless 2017-2025, OSM),
//   * Esri Wayback (release list, local-imagery filter, capture-date probe, swipe snapped to the campaign's dates),
//   * Earth Engine layers through the campaign's token broker (EE_PRESETS ... tile errors),
//   * `useMapSource`: mutually exclusive, re-entrancy guarded, Wayback switched through `wb.setOn`.
// What differs from the app is listed where it differs, as `NEW (labeller)` or `CHANGED`:
//   - the page is the labeller's React map, so `map` is handed in by `mountImagery`;
//   - the rasters are added to the labeller's maplibre style under a `deck-floor` anchor, so every
//     deck.gl layer (embeddings, patch map, cells, polygons) draws ABOVE them;
//   - there is no batch: the "point" is the selected cell, or the map centre when none is selected;
//   - the batch-only pieces are not ported: the capture-date prefetch/bake, the chip strip, the pixel
//     inspector (it needs `s2Chip`), the 5 km footprint and 100 m scale-box overlays.
import * as maplibregl from "maplibre-gl";
import { CFG as CAMPAIGN_CFG, DATE_A, DATE_B, DATES, EVIDENCE, TWO } from "../campaign.js";
import { CARD_HTML } from "./card.js";
import { bigMapProtocol, bigMapValue, optsQuery } from "./big-map.js";

//: What the host (App.tsx) gives this module, and what it gets back.
export type ImageryHost = {
  toast: (msg: string) => void;
  /** The `imagery_gap` flag (the capture-date warning's "flag it" button). */
  flagImageryGap: () => void;
  /** True while a polygon is being drawn: a map click is then a vertex, not an inspection. */
  drawing: () => boolean;
  /** The Wayback swipe made its second map: mount the same deck layers on it. */
  compareReady?: (m: maplibregl.Map) => void;
  /** The B side of the swipe went away or came back. */
  compareVisible?: (on: boolean) => void;
  /** The card's embedding-overlay checkbox. */
  embeddingVisible: (on: boolean) => void;
};

let map;                       // the labeller's maplibre map (react-map-gl's underlying instance)
let host;                      // see ImageryHost
const CFG = Object.assign({ eeAuthMode: 'auto', eeClientId: '', eeProject: '', eeTokenUrl: '',
                            sheetUrl: '', submitToken: '', pointZoom: 15 }, CAMPAIGN_CFG);
function $(id) { return document.getElementById(id); }
const idle = window.requestIdleCallback
  ? fn => window.requestIdleCallback(fn, { timeout: 2000 })
  : fn => setTimeout(fn, 200);
//: Where the Earth Engine raster is added from: the point the layers are minted for. NEW (labeller): the
//: app mints per batch point; here it is the selected cell, re-minted when it leaves the minted box.
let eePoint = null;
let sideGapsPublic = null;   // set by initWayback: describeScreen() reads the two sides' dates through it

// ───── PORT: helpers esc / SPIN (app/js/app.js 405-408) ─────
function esc(s) {
  return String(s).replace(/[&<>"]/g, c =>
    ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
}

// ───── PORT: SPIN (app/js/app.js 451-451) ─────
const SPIN = '<span class="spin" aria-hidden="true"></span>';

// ───── PORT: EOX years, BASES, labels tiles (app/js/app.js 2552-2608) ─────
// All four basemaps live in one style and are toggled by visibility rather than
// by setStyle(). setStyle() drops every layer added afterwards — the Wayback
// raster, the footprint, the EE overlays — and re-adding them on styledata is a
// reliable source of flicker and of lost state.
//: EOX Sentinel-2 cloudless, one annual cloud-free mosaic per year at 10 m.
//: `s2cloudless-YYYY_3857`. 2017-2025 exist; **2016 does not** (404), so the
//: series starts at 2017 -- which is also where the evidence timeline starts.
const EOX_YEARS = [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];

//: 2017 IS THE THIN ONE and is labelled so in the picker. Measured 2026-08-31
//: over the first twelve points of b001: EOX serve a 116-byte blank tile for
//: 2017 at ten of them, against 4-28 KB for 2018 and 2024 at the same tile. It
//: was their first year and the mosaic is partial.
//:
//: It is OFFERED anyway, because where it does exist it is the only 10 m look
//: before the label window opens. But it is named, because a blank basemap that
//: does not say it is blank is the same fault as a layer with no data reading as
//: "no disturbance" (T2.4/T4.3) -- and here it would read as the app being
//: broken. Note also that s2cloudless is LAND-ONLY, so a water point is blank in
//: every year and that is correct rather than missing.
const EOX_PARTIAL_YEAR = 2017;
const EOX = y => ({
  tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-' + y
          + '_3857/default/g/{z}/{y}/{x}.jpg'],
  // 10 m is z14; EOX answers above it but only by upsampling, so cap here and
  // let MapLibre stretch locally rather than paying for tiles carrying no more
  // information than the ones underneath them.
  maxzoom: 14,
  attribution: 'Sentinel-2 cloudless ' + y + ' by <a href="https://s2maps.eu" '
    + 'target="_blank" rel="noopener">EOX</a> (modified Copernicus Sentinel '
    + 'data ' + y + ')'
});

// Carto Positron was here and is gone: it did not draw for the interpreters.
// Note for whoever reconsiders it -- the tile URL answers 200 from outside the
// browser, so the fault is not the path and re-adding it unchanged will not fix
// it. There is no shortage of grey basemaps and this app is not read on one.
const BASES = {
  esri: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
          maxzoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics' },
  osm:  { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          maxzoom: 19, attribution: '&copy; OpenStreetMap contributors' },
};

// EVERY YEAR, not just the two endpoints. Each is Sentinel-2 at 10 m -- the
// model's own sensor and the model's own pixel -- so the basemap can be made to
// show the same ground the labels are about, at the resolution they are for. A
// call made against Wayback is a call about what a 0.5 m aerial survey saw on
// one day; this is what the thing being trained will see.
//
// The whole series rather than 2018/2024 alone because dating a change is a
// separate question from calling its endpoints: stepping the basemap year by
// year is how "when did this happen" gets answered at full map scale, and the
// 88 px filmstrip cannot do that.
for (const y of EOX_YEARS) BASES['s2c' + y] = EOX(y);
//: `basemap: true` layers from plotcall.yaml: a national orthophoto, say.
const USER_BASEMAPS = (CFG.layers || []).filter(l => l.basemap);
for (const l of USER_BASEMAPS)
  BASES[l.key] = { tiles: [window.tileUrl(l)], maxzoom: l.maxZoom || 19, attribution: esc(l.attribution || l.name) };
const LABEL_TILES = ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'];

// ───── PORT: insertion anchors (app/js/app.js 2637-2638) ─────
const ANCHOR_IMAGERY = 'imagery-slot';
const ANCHOR_OVERLAY = 'labels';

// ───── PORT: one imagery source at a time (state + useMapSource) (app/js/app.js 3055-3076) ─────
// against rather than a 0.5 m aerial survey at a scale it does not answer at.
//: 'base' | 'wayback' | 'ee' -- which control last claimed the map.
let mapSource = 'base';
//: Each of the three switches turns the other two off, and doing that fires
//: their own change handlers, which would claim the map straight back. One
//: claim at a time.
let mapSourceBusy = false;

/** Claim the map for one of the three controls, turning the other two off.
 *
 *  Every caller is a control the interpreter just operated, so this never
 *  guesses: the thing most recently switched on is the thing they want to see.
 */
function useMapSource(which) {
  if (mapSourceBusy) return;
  mapSourceBusy = true;
  try {
    if (which !== 'wayback' && wb.setOn) wb.setOn(false);
    if (which !== 'ee' && eeActive.key) eeDropLayers();
    mapSource = which;
    yearLabel = null;
  } finally { mapSourceBusy = false; }
  updateYearNote();
}

// ───── PORT: Wayback constants and state (app/js/app.js 3140-3171) ─────
//
// THE ONE THING TO GET RIGHT: list dates are RELEASE dates, not acquisition
// dates. A release mostly re-serves older tiles, so "the 2018 release" at your
// point may be showing 2015 imagery. The per-point metadata query below returns
// the true local capture date, and that date is written into every label record
// — without it, a disagreement between two interpreters cannot be told apart
// from two different capture dates.
// ════════════════════════════════════════════════════════════════════════════
const WAYBACK_CONFIG_URL =
  'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json';
const WB_SOURCE = 'wayback-src';
const WB_LAYER  = 'wayback-layer';
// NEW (labeller): the archive is DOUBLE-BUFFERED. One source retiled in place (`setTiles`) dropped every tile on
// screen at each V / B press and refilled it, so flipping years flashed the basemap through, and B did it twice
// (the release-date pick, then the capture-date pick in the same millisecond). Now there are two slots: the next
// release loads into the back one at opacity 0 and the two swap only once its tiles are in, so the old picture
// stays up until the new one can replace it, and flipping back to the year just left is an instant swap.
const WB_SLOTS = [{ src: WB_SOURCE, layer: WB_LAYER, url: null }, { src: WB_SOURCE + '-2', layer: WB_LAYER + '-2', url: null }];
let wbFront = 0, wbSwapGen = 0;
/** Both slots' layers, for whatever must apply to the archive as a whole (on/off, opacity). */
function wbEachLayer(fn) { for (const sl of WB_SLOTS) if (map.getLayer(sl.layer)) fn(sl.layer); }
/** Run `fn` once `src` has its tiles for this view (or after `capMs`, so a slow server cannot freeze the switch). */
function wbWhenLoaded(src, fn, capMs = 6000) {
  const t0 = performance.now();
  let frames = 0;
  const tick = () => {
    frames++;   // give setTiles a couple of frames to queue its requests before "loaded" can mean anything
    let ok = false;
    // a source removed meanwhile (a later swap took it down) is done: MapLibre's isSourceLoaded does not throw for
    // a missing source, it fires an error event that lands in the console
    try { ok = !map.getSource(src) || (frames > 2 && map.isSourceLoaded(src)); } catch (e) { ok = true; }
    if (ok || performance.now() - t0 > capMs) fn(); else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

//: The two dates the label is about. Mid-year, because a release or a capture
//: is a point in time and "2018" as a target should not favour January.
const WB_TARGET_A = DATE_A.date;
const WB_TARGET_B = DATE_B.date;

//: Past this the difference between the two pictures could be the gap rather
//: than the change, which is exactly what the `imagery date gap` flag records.
const WB_GAP_WARN_YR = 1.5;

const wb = {
  releases: [], view: [], idx: 0, loaded: false, on: false,
  localOnly: false,
  touch: 0,          // NEW (labeller): bumped by every manual release pick, so a pass that was waiting can tell
  year: null,        // NEW (labeller): 'a' / 'b' (which date) while a V / B single view is on
  pt: null,          // the point being labelled — what the record describes
  clickPt: null,     // wherever the interpreter last clicked, for inspection
  metaA: null, metaB: null, onPointChange: null,
  // NEW (labeller): which release and point each capture-date answer is FOR. A V / B press changes the
  // release at once and the lookup lands seconds later; until then metaA is the PREVIOUS release's date,
  // and the pill and a label saved in that window named it as this year's capture (read through wbMeta).
  metaAFor: null, metaBFor: null
};
/** The capture-date answer for one side, or null while the one held belongs to another release / point. */
function wbMeta(side) {
  const m = side === 'a' ? wb.metaA : wb.metaB, f = side === 'a' ? wb.metaAFor : wb.metaBFor;
  const idx = side === 'a' ? wb.idx : wbCmp.idxB;
  return f && f.idx === idx && f.pt === wb.pt ? m : null;
}
const wbCmp = { map: null, on: false, idxB: 0, f: 0.5, els: null, onResize: null,
                everSet: false };


// ───── PORT: Wayback helpers: dates, metadata, local releases, snapping (app/js/app.js 3172-3708) ─────
/** A metadata answer's date as something `Date` can parse, or null.
 *
 *  ACCEPTS PARTIAL DATES, which is the point of it. `wbRowDate` returns
 *  `2016-09` and `2016` as well as full days, because the service carries all three and rejecting the first
 *  two threw away a real answer. Everything downstream — the gap warning, the
 *  release snap, the record — takes the widest form it can use, and `Date`
 *  parses all three as UTC. */
function wbIso(m) {
  const d = m && m.date;
  return (d && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(d)) ? d : null;
}

/** What a metadata answer says, in words, for the read-out and the record.
 *
 *  Three outcomes and they must not be confused with each other: a dated
 *  survey, the 15 m global base with no dated survey at all (a real answer
 *  about this point), and no answer. The middle one used to read "unknown
 *  date", which is the same words the app would use for a broken lookup. */
function wbDateWords(m) {
  if (!m) return 'no imagery metadata here';
  if (m.failed) return 'capture-date lookup failed \u2014 Esri did not answer';
  if (m.date) return m.date;
  if (m.base) return 'no dated survey — Esri\u2019s global base imagery'
                   + (m.res ? ' (' + m.res + ' m)' : '');
  return 'date not recorded';
}

function wbCaptureNote(side) {
  const m = wbMeta(side);
  const r = side === 'a' ? wb.releases[wb.idx] : wb.releases[wbCmp.idxB];
  if (!wb.on || !r) return '';
  const rel = 'release ' + r.date;
  if (!m) return rel;
  // The record has to carry WHICH of the three it was, because an interpreter
  // comparing two calls needs to know whether the dates were unknown or
  // known-absent. `base` is the second.
  if (m.date) return m.date + ' (' + rel + ')';
  if (m.base) return 'no dated survey; global base imagery (' + rel + ')';
  return rel;
}

/** Signed years from `iso` to `target`. Negative = earlier than the target. */
function wbGapYears(iso, target) {
  const a = new Date(iso), b = new Date(target);
  if (isNaN(a) || isNaN(b)) return null;
  return (a - b) / (365.2425 * 86400000);
}

function wbFmtGap(gap, targetYear) {
  if (gap == null) return '';
  const sign = gap < 0 ? '−' : '+';
  return ' (' + sign + Math.abs(gap).toFixed(1) + ' yr from ' + targetYear + ')';
}

// True acquisition date at a point, from the release's metadata MapServer.
// Mirrors wayback-core getMetadata: a point-intersects /query on the sublayer
// matched to the tile zoom (layerId = 23 - zoom, clamped to [0, 13]).
// Do NOT use /identify: it picks the sublayer from a degree extent whose scale
// is off by cos(latitude) (~2x at 60N), returns the topmost feature by
// DrawOrder with a pixel tolerance, and returns nothing at z>=17.
//
// TWO THINGS THAT MADE THIS SLOW, BOTH FIXED HERE
// 1. The cache key carried the rounded map zoom, so nudging the wheel one notch
//    invalidated every lookup already made at this point — and the interpreter
//    nudges the wheel constantly. The sublayer is now derived from the
//    *configured* working zoom, which does not move, so the key is (release,
//    point) and a zoom adjustment costs nothing.
// 2. The coarse-band fallback was a sequential walk of up to 13 round trips.
//    Old releases do not populate every resolution band, so a miss at the
//    matched band is normal rather than exceptional — it was the common path.
//    The probes now go out together and the finest answer wins.
// 3. IT FANNED OUT ~40 REQUESTS PER POINT AND CACHED NONE OF THEM UNTIL THEY
//    LANDED. `wbSnapRefine` asks for two targets x four candidate releases, and
//    each of those probes five resolution bands at once: 40 in flight, for one
//    arrow press. The cache was written only on resolution, so the overlapping
//    asks -- `queueWbMeta`, the prefetch and the refine all want the current
//    release -- each missed and re-issued. And nothing was cancelled when the
//    interpreter moved on: `wbSnapRefine` discarded the RESULT via `gen` while
//    the requests carried on competing with the new point's tiles and sprites.
//    So: cache the PROMISE, cap the concurrency, and abort on point change.
const wbMetaCache = {};        // key -> resolved value (null is a real answer)
const wbMetaInflight = {};     // key -> {p, ctx}, so overlapping asks share one

//: Everything in flight FOR THE POINT ON SCREEN belongs to it. Moving off it
//: makes that waste, and it is waste that competes with the new point's
//: imagery. The look-ahead for the points still to come (`wbPrefetchPoint`)
//: carries its own signal and survives a point change -- the next point is the
//: one it is working for.
let wbMetaCtl = new AbortController();
//: The look-ahead's lifetime. Replaced when a different batch is adopted.
let wbPrefetchCtl = new AbortController();
function wbMetaCancelPending() {
  wbMetaCtl.abort();
  wbMetaCtl = new AbortController();
  for (const k of Object.keys(wbMetaInflight))
    if (wbMetaInflight[k].ctx.fg) delete wbMetaInflight[k];
}

//: A browser will happily open 40 of these and then serve the map's tiles
//: behind them. Six keeps the archive responsive without starving the strip.
//: The look-ahead may hold at most three of them, so the point on screen always
//: has three to itself however far ahead the prefetch has got.
const WB_META_CONCURRENCY = 6;
const WB_META_LOW_MAX = 3;
let wbMetaActive = 0, wbMetaActiveLow = 0;
const wbMetaQueue = [];          // {ctx, ok}; ctx.high is read at DISPATCH time
function wbMetaCanRun(ctx) {
  return wbMetaActive < WB_META_CONCURRENCY
    && (ctx.high || wbMetaActiveLow < WB_META_LOW_MAX);
}
function wbMetaPump() {
  for (;;) {
    // High first, in arrival order; then low. A look-ahead lookup the
    // interpreter has caught up with is promoted (`ctx.high = true`) and jumps
    // the queue on the next pump.
    let i = wbMetaQueue.findIndex(j => j.ctx.high && wbMetaCanRun(j.ctx));
    if (i < 0) i = wbMetaQueue.findIndex(j => wbMetaCanRun(j.ctx));
    if (i < 0) return;
    const job = wbMetaQueue.splice(i, 1)[0];
    const low = !job.ctx.high;
    wbMetaActive++; if (low) wbMetaActiveLow++;
    let freed = false;
    job.ok(() => {                // the release, exactly once
      if (freed) return; freed = true;
      wbMetaActive--; if (low) wbMetaActiveLow--;
      wbMetaPump();
    });
  }
}
/** Resolves to a release function once a slot is free for `ctx`. */
function wbMetaSlot(ctx) {
  return new Promise(ok => { wbMetaQueue.push({ ctx: ctx, ok: ok }); wbMetaPump(); });
}

/** The zoom the sublayer is derived from. Deliberately the configured working
 *  zoom rather than the live one — see note 1 above. */
function wbMetaZoom() { return Math.round(CFG.pointZoom || 15); }

/** `AbortSignal.any` where it exists, and the one case it is needed otherwise.
 *  Safari shipped it late enough that the fallback still matters, and without it
 *  the composed signal silently became "no signal at all". */
function AnySignal(a, b) {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([a, b]);
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  if (a.aborted || b.aborted) ctl.abort();
  else { a.addEventListener('abort', stop); b.addEventListener('abort', stop); }
  return ctl.signal;
}

function wbTimeoutSignal(ms, outer) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const signal = outer ? AnySignal(outer, ctl.signal) : ctl.signal;
  return { signal, done: () => clearTimeout(timer) };
}

//: Per REQUEST, and started only once the request holds a slot. Measured
//: 2026-11-17 at 79.775E 15.975N: the 2018 releases answer their fine bands in
//: 9-24 s cold (three probes past 60 s), the 2024 ones in ~1 s. The old 12 s
//: budget covered the WHOLE lookup -- queue wait, both waves -- so on a point
//: change, with ~40 probes sharing six slots, the 2018 side ran out of time
//: while still queued and reported "no imagery metadata here" for a point
//: whose band 8 carries a 2011-05-05 Maxar date.
const WB_META_QUERY_MS = 45000;

function wbAbortError() { return new DOMException('Aborted', 'AbortError'); }

async function _wbQueryLayer(rel, pt, layerId, signal, ctx) {
  const release = await wbMetaSlot(ctx || { high: true });
  try {
    // Aborted while queued: do not spend a slot on a request nobody wants.
    if (signal && signal.aborted) throw wbAbortError();
    const t = wbTimeoutSignal(WB_META_QUERY_MS, signal);
    try { return await _wbQueryLayerNow(rel, pt, layerId, t.signal); }
    finally { t.done(); }
  } finally { release(); }
}

/** Web Mercator, the services' own reference system (wkid 102100). */
function wbMercator(pt) {
  const R = 6378137;
  return { x: R * pt.lng * Math.PI / 180,
           y: R * Math.log(Math.tan(Math.PI / 4 + pt.lat * Math.PI / 360)) };
}

/** One sublayer, one point.
 *
 *  Phrased the way the services are stored: the geometry as a bare `x,y` in
 *  Web Mercator with `inSR=102100`, so the server is not projecting a WGS84
 *  JSON point per request, and no `where=1=1`. Measured 2026-11-18 on the
 *  2018-07-25 release at 79.775E 15.975N, one query each and the service is
 *  noisy: 46-61 s (one a 500) as WGS84 JSON with the where, 26-38 s like this.
 *  The answer is identical; the old releases are slow on Esri's side either
 *  way, which is why the look-ahead and the build-time bake exist. */
async function _wbQueryLayerNow(rel, pt, layerId, signal) {
  const m = wbMercator(pt);
  const qs = new URLSearchParams({
    f: 'json',
    outFields: 'SRC_DATE,SRC_DATE2,NICE_DESC,SRC_DESC,SRC_RES,SAMP_RES',
    geometry: m.x.toFixed(2) + ',' + m.y.toFixed(2), inSR: '102100',
    returnGeometry: 'false', geometryType: 'esriGeometryPoint',
    spatialRel: 'esriSpatialRelIntersects'
  });
  const r = await fetch(rel.metaUrl + '/' + layerId + '/query?' + qs, { signal });
  if (!r.ok) throw new Error('Esri metadata HTTP ' + r.status);
  const j = await r.json();
  // ArcGIS reports its own failures as HTTP 200 with an `error` body. Read as
  // "no feature" that was a FAILURE recorded as an answer.
  if (j && j.error) throw new Error('Esri metadata: '
    + (j.error.message || 'error ' + j.error.code));
  return j && j.features && j.features[0] && j.features[0].attributes;
}

/** The cache key: release and point to ~11 m. The bake seeds the same key. */
function wbMetaKey(rel, pt) {
  return rel.num + '|' + pt.lng.toFixed(4) + ',' + pt.lat.toFixed(4);
}

/** The capture date of `rel` at `pt`, shared between every caller who asks.
 *
 *  `opts.low` marks the look-ahead: it queues behind the point on screen and
 *  survives a point change. Anyone else asking for the same key promotes it. */
function wbFetchMeta(rel, pt, outerSignal, opts) {
  if (!rel || !rel.metaUrl) return Promise.resolve(null);
  const key = wbMetaKey(rel, pt);
  if (key in wbMetaCache) return Promise.resolve(wbMetaCache[key]);
  const low = !!(opts && opts.low);
  // Share the request that is already running for this key. The refine, the
  // read-out and the prefetch all want the current release at the same moment,
  // and before this each of them opened its own five probes.
  //
  // The SHARED request carries only its lifetime signal (the point-change
  // abort, or the look-ahead's own), never a caller's. It used to carry
  // whichever caller opened it, so the read-out superseding itself (every
  // `queueWbMeta`) killed the lookup the refine was waiting on too, and both
  // got the cancelled answer. A caller's signal now stops that caller waiting
  // and nothing else.
  let entry = wbMetaInflight[key];
  if (entry && !low && !entry.ctx.high) {
    // The interpreter has caught up with the look-ahead: its queued probes are
    // now the point on screen's.
    entry.ctx.high = true;
    wbMetaPump();
  }
  if (!entry) {
    const ctx = low ? { high: false, fg: false, signal: wbPrefetchCtl.signal }
                    : { high: true, fg: true, signal: wbMetaCtl.signal };
    entry = { p: _wbFetchMeta(rel, pt, key, ctx), ctx: ctx };
    wbMetaInflight[key] = entry;
    // Clear the slot only if it is still OURS. Going A -> B -> A cancels this
    // request at B and starts a fresh one back at A, and the cancelled
    // promise's handler runs after that -- an unconditional delete would evict
    // the live entry and the next caller would open a third request instead of
    // sharing it.
    const mine = entry;
    const release = () => {
      if (wbMetaInflight[key] === mine) delete wbMetaInflight[key];
    };
    mine.p.then(release, release);
  }
  const promise = entry.p;
  if (!outerSignal) return promise;
  if (outerSignal.aborted) return Promise.reject(wbAbortError());
  return new Promise((ok, fail) => {
    const stop = () => fail(wbAbortError());
    outerSignal.addEventListener('abort', stop, { once: true });
    promise.then(v => { outerSignal.removeEventListener('abort', stop); ok(v); },
                 e => { outerSignal.removeEventListener('abort', stop); fail(e); });
  });
}

/** The capture date out of one metadata row as `{date, precision}`, or null.
 *
 *  MEASURED against the live service, and both fields need handling. `SRC_DATE`
 *  is `YYYYMMDD` on the rows that carry one — but it is also `YYYYMM` and bare
 *  `YYYY` on older sources, and the 8-digit-only test rejected those and fell
 *  through to `SRC_DATE2`, which on the same rows is null. A month or a year is
 *  a perfectly good provenance note for a 2018-vs-2024 call and was being
 *  thrown away in favour of "unknown date".
 *
 *  Returns the precision too, because "2016" and "2016-09-08" are different
 *  claims and the record should not round the first one up to the second. */
function wbRowDate(at) {
  const raw = String(at.SRC_DATE == null ? '' : at.SRC_DATE).trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31)
    return { date: m[1] + '-' + m[2] + '-' + m[3], precision: 'day' };
  m = /^(\d{4})(\d{2})$/.exec(raw);
  if (m && +m[2] >= 1 && +m[2] <= 12)
    return { date: m[1] + '-' + m[2], precision: 'month' };
  if (/^\d{4}$/.test(raw) && +raw >= 1970 && +raw <= 2100)
    return { date: raw, precision: 'year' };
  if (at.SRC_DATE2 != null && at.SRC_DATE2 !== '') {
    const d2 = new Date(Number(at.SRC_DATE2));   // the query returns epoch ms
    if (!isNaN(d2)) return { date: d2.toISOString().slice(0, 10), precision: 'day' };
  }
  return null;
}

function wbRowInfo(at) {
  return { provider: [at.NICE_DESC, at.SRC_DESC]
             .filter(x => x && x !== 'None').join(' '),
           res: +at.SRC_RES || +at.SAMP_RES || null };
}

/** True acquisition date at a point.
 *
 *  WHY THIS PROBES IN TWO WAVES AND WHY IT WILL NOT TAKE THE FIRST ANSWER
 *
 *  It used to probe `[L0, L0+1, L0+2, L0+3, 13]` and take `hits.find(Boolean)`
 *  — the first band that returned a FEATURE. Two faults, and together they are
 *  why some releases showed no capture date at all:
 *
 *   1. Band 13 (and 12) is Esri's 15 m TerraColor global base, and it answers
 *      at EVERY point on Earth with `SRC_DATE` and `SRC_DATE2` both null. So
 *      whenever the four bands around the working zoom happened to have no
 *      footprint here, `find(Boolean)` picked the base-map row and the date
 *      became the literal string "unknown date" — while the imagery on screen
 *      was a dated Maxar scene sitting in a band that was never asked.
 *   2. It only ever looked at L0 and COARSER. Measured at Oslo against the
 *      2018-07-25 release: bands 4-9 carry DigitalGlobe footprints, bands
 *      10 and 11 carry nothing. A point whose only footprints are finer than
 *      L0 therefore had no chance of being found, because nothing finer than
 *      L0 was ever requested. Band 12 was skipped outright as well —
 *      `L0..L0+3` then a jump to 13.
 *
 *  So: probe the matched band and its coarser neighbours first (the common
 *  case, and the same five requests as before), and only when that yields no
 *  DATED row spend a second wave on the finer bands and the rest of the
 *  coarse ones. A dateless row is still kept, because "the only thing here is
 *  the 15 m global base" is a real answer about a point and reads completely
 *  differently from a failed lookup — the read-out says which.
 */
async function _wbFetchMeta(rel, pt, key, ctx) {
  const L0 = Math.min(Math.max(23 - wbMetaZoom(), 0), 13);
  // Wave one: the matched band, the three next-coarser, and the base layer that
  // bounds the walk. Concurrent, one round trip.
  const wave1 = [];
  for (let L = L0; L <= Math.min(L0 + 3, 13); L++) wave1.push(L);
  if (wave1.indexOf(13) < 0) wave1.push(13);
  // Wave two: everything else. Finer first — a footprint finer than the working
  // zoom is imagery that IS at this point, just mapped at a higher resolution
  // than the tile being drawn, whereas the remaining coarse bands are mostly
  // the base map again.
  const wave2 = [];
  for (let L = L0 - 1; L >= 0; L--) wave2.push(L);
  for (let L = L0 + 4; L <= 13; L++) if (wave1.indexOf(L) < 0) wave2.push(L);

  // `ctx.signal` is this lookup's lifetime: the point-change abort for the
  // point on screen, the look-ahead's own otherwise. Each request carries its
  // own timeout (`_wbQueryLayer`), so time spent queued behind other lookups
  // no longer counts against it.
  ctx = ctx || { high: true, fg: true, signal: wbMetaCtl.signal };
  const signal = ctx.signal;
  //: Preference between two bands: nearer the matched band first, the finer on
  //: a tie. Negative means `a` wins. Two bands equally far from the working zoom
  //: describe the same ground, and the higher-resolution footprint is the one
  //: whose date the interpreter can check by zooming in.
  const pref = (a, b) => (Math.abs(a - L0) - Math.abs(b - L0)) || (a - b);
  const rows = new Map();          // layerId -> attributes
  const failedBands = new Set();   // bands that did NOT answer
  let lastErr = null;
  const dated = () => [...rows.entries()].filter(([, a]) => wbRowDate(a))
    .sort((x, y) => pref(x[0], y[0]));

  /** Ask `bands` together and return as soon as the answer is SETTLED: a dated
   *  band has answered and every band that would beat it has answered too.
   *  On a well-covered point that is the matched band alone, so the date is
   *  on screen after one response instead of after the slowest of five --
   *  and the rest are cancelled, which hands their slots to the other side.
   *  The official Wayback app asks the matched band only; this keeps the
   *  fallbacks for the points where that band is empty. */
  const probe = bands => new Promise(done => {
    const local = new AbortController();
    const sig = AnySignal(signal, local.signal);
    const answered = new Set();
    let left = bands.length, settled = false;
    const settledNow = () => {
      const d = dated();
      if (!d.length) return false;
      const best = d[0][0];
      return bands.every(L => pref(L, best) >= 0 || answered.has(L));
    };
    for (const L of bands) {
      _wbQueryLayer(rel, pt, L, sig, ctx).then(
        a => { if (settled) return; answered.add(L); if (a) rows.set(L, a); },
        e => { if (settled) return; failedBands.add(L); lastErr = e; })
      .then(() => {
        left--;
        if (settled) return;
        if (settledNow()) { settled = true; local.abort(); done(); }
        else if (!left) done();
      });
    }
  });

  await probe(wave1);
  if (!dated().length && wave2.length && !signal.aborted) await probe(wave2);
  if (signal.aborted) throw wbAbortError();

  let out = null, complete = true;
  const hits = dated();
  if (hits.length) {
    const [band, at] = hits[0];
    const d = wbRowDate(at);
    out = Object.assign({ date: d.date, precision: d.precision, band: band },
                        wbRowInfo(at));
    // Complete unless a band that would have BEATEN this one failed.
    for (const L of failedBands) if (pref(L, band) < 0) complete = false;
  } else if (failedBands.size) {
    // No date, and at least one band did not answer -- so the date may be in
    // the band that failed. That is NOT "no dated survey", and it is not "no
    // metadata" either: it is a lookup that broke, and it says so. Thrown, not
    // cached, so the next ask tries again.
    throw lastErr || new Error('Esri metadata did not answer');
  } else if (rows.size) {
    // Undated rows only. That is the 15 m global base and nothing else, which
    // means there is no dated high-resolution survey of this point in this
    // release — an answer, not a failure, and `base` is what says so.
    const at = rows.get([...rows.keys()].sort((a, b) => a - b)[0]);
    out = Object.assign({ date: null, precision: null, base: true },
                        wbRowInfo(at));
  }
  // Cache only a COMPLETE answer. A failure cached as `null` used to stick for
  // the session: timeouts, aborts and error bodies all came back as "no
  // imagery metadata here", and revisiting the point never asked again. A
  // dated hit beside a failed band that might have beaten it is shown but not
  // kept.
  if (complete) wbMetaCache[key] = out;
  return out;
}

// Which releases have genuinely different imagery here? Walk the tilemap
// service the way the official app's "only versions with local changes" does:
// each release's tilemap names the release its tile actually comes from, so
// following that chain yields the distinct-imagery releases in a few requests.
//
// Pinned to a fixed zoom and capped at WB_LOCAL_HOPS. It used to walk up to 80
// sequential hops at an 8 s timeout each, cached per z/row/col so it missed on
// every zoom change — a good feature that was too slow to leave switched on.
// The useful releases are the recent ones; the tail is a decade of re-served
// tiles.
const wbLocalCache = {};
const WB_LOCAL_Z = 15;
const WB_LOCAL_HOPS = 14;

/** The tilemap tile a point falls in at WB_LOCAL_Z, as the cache key. */
function wbLocalKey(pt) {
  const z = WB_LOCAL_Z;
  const n = Math.pow(2, z);
  const col = Math.floor((pt.lng + 180) / 360 * n);
  const latR = pt.lat * Math.PI / 180;
  const row = Math.floor((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2 * n);
  return { key: z + '/' + row + '/' + col, z: z, row: row, col: col };
}

/** The distinct-imagery releases at `pt` if already known (baked, prefetched
 *  or walked), without a request. */
function wbLocalPeek(pt) { return wbLocalCache[wbLocalKey(pt).key] || null; }

async function wbLocalReleases(pt, signal) {
  const { key, z, row, col } = wbLocalKey(pt);
  if (wbLocalCache[key]) return wbLocalCache[key];
  const out = new Set();
  let i = 0, guard = 0;
  // Only a walk that ENDED is an answer. One cut short by an abort or a failed
  // hop used to be cached as the whole set for the session -- the same fault
  // as the capture-date cache, one function over.
  let broken = false;
  while (i < wb.releases.length && guard++ < WB_LOCAL_HOPS) {
    if (signal && signal.aborted) { broken = true; break; }
    const rel = wb.releases[i];
    const url = rel.tileUrl.replace('/tile/', '/tilemap/')
      .replace('{z}', z).replace('{y}', row).replace('{x}', col);
    const t = wbTimeoutSignal(6000, signal);
    let tm;
    try { tm = await fetch(url, { signal: t.signal }).then(r => r.json()); }
    catch (err) { broken = true; break; }
    finally { t.done(); }
    if (!tm || tm.valid === false || !(tm.data && tm.data[0])) break;
    const actual = (tm.select && tm.select.length) ? Number(tm.select[0]) : rel.num;
    out.add(actual);
    const ai = wb.releases.findIndex(x => x.num === actual);
    i = (ai >= 0 ? ai : i) + 1;
  }
  if (!broken) wbLocalCache[key] = out;
  return out;
}

// Snap A and B to the two dates the task is about. Release dates are the only
// thing knowable before the metadata comes back, so this is stage one of two —
// see wbSnapRefine.
function wbNearestRelease(isoDate) {
  let best = wb.view[0], bestGap = Infinity;
  for (const i of wb.view) {
    const gap = Math.abs(new Date(wb.releases[i].date) - new Date(isoDate));
    if (isFinite(gap) && gap < bestGap) { bestGap = gap; best = i; }
  }
  return best;
}

/** The `k` releases whose release date is nearest `isoDate`, nearest first. */
function wbNearestReleases(isoDate, k, view) {
  return (view || wb.view).slice()
    .map(i => ({ i, gap: Math.abs(new Date(wb.releases[i].date) - new Date(isoDate)) }))
    .filter(o => isFinite(o.gap))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, k).map(o => o.i);
}

/** The release in `view` whose CAPTURE date at `pt` is nearest `target`.
 *
 *  Outward from the nearest release by release date, two at a time, rather
 *  than all four at once. The nearest two answer on most points, and when they
 *  do the second wave never goes out. `alive()` returning false stops it
 *  between waves (the interpreter moved on). Shared by the refine and the
 *  look-ahead so the look-ahead warms exactly the keys the refine will ask. */
async function wbBestRelease(view, target, pt, opts, alive) {
  const cands = wbNearestReleases(target, 4, view);
  let pick = null, pickGap = Infinity;
  for (let w = 0; w < cands.length; w += 2) {
    const wave = cands.slice(w, w + 2);
    const metas = await Promise.all(wave.map(i =>
      wbFetchMeta(wb.releases[i], pt, null, opts).catch(() => null)));
    wave.forEach((i, k) => {
      const iso = wbIso(metas[k]);
      if (!iso) return;
      const g = Math.abs(wbGapYears(iso, target));
      if (g < pickGap) { pickGap = g; pick = i; }
    });
    if (pick != null) return pick;          // the nearer wave answered
    if (alive && !alive()) return null;     // moved on
  }
  return pick;
}


// ───── PORT: wbCmpSync (app/js/app.js 3800-3811) ─────
// Fires on every frame of a pan, so it does the camera and nothing else. The
// mirrored vectors are pushed by setGeo() when the point changes instead.
function wbCmpSync() {
  // `map.on('move', ...)` fires every frame of every pan, and this used to
  // jumpTo() a map that is display:none whenever the swipe is off -- which is
  // most of the session. `wbCmp.on` is re-applied by the toggle, so nothing is
  // lost by skipping it while hidden.
  if (!wbCmp.map || !wbCmp.on) return;
  wbCmp.map.jumpTo({ center: map.getCenter(), zoom: map.getZoom(),
                     bearing: map.getBearing(), pitch: map.getPitch() });
}


// ───── PORT: initWayback (app/js/app.js 3812-4398) ─────
function initWayback() {
  const onBox = $('wb-on'), sel = $('wb-select'), prev = $('wb-prev'),
        next_ = $('wb-next'), selB = $('wb-b-select'), prevB = $('wb-b-prev'),
        nextB = $('wb-b-next'), rowB = $('wb-row-b'), localBox = $('wb-local'),
        cmpBox = $('wb-compare'), opacity = $('wb-opacity'), note = $('wb-note'),
        metaEl = $('wb-meta'), snapBtn = $('wb-snap'), clickEl = $('wb-click');

  const viewPos = i => wb.view.indexOf(i);
  function snapToView(i) {
    if (wb.view.includes(i)) return i;
    const d = wb.releases[i] ? wb.releases[i].date : '';
    for (const v of wb.view) if (wb.releases[v].date <= d) return v;
    return wb.view[wb.view.length - 1];
  }
  function fillSelect(el, curIdx) {
    el.innerHTML = wb.view.map(i =>
      '<option value="' + i + '">' + wb.releases[i].date + '</option>').join('');
    el.value = String(curIdx);
  }
  function refreshSelects() {
    fillSelect(sel, wb.idx);
    if (wbCmp.on) fillSelect(selB, wbCmp.idxB);
  }

  /** Put `url` on screen through the two slots (see WB_SLOTS). */
  function wbShowUrl(url) {
    const op = opacity.value / 100;
    for (const sl of WB_SLOTS) {
      if (map.getSource(sl.src)) continue;
      sl.url = sl === WB_SLOTS[wbFront] ? url : null;
      map.addSource(sl.src, { type: 'raster', tiles: [sl.url || url], tileSize: 256,
        maxzoom: 23, attribution: 'Esri World Imagery Wayback' });
      // ANCHOR_IMAGERY, not ANCHOR_OVERLAY: the archive is the basemap and
      // belongs under every overlay whichever was turned on first.
      map.addLayer({ id: sl.layer, type: 'raster', source: sl.src,
        paint: { 'raster-opacity': sl === WB_SLOTS[wbFront] ? op : 0, 'raster-fade-duration': 0 } }, ANCHOR_IMAGERY);
      if (sl.url == null) sl.url = url;
    }
    wbEachLayer(id => map.setLayoutProperty(id, 'visibility', wb.on ? 'visible' : 'none'));   // the V/B imagery: Space leaves it alone
    const front = WB_SLOTS[wbFront], back = WB_SLOTS[1 - wbFront];
    const gen = ++wbSwapGen;   // a newer press supersedes a swap still waiting for its tiles
    if (front.url === url) {
      map.setPaintProperty(front.layer, 'raster-opacity', op);
      map.setPaintProperty(back.layer, 'raster-opacity', 0);
      return;
    }
    if (back.url !== url) { map.getSource(back.src).setTiles([url]); back.url = url; }
    const swap = () => {
      if (gen !== wbSwapGen) return;
      wbFront = 1 - wbFront;
      map.setPaintProperty(back.layer, 'raster-opacity', opacity.value / 100);
      map.setPaintProperty(front.layer, 'raster-opacity', 0);
    };
    if (!wb.on) swap(); else wbWhenLoaded(back.src, swap);
  }

  function applyRelease() {
    const r = wb.releases[wb.idx];
    if (!r) return;
    wbShowUrl(r.tileUrl);
    sel.value = String(wb.idx);
    const pos = viewPos(wb.idx);
    prev.disabled = pos >= wb.view.length - 1;   // older = later in the view
    next_.disabled = pos <= 0;                   // newer = earlier in the view
    note.textContent = 'Release ' + r.date + '  (' + (pos + 1) + ' of '
      + wb.view.length + (wb.localOnly ? ' with new imagery at this sample' : '') + ').';
    updateSwipeLabels();
    queueWbMeta();
  }

  function applyReleaseB() {
    const r = wb.releases[wbCmp.idxB];
    if (!r) return;
    selB.value = String(wbCmp.idxB);
    const pos = viewPos(wbCmp.idxB);
    prevB.disabled = pos >= wb.view.length - 1;
    nextB.disabled = pos <= 0;
    if (wbCmp.map) {
      const src = wbCmp.map.getSource('wayback-b');
      if (src && src.setTiles) src.setTiles([r.tileUrl]);
    }
    updateSwipeLabels();
    queueWbMeta();
  }

  let loadingIndex = null;
  async function ensureLoaded() {
    if (wb.loaded) return true;
    if (loadingIndex) return loadingIndex;
    if (note.textContent.indexOf('Loading') < 0)
      note.innerHTML = SPIN + ' Loading Wayback release index…';
    loadingIndex = (async () => {
      try {
        const cfg = await fetch(WAYBACK_CONFIG_URL).then(r => {
          if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
        });
        wb.releases = Object.keys(cfg).map(num => {
          const e = cfg[num];
          const m = /Wayback\s+([\d-]+)/.exec(e.itemTitle || '');
          return { num: Number(num), title: e.itemTitle || ('Release ' + num),
            date: m ? m[1] : ('release ' + num),
            metaUrl: e.metadataLayerUrl || null,
            tileUrl: (e.itemURL || '').replace('{level}', '{z}')
              .replace('{row}', '{y}').replace('{col}', '{x}') };
        }).sort((a, b) => b.date.localeCompare(a.date));   // newest first
        wb.view = wb.releases.map((_, i) => i);
        fillSelect(sel, wb.idx);
        wb.loaded = true;
        return true;
      } catch (err) {
        note.textContent = 'Could not load Wayback config (' + err.message
                         + '). Needs internet access.';
        onBox.checked = false;
        return false;
      } finally { loadingIndex = null; }
    })();
    return loadingIndex;
  }
  //: The README calls the swipe "the instrument", and it stalled the first time
  //: anyone reached for it each session while a global JSON came down. Warm it
  //: at idle instead; the interpreter never sees the wait.
  wb.warm = () => { if (!wb.loaded) ensureLoaded(); };

  /** Switch the archive from outside this closure -- `useMapSource` needs it,
   *  because the basemap picker and the Earth Engine buttons both have to be
   *  able to turn it off.
   *
   *  It goes through the checkbox's own `change` handler rather than
   *  re-implementing the teardown: that handler also drops the swipe compare,
   *  re-disables six controls and hides the capture-date read-out, and a second
   *  copy of all that would be a second thing to keep in step. No-ops when the
   *  switch is already where it is asked to be, so nothing re-runs. */
  wb.setOn = on => {
    if (onBox.checked === !!on) return;
    onBox.checked = !!on;
    onBox.dispatchEvent(new Event('change'));
  };

  // ── the capture-date readout ──────────────────────────────────────────────
  // At the POINT, always. It used to follow wb.lastPt, which the map click
  // handler moved to wherever the interpreter clicked — so an interpreter who
  // compared a neighbouring field recorded that field's capture dates as the
  // provenance of their call, which defeats the exact purpose imagery_a and
  // imagery_b exist for. Click-to-inspect is a separate, labelled readout.
  let wbMetaGen = 0;
  let metaQueued = false;
  //: The generation counter drops a late *result*; this drops the request. On a
  //: batch of globally-scattered points every lookup is a cold round trip to
  //: Esri, and leaving four of them in flight behind the interpreter is how the
  //: fifth one ends up queued behind them.
  let metaAbort = null;

  /** Coalesce. `snap` sets both sides, and each used to fire the whole lookup —
   *  two full passes for one button press. */
  function queueWbMeta() {
    if (metaQueued) return;
    metaQueued = true;
    Promise.resolve().then(() => { metaQueued = false; updateWbMeta(); });
  }

  //: `m.date` can be a day, a month, a year, or absent with `base` set. The
  //: old form interpolated it raw and printed the string "null" for the last
  //: of those, which is what an interpreter saw when a release had no dated
  //: survey at the point.
  const fmtM = m => {
    if (!m) return 'no imagery metadata here';
    const words = wbDateWords(m);
    const head = m.date ? '<b>' + esc(words) + '</b>'
                        : '<i>' + esc(words) + '</i>';
    return head
      + (m.date && m.precision && m.precision !== 'day'
           ? ' <span class="dim">(' + m.precision + ' only)</span>' : '')
      + (m.provider ? ' · ' + esc(m.provider) : '')
      + (m.res && m.date ? ' · ' + m.res + ' m' : '');
  };

  async function updateWbMeta() {
    if (!metaEl) return;
    if (!wb.on || !wb.pt) { metaEl.style.display = 'none'; return; }
    metaEl.style.display = 'block';
    metaEl.innerHTML = 'Looking up the capture date at the 10 m label square…';
    const gen = ++wbMetaGen;
    const pt = wb.pt;
    if (metaAbort) metaAbort.abort();
    const ctl = metaAbort = new AbortController();
    try {
      // A then B used to be awaited in series for no reason: they are two
      // independent lookups against two different releases.
      //
      // Each side fails on its own. One slow 2018 release used to sink the
      // whole Promise.all, and the 2024 date that HAD arrived went with it.
      // A failure is a `{failed}` marker, not null: null reads "no imagery
      // metadata here", which is a claim about the point, not the lookup.
      const side = rel => wbFetchMeta(rel, pt, ctl.signal).catch(err => {
        if (err.name === 'AbortError') throw err;
        return { failed: true, date: null, error: err.message };
      });
      const idxA = wb.idx, idxB = wbCmp.idxB;
      const [a, bm] = await Promise.all([
        side(wb.releases[wb.idx]),
        wbCmp.on ? side(wb.releases[wbCmp.idxB]) : Promise.resolve(null)
      ]);
      if (gen !== wbMetaGen) return;
      wb.metaA = a;
      wb.metaB = wbCmp.on ? bm : null;
      wb.metaAFor = { idx: idxA, pt };
      wb.metaBFor = wbCmp.on ? { idx: idxB, pt } : null;
      let html = (wbCmp.on ? '◀ ' : '') + 'captured ' + fmtM(a);
      if (wbCmp.on) html += '<br>▶ captured ' + fmtM(bm);
      if ((a && a.failed) || (bm && bm.failed))
        html += ' <a href="#" id="wb-meta-retry">Retry</a>';
      metaEl.innerHTML = html + gapWarningHTML();
      const retry = $('wb-meta-retry');
      if (retry) retry.addEventListener('click', ev => {
        ev.preventDefault(); queueWbMeta();
      });
      const nudge = $('wb-flag-gap');
      if (nudge) nudge.addEventListener('click', () => {
        host.flagImageryGap();
      });
      updateSwipeLabels();
    } catch (err) {
      // An abort is this function being superseded, not a failure to report.
      if (gen === wbMetaGen && err.name !== 'AbortError')
        metaEl.innerHTML = 'Capture-date lookup failed (' + esc(err.message) + ').';
    }
  }
  wb.refreshMeta = queueWbMeta;
  sideGapsPublic = () => sideGaps();

  /** The gap between what is on screen and what the label is about. Prompts the
   *  flag rather than setting it: whether the gap explains the difference is the
   *  interpreter's call, not a threshold's. */
  function gapWarningHTML() {
    const gaps = sideGaps();
    const bad = gaps.filter(g => g.gap != null && Math.abs(g.gap) > WB_GAP_WARN_YR);
    if (!bad.length) return '';
    return '<div style="margin-top:5px;color:var(--warn)">'
      + bad.map(g => g.side + ' is ' + Math.abs(g.gap).toFixed(1)
                   + ' yr from ' + g.targetYear).join('; ')
      + (TWO ? ' — the difference could be the gap rather than the change. ' : ' — the ground may have changed since. ')
      + '<button id="wb-flag-gap" style="border:none;'
      + 'background:var(--warnbg);border-radius:999px;padding:2px 10px;cursor:pointer;'
      + 'font-size:10.5px;font-weight:450;color:var(--warn)">flag it</button></div>';
  }

  /** Per side: the date actually on screen (capture where known, release
   *  otherwise) and its signed distance from that side's target. */
  function sideGaps() {
    return sideGapsImpl();
  }
  function sideGapsImpl() {
    const out = [];
    const one = (side, relIdx, meta, target, label) => {
      const r = wb.releases[relIdx];
      if (!r) return;
      const cap = wbIso(meta);
      const iso = cap || r.date;
      out.push({ side: label, date: iso, gap: wbGapYears(iso, target),
                 targetYear: target.slice(0, 4), exact: !!cap });
    };
    // CHANGED (labeller): in a V / B single view the one picture is measured against ITS year's target
    // (B's for B), not always against A's: a correct B view must not warn of a gap of years.
    const single = !wbCmp.on && wb.year != null;
    one('a', wb.idx, wbMeta('a'), single && wb.year === 'b' ? WB_TARGET_B : WB_TARGET_A, 'left');
    if (wbCmp.on) one('b', wbCmp.idxB, wbMeta('b'), WB_TARGET_B, 'right');
    return out;
  }

  let wbLocalAbort = null;
  async function applyLocalFilter() {
    refineGen++;   // CHANGED: a wbBestRelease started on the old view must not write an index outside the new one
    wb.localOnly = localBox.checked;
    if (wbLocalAbort) { wbLocalAbort.abort(); wbLocalAbort = null; }
    if (!wb.localOnly) {
      wb.view = wb.releases.map((_, i) => i);
      refreshSelects(); applyRelease(); if (wbCmp.on) applyReleaseB();
      return;
    }
    const pt = wb.pt || map.getCenter();
    note.textContent = 'Checking which releases contain new imagery at this sample…';
    const ctl = wbLocalAbort = new AbortController();
    let nums = null;
    try { nums = await wbLocalReleases(pt, ctl.signal); } catch (err) { nums = null; }
    if (!wb.localOnly || ctl.signal.aborted) return;
    if (!nums || !nums.size) {
      note.textContent = 'Could not detect local changes — showing all releases.';
      wb.view = wb.releases.map((_, i) => i);
      refreshSelects();
      return;
    }
    useLocalSet(nums);
  }

  /** Narrow the release list to `nums` (the distinct-imagery releases here). */
  function useLocalSet(nums) {
    wb.view = wb.releases.map((_, i) => i).filter(i => nums.has(wb.releases[i].num));
    wb.idx = snapToView(wb.idx);
    wbCmp.idxB = snapToView(wbCmp.idxB);
    refreshSelects(); applyRelease(); if (wbCmp.on) applyReleaseB();
  }

  function updateSwipeLabels() {
    updateYearNote();
    if (!wbCmp.on || !wbCmp.els) return;
    const gaps = sideGaps();
    const a = gaps.find(g => g.side === 'left'), b = gaps.find(g => g.side === 'right');
    wbCmp.els.la.textContent = '◀ ' + (a ? a.date + wbFmtGap(a.gap, a.targetYear) : '');
    wbCmp.els.lb.textContent = (b ? b.date + wbFmtGap(b.gap, b.targetYear) : '') + ' ▶';
  }

  function ensureCompare() {
    if (wbCmp.map) { showCompare(true); return; }
    const mapEl = map.getContainer();
    const div = document.createElement('div'); div.id = 'wb-compare-map';
    const sw = document.createElement('div'); sw.id = 'wb-swipe';
    sw.innerHTML = '<div class="knob">⇆</div>';
    // ONE ROW, both dates in it, top-left of the map.
    //
    // They were `left: 10px` and `right: 10px` on a map that is FULL WIDTH --
    // the panel is a layer over it, not a second pane -- so the right-hand date
    // sat under the panel and the left one under the chip filmstrip. Measured
    // at 1440x900: label B spanned x 1233-1430 against a panel starting at 967.
    // The right side's date read as simply missing, which is what it was.
    //
    // And the obvious repair -- top edge, each in its own half -- does not work
    // either: the Map controls card occupies x 651-951 over almost the map's
    // full height, so while it is open there is NO free space in the right half
    // to put anything. Hence one row on the left, where there always is: the
    // pair reads together, and `◀`/`▶` carry which half each describes.
    const row = document.createElement('div'); row.id = 'wb-swipe-labels';
    const la = document.createElement('div'); la.className = 'wb-swipe-label a';
    const lb = document.createElement('div'); lb.className = 'wb-swipe-label b';
    row.appendChild(la); row.appendChild(lb);
    mapEl.appendChild(div); mapEl.appendChild(sw);
    mapEl.appendChild(row);
    wbCmp.els = { div, sw, row, la, lb };

    wbCmp.map = new maplibregl.Map({
      container: div, style: { version: 8, sources: {}, layers: [] },
      center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(),
      pitch: map.getPitch(), interactive: false, attributionControl: false
    });
    wbCmp.map.on('load', () => {
      const r = wb.releases[wbCmp.idxB];
      wbCmp.map.addSource('wayback-b', { type: 'raster',
        tiles: [r ? r.tileUrl : ''], tileSize: 256, maxzoom: 23 });
      wbCmp.map.addLayer({ id: 'wayback-b', type: 'raster', source: 'wayback-b',
        paint: { 'raster-opacity': opacity.value / 100 } });
      // NEW (labeller). The app mirrors its point, footprint, scale square and cell into this map as GeoJSON
      // layers so the B side stays locatable ("or the swipe is two unrelated pictures"). Here the same
      // job is a second deck.gl overlay on this map, fed with the SAME layer factory as the main one
      // (selected cell, saved cells and polygons, the patch map, the polygon being drawn): see App.tsx.
      if (host.compareReady) host.compareReady(wbCmp.map);
      updateSwipeLabels();
    });
    map.on('move', wbCmpSync);

    const setX = px => {
      const w = mapEl.clientWidth;
      const x = Math.max(0, Math.min(w, px));
      wbCmp.f = x / w;
      sw.style.left = x + 'px';
      div.style.clipPath = 'inset(0 0 0 ' + x + 'px)';
    };
    wbCmp.setX = setX;
    setX(mapEl.clientWidth * wbCmp.f);
    let drag = false;
    sw.addEventListener('pointerdown', e => {
      drag = true; sw.setPointerCapture(e.pointerId); e.preventDefault();
    });
    sw.addEventListener('pointermove', e => {
      if (drag) setX(e.clientX - mapEl.getBoundingClientRect().left);
    });
    sw.addEventListener('pointerup', () => { drag = false; });
    sw.addEventListener('pointercancel', () => { drag = false; });
    wbCmp.onResize = () => setX(mapEl.clientWidth * wbCmp.f);
    map.on('resize', wbCmp.onResize);
  }

  /** Hidden, not destroyed. `remove()` threw away a whole MapLibre instance and
   *  its tile cache, so un-ticking and re-ticking the box re-downloaded every
   *  tile on the B side — and un-ticking is how you look at the A side alone. */
  function showCompare(on) {
    if (!wbCmp.els) return;
    if (on) { wb.year = null; yearLabel = null; }
    for (const el of Object.values(wbCmp.els)) el.style.display = on ? '' : 'none';
    if (on && wbCmp.map) { wbCmpSync(); wbCmp.map.resize(); }
  }

  // ── wiring ────────────────────────────────────────────────────────────────
  onBox.addEventListener('change', async () => {
    if (onBox.checked) {
      const ok = await ensureLoaded();
      if (!ok) return;
      wb.on = true;
      $('b-wayback').classList.add('wb-is-on');            // its date, swipe and opacity controls appear
      // NEW: no cell selected yet -> the metadata and the local-releases walk read the map centre.
      if (!wb.pt) { const c = map.getCenter(); wb.pt = { lng: c.lng, lat: c.lat }; }
      sel.disabled = opacity.disabled = localBox.disabled = cmpBox.disabled = false;
      snapBtn.disabled = false;
      // Claimed AFTER `ensureLoaded`, so a failed index load -- which unchecks
      // the box and returns above -- does not turn the Earth Engine layer off
      // for an archive that never came up.
      useMapSource('wayback');
      applyRelease();
      // AND LAND ON THE TWO DATES THE LABEL IS ABOUT. Turning the archive on
      // used to give one release -- whichever `wb.idx` happened to hold, which
      // on a fresh session is the NEWEST, serving 2025/2026 imagery against a
      // 2018 -> 2024 question -- and the interpreter then had to find the
      // `Set nearest imagery to 2018 ⇆ 2024` button to get to the comparison
      // the archive exists for. It is the default now; the button is how you
      // come back to it after stepping the releases around.
      //
      // IN TWO PASSES, because the local filter decides which releases exist
      // here and the snap picks from `wb.view`. Snapping once by release date
      // is instant and puts a usable comparison up immediately; the filter then
      // walks the tilemap (a few seconds), and the second snap re-picks from
      // what is left. Doing it the other way round -- filter, then snap -- is
      // correct and makes the archive appear to hang on nothing; doing only the
      // first leaves both sides on releases that re-serve someone else's tiles.
      const touch0 = wb.touch;
      await wbSnapToTargets();
      if (localBox.checked) {
        await applyLocalFilter();
        // NEW (labeller): the second pass must not override what the labeller did while the filter walked:
        // a manual release pick stands, and a V / B single view is re-picked for ITS year from the narrowed
        // list instead of the swipe being reopened.
        if (wb.on && wb.localOnly && wb.touch === touch0) { if (wb.year == null) await wbSnapToTargets(); else await wb.showYear(wb.year); }
      }
    } else {
      wb.on = false;
      $('b-wayback').classList.remove('wb-is-on');
      wbSwapGen++;
      wbEachLayer(id => map.setLayoutProperty(id, 'visibility', 'none'));
      sel.disabled = prev.disabled = next_.disabled = opacity.disabled = true;
      localBox.disabled = cmpBox.disabled = snapBtn.disabled = true;
      if (cmpBox.checked) {
        cmpBox.checked = false; wbCmp.on = false;
        rowB.style.display = 'none'; showCompare(false);
      }
      metaEl.style.display = 'none';
      note.textContent = 'Turn on archive imagery to compare historical captures.';
      // Switching the archive off hands the map back to the basemap, unless
      // something else is in the middle of claiming it.
      if (!mapSourceBusy) useMapSource('base');
    }
  });

  sel.addEventListener('change', () => { sel.blur(); wb.touch++; wb.year = null; yearLabel = null; wb.idx = Number(sel.value); applyRelease(); });
  prev.addEventListener('click', () => {
    const p = viewPos(wb.idx);
    if (p < wb.view.length - 1) { wb.touch++; wb.year = null; yearLabel = null; wb.idx = wb.view[p + 1]; applyRelease(); }
  });
  next_.addEventListener('click', () => {
    const p = viewPos(wb.idx);
    if (p > 0) { wb.touch++; wb.year = null; yearLabel = null; wb.idx = wb.view[p - 1]; applyRelease(); }
  });
  selB.addEventListener('change', () => {
    selB.blur();
    wb.touch++; wbCmp.idxB = Number(selB.value); applyReleaseB();
  });
  prevB.addEventListener('click', () => {
    const p = viewPos(wbCmp.idxB);
    if (p < wb.view.length - 1) { wb.touch++; wbCmp.idxB = wb.view[p + 1]; applyReleaseB(); }
  });
  nextB.addEventListener('click', () => {
    const p = viewPos(wbCmp.idxB);
    if (p > 0) { wb.touch++; wbCmp.idxB = wb.view[p - 1]; applyReleaseB(); }
  });
  opacity.addEventListener('input', () => {
    if (map.getLayer(WB_SLOTS[wbFront].layer))
      map.setPaintProperty(WB_SLOTS[wbFront].layer, 'raster-opacity', opacity.value / 100);   // the back slot stays at 0
    if (wbCmp.map && wbCmp.map.getLayer('wayback-b'))
      wbCmp.map.setPaintProperty('wayback-b', 'raster-opacity', opacity.value / 100);
  });
  localBox.addEventListener('change', applyLocalFilter);   // applyLocalFilter bumps refineGen itself

  cmpBox.addEventListener('change', () => {
    if (cmpBox.checked) {
      // NEW (labeller): the swipe turned back on after a V / B single view lands on the two target years
      // again (A would otherwise be whichever year the single view was showing).
      const fromYear = wb.year != null;
      wbCmp.on = true;
      rowB.style.display = 'flex';
      if (!wbCmp.everSet) {
        wbCmp.idxB = wbNearestRelease(WB_TARGET_B); wbCmp.everSet = true;
      }
      fillSelect(selB, wbCmp.idxB);
      ensureCompare();
      applyReleaseB();
      if (fromYear) { wb.year = null; wbPickTargets(); wbSnapRefine(); }
    } else {
      wbCmp.on = false; rowB.style.display = 'none';
      showCompare(false); queueWbMeta(); updateYearNote();
    }
  });

  // ── snap, in two stages ───────────────────────────────────────────────────
  // Stage one is by RELEASE date, immediately, so the button stays instant.
  // Stage two waits for the per-point capture metadata and moves each side to
  // the release whose imagery is actually nearest its target.
  //
  // B used to be `wb.view[0]` — the newest release, which now serves 2025/2026
  // imagery against a 2024 question. Neither side may silently be four years
  // from the date it claims to show.
  /** A = nearest 2018, B = nearest 2024, side by side under the swipe.
   *
   *  This is what the archive is FOR -- the label is a 2018 -> 2024 transition
   *  and the only way to call one is to see both dates at the same place -- so
   *  it is now what turning the archive on does, rather than a button the
   *  interpreter has to know to press afterwards. Pressing it is still how you
   *  get back here after stepping the releases around.
   *
   *  Both stages run: release dates immediately, so it is instant, then
   *  `wbSnapRefine` moves each side to the release whose *capture* date at this
   *  point is nearest its target. */
  /** Re-pick A and B by RELEASE date from the CURRENT view, and nothing else.
   *
   *  Split out from `wbSnapToTargets` because a point change must do this and
   *  must NOT turn the swipe back on: an interpreter who deliberately closed
   *  the divider to look at one date should not have it reopened by pressing
   *  Enter. */
  function wbPickTargets() {
    wb.idx = wbNearestRelease(WB_TARGET_A);
    wbCmp.idxB = wbNearestRelease(WB_TARGET_B);
    wbCmp.everSet = true;
    refreshSelects(); applyRelease(); if (wbCmp.on) applyReleaseB();
  }

  async function wbSnapToTargets() {
    if (!TWO) { await wb.showYear('a'); return; }        // one date is one picture, not a swipe
    wb.year = null; yearLabel = null;
    if (!wb.loaded) { const ok = await ensureLoaded(); if (!ok) return; }
    wbCmp.everSet = true;
    if (!cmpBox.checked) { cmpBox.checked = true; cmpBox.dispatchEvent(new Event('change')); }
    wbPickTargets();
    wbSnapRefine();
  }
  wb.snapToTargets = wbSnapToTargets;

  snapBtn.addEventListener('click', wbSnapToTargets);

  let refineGen = 0;
  async function wbSnapRefine() {
    if (!wb.pt) return;
    const gen = ++refineGen;
    const pt = wb.pt;
    const alive = () => gen === refineGen && pt === wb.pt;
    const best = target => wbBestRelease(wb.view, target, pt, null, alive);
    const [ia, ib] = await Promise.all([best(WB_TARGET_A), best(WB_TARGET_B)]);
    if (gen !== refineGen || pt !== wb.pt) return;
    let moved = false;
    if (ia != null && ia !== wb.idx) { wb.idx = ia; moved = true; }
    if (ib != null && ib !== wbCmp.idxB) { wbCmp.idxB = ib; moved = true; }
    if (moved) { refreshSelects(); applyRelease(); applyReleaseB(); }
    else { updateSwipeLabels(); queueWbMeta(); }
  }
  wb.snapRefine = wbSnapRefine;

  // NEW (labeller, V / B): the single view of one target year. In app style: two stages like
  // `wbSnapToTargets` (release date at once, then the release whose CAPTURE date at the point is
  // nearest), and the swipe is switched OFF, not torn down -- the checkbox stays in the card.
  const wbBestKnown = {};   // year -> { pt, idx }: the capture-date pick, valid while the point is the same
  wb.showYear = async year => {
    const target = year === 'b' ? WB_TARGET_B : WB_TARGET_A;
    if (!wb.loaded) { const ok = await ensureLoaded(); if (!ok) return false; }
    if (cmpBox.checked) { cmpBox.checked = false; cmpBox.dispatchEvent(new Event('change')); }
    // The capture-date pick already made for this point and year is stage one when there is one: otherwise every
    // press showed the release-date pick first and swapped to the same capture-date pick a moment later.
    const known = wbBestKnown[year];
    wb.idx = known && known.pt === wb.pt && wb.view.includes(known.idx) ? known.idx : wbNearestRelease(target);
    wb.year = year;
    refreshSelects(); applyRelease();
    if (wb.pt) {
      // stage two is NOT awaited: the old releases take 10-60 s a query on Esri's side, and the picture
      // and the year label are already up from stage one (as `wbSnapToTargets` does not wait either).
      const gen = ++refineGen, pt = wb.pt;
      const alive = () => gen === refineGen && pt === wb.pt && wb.year === year;
      wbBestRelease(wb.view, target, pt, null, alive).then(i => {
        if (i != null && pt === wb.pt) wbBestKnown[year] = { pt, idx: i };
        if (alive() && i != null && i !== wb.idx) { wb.idx = i; refreshSelects(); applyRelease(); }
      }).catch(() => { /* the release-date pick stands */ });
    }
    return true;
  };

  wb.onPointChange = async () => {
    // Before the early return: metadata for the point we just left is waste
    // whether or not the archive is switched on, and it is waste in front of
    // the new point's tiles, sprites and dense sidecar.
    wbMetaCancelPending();
    if (!wb.on) return;
    // The releases at the NEW point already known -- baked into the batch or
    // walked by the look-ahead. Then there is nothing to guess: narrow the list
    // and pick inside it straight away, synchronously, so the read-out's first
    // lookup is already for the right releases. The two-pass route below asks
    // for the previous point's releases at this point first, which is up to a
    // dozen slow Esri queries for releases about to be replaced.
    const known = wb.localOnly && wbLocalPeek(wb.pt);
    if (known && known.size) {
      // A walk still running for the point just left would land after this
      // and narrow the list to THAT point's releases.
      if (wbLocalAbort) { wbLocalAbort.abort(); wbLocalAbort = null; }
      useLocalSet(known);
      if (wb.year != null) wb.showYear(wb.year);      // NEW (labeller): a single-year view stays on ITS year
      else if (wbCmp.everSet) { wbPickTargets(); wbSnapRefine(); }
      else queueWbMeta();
      return;
    }
    queueWbMeta();
    // A new point is a new place: the release that was nearest 2018's imagery
    // there may be serving 2011 here. Same two passes as the turn-on -- pick by
    // release date immediately so the new point has its endpoints at once, then
    // find out which releases actually hold imagery HERE (a new answer at every
    // point, and a few seconds of tilemap walk) and pick again inside those.
    const touch0 = wb.touch;
    // NEW (labeller): with a V / B single view on, both passes re-snap THAT year, never the swipe pair.
    const repick = () => {
      if (wb.touch !== touch0) return;                 // a manual release pick made meanwhile stands
      if (wb.year != null) wb.showYear(wb.year);
      else if (wbCmp.everSet) { wbPickTargets(); wbSnapRefine(); }
    };
    repick();
    if (wb.localOnly) {
      await applyLocalFilter();
      if (wb.on) repick();
    }
  };

  // Click-to-inspect, kept apart from the point. What the record says about the
  // imagery must describe the point, whatever the interpreter clicked on.
  map.on('click', async e => {
    if (host.drawing()) return;
    if (!wb.on || !clickEl) return;
    // NEW (labeller). In the app a click never moves the label point, so "the clicked location, not the label
    // square" is always another place. Here EVERY click selects the cell under it, so the click IS the label
    // square (app.js 4383-4397 would call it the other thing and look the date up twice). Let the selection
    // land first, then inspect only a click that is not on the point: a click that selected a polygon.
    await new Promise(r => setTimeout(r, 0));
    if (wb.pt) {
      const k = 111320 * Math.cos(wb.pt.lat * Math.PI / 180);
      if (Math.hypot((e.lngLat.lng - wb.pt.lng) * k, (e.lngLat.lat - wb.pt.lat) * 110574) < 8) return;
    }
    wb.clickPt = e.lngLat;
    clickEl.style.display = 'block';
    clickEl.innerHTML = 'Inspecting ' + e.lngLat.lat.toFixed(4) + ', '
      + e.lngLat.lng.toFixed(4) + ' — looking up the capture date…';
    const m = await wbFetchMeta(wb.releases[wb.idx], e.lngLat).catch(() => null);
    if (wb.clickPt !== e.lngLat) return;
    clickEl.innerHTML = '🔎 <b>Clicked location</b>, not the label square: captured '
      + fmtM(m) + ' <a href="#" id="wb-click-clear">Clear</a>';
    const clear = $('wb-click-clear');
    if (clear) clear.addEventListener('click', ev => {
      ev.preventDefault(); wb.clickPt = null; clickEl.style.display = 'none';
    });
  });
}

// ───── PORT: Earth Engine: header, constants (app/js/app.js 5018-5059) ─────
// ════════════════════════════════════════════════════════════════════════════
// Earth Engine — optional, and the app never waits on it
//
// WHAT THE FIRST VERSION GOT WRONG, ALL THREE READ OFF THE SDK ITSELF
// -------------------------------------------------------------------
// 1. `ee.data.setProject` DOES NOT EXIST. Grep the build: there is no such
//    export. The Cloud project is the SIXTH argument to `ee.initialize`
//    (`ee.initialize(baseurl, tileurl, onOk, onErr, xsrfToken, project)`), and
//    without it every call fails for any account that is not on the old
//    project-less path.
// 2. THE SCOPES WERE TOO BROAD. The SDK's defaults are earthengine +
//    cloud-platform + full drive, and passing extra scopes does not replace
//    them -- `setAuthToken`/`authenticateViaOauth` take a *suppressDefaultScopes*
//    flag as their last argument, and only that switches the defaults off. We
//    ask for `earthengine` alone. This follows GeoLibre, which drops
//    cloud-platform for the same reason: it is a broad scope that drags the app
//    into Google's restricted-scope verification for capabilities this page
//    never uses (no Cloud Storage, no BigQuery, no asset management).
// 3. HAND-ROLLING THE TOKEN CLIENT WAS UNNECESSARY. The SDK loads Google
//    Identity Services itself and `ee.data.authenticateViaOauth` already does
//    silent-refresh-then-popup -- read the build: with no `onImmediateFailed`
//    it substitutes `authenticateViaPopup(success, error)` itself. Fewer moving
//    parts, and token refresh comes with it.
// 4. IT ASKED THE WRONG PERSON FOR THE WRONG THING. Everything lived in
//    config.js, so the panel's whole answer to a labeller was "edit a file you
//    do not have". Split by who knows what: the *project* is theirs and is a
//    box in the panel; the *client id* is the deployment's, is made once, and
//    the panel now walks you through making it. See `eeLoadSaved`.
//
// The panel stays optional: these are auxiliary priors whose errors are
// independent of the model being corrected, not the imagery anyone labels from.
// ════════════════════════════════════════════════════════════════════════════
const EE_SDK = 'https://cdn.jsdelivr.net/npm/@google/earthengine@1.7.41/build/ee_api_js.js';

//: Minimal and deliberate. See note 2 above before adding to this list.
const EE_SCOPES = ['https://www.googleapis.com/auth/earthengine'];

//: Re-ask before the hour is up. `authenticateViaOauth` tries a silent refresh
//: first, so a signed-in user normally never sees a second consent popup.
const EE_REFRESH_MS = 50 * 60 * 1000;

const EE = { ready: false, loading: false, timer: null, mode: null };

// ───── PORT: Earth Engine: the campaign's own account (service token) (app/js/app.js 5060-5287) ─────

// ════════════════════════════════════════════════════════════════════════════
// The campaign's own Earth Engine account
//
// WHY THE KEY IS NOT IN THIS PAGE, AND COULD NOT BE
// ------------------------------------------------
// Asking every interpreter to sign in to Google is a step in front of the work
// that most of them cannot complete: it needs a Cloud project, an Earth Engine
// registration on their own account, and a popup that a managed browser may
// simply eat. The fix is a service account for the campaign -- but a service
// account is a private key, and this page is a static file anyone can read.
//
// The SDK does not leave that to judgement. `ee.data.authenticateViaPrivateKey`
// opens with, verbatim from build/ee_api_js.js:
//
//     if ("window" in t) throw Error("Use of private key authentication in the
//       browser is insecure. Consider using OAuth, instead.");
//
// So the key lives in the Apps Script that already backs the Sheet, and this
// page asks it for a one-hour access token. Same deployment, same shared
// token, no second piece of infrastructure -- and the browser never sees a
// credential that outlives the session.
//
// THREE THINGS READ OFF THE SDK, LIKE THE THREE ABOVE
// 1. `setAuthToken`'s SEVENTH argument is `updateAuthLibrary`, and passing
//    `false` is what makes this path work without Google Identity Services at
//    all: the build reads `f===!1?g&&g():Aj(function(){g&&g()})`, and `Aj` is
//    the GIS loader. A token we already hold needs no sign-in library.
// 2. REFRESH IS THE SDK'S JOB IF YOU GIVE IT ONE. Applying a token sets
//    `setTimeout(Cj, expires_in*1000*.81)`, and `Cj` calls whatever
//    `setAuthTokenRefresher` was handed. Point that at the broker and the hour
//    boundary stops being this page's problem -- no second timer, and a token
//    that is renewed on the SDK's schedule rather than ours.
// 3. `Cj` REFUSES TO REFRESH WHILE THE CLIENT ID IS NULL (`wj&&xj`). `xj` is
//    `setAuthToken`'s first argument, so it gets a non-empty placeholder. Our
//    refresher ignores what it is handed; it exists to keep that guard true.
//
// The panel stays exactly as usable without any of this: 'auto' means try, and
// a deployment with no service account shows the sign-in button it always did.
// ════════════════════════════════════════════════════════════════════════════

//: Not an OAuth client id and never sent anywhere -- see note 3 above.
const EE_BROKER_CLIENT = 'recover-labelling-service-account';

//: Apps Script's /exec answers an HTML 404 every so often on an endpoint that
//: is otherwise healthy -- measured at 1 request in 4 against this deployment,
//: with the three either side of it fine. Single-shot, that is a whole
//: labelling session with no overlays: 'auto' falls back to the sign-in button
//: nobody can complete and 'service' shows a deployment fault, both for a fault
//: that has already gone away. The hourly refresh runs through here too, so a
//: retry also keeps a session from losing Earth Engine mid-way.
const EE_TOKEN_TRIES = 3;

function eeMode() { return CFG.eeAuthMode || 'auto'; }

/** The Apps Script that backs the Sheet, unless a deployment split them. */
function eeBrokerUrl() { return CFG.eeTokenUrl || CFG.sheetUrl || ''; }

function eeServiceWanted() {
  const m = eeMode();
  return (m === 'auto' || m === 'service') && !!eeBrokerUrl();
}

/**
 * A token from the deployment's service account.
 *
 * @return {?Object} `null` means THIS DEPLOYMENT HAS NOT SET ONE UP, which is
 *   not a failure and must not be shown as one: in 'auto' the button takes
 *   over and the labeller sees the app they saw yesterday. An older Code.gs
 *   that has never heard of `ee_token` answers with its ping, so a 200 with no
 *   `access_token` reads as "not configured" too rather than as an error.
 */
async function eeServiceToken() {
  let last = null;
  for (let i = 0; i < EE_TOKEN_TRIES; i++) {
    if (i) await new Promise(ok => setTimeout(ok, 400 * i));
    try { return await eeServiceTokenOnce(); }
    catch (err) { last = err; }        // a THROW is a transport fault ...
  }                                    // ... `null` is an answer and returns
  throw last;                          //     from the first attempt
}

async function eeServiceTokenOnce() {
  const url = new URL(eeBrokerUrl(), location.href);
  url.searchParams.set('action', 'ee_token');
  if (CFG.submitToken) url.searchParams.set('token', CFG.submitToken);
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const body = await res.json().catch(() => null);
  if (!body || !body.access_token) {
    if (!body || body.configured === false || body.ok === true) return null;
    throw new Error(String(body.error || 'the deployment returned no token'));
  }
  return body;
}

/**
 * Connect on the campaign's account. No gesture, no popup, no client id.
 * @param {{manual?: boolean}} opts `manual` is a button press and may report;
 *   the boot path is silent, because a labeller cannot act on any of it.
 */
async function eeConnectService(opts) {
  const manual = !!(opts && opts.manual);
  if (EE.ready || EE.loading) return false;
  EE.loading = true;
  if (manual) { EE_STEPS.length = 0; $('ee-signin').disabled = true; }
  try {
    if (manual) eeStep('asking the deployment for access', 'busy');
    const tok = await eeServiceToken();
    if (!tok) {                       // no service account here; not an error
      if (manual)
        eeStep('asking the deployment for access', 'bad',
               'this deployment has no service account');
      return false;
    }
    if (manual) eeStep('asking the deployment for access', 'ok');
    const project = tok.project || CFG.eeProject;
    if (!project) throw new Error('the deployment did not name a project');

    if (manual) eeStep('loading the Earth Engine client', 'busy');
    // Set before the SDK loads: it is what stops `Aj` reaching for Google
    // Identity Services, which this path has no use for.
    window.default_gsi = true;
    await loadScript(EE_SDK);
    if (manual) eeStep('loading the Earth Engine client', 'ok');

    ee.data.setAuthTokenRefresher((authArgs, callback) => {
      eeServiceToken().then(t => {
        if (!t) return callback({ error: 'the service account went away' });
        callback({ token_type: 'Bearer', access_token: t.access_token,
                   expires_in: t.expires_in, state: EE_SCOPES.join(' ') });
      }).catch(err => callback({ error: String(err && err.message || err) }));
    });
    ee.data.setAuthToken(
      EE_BROKER_CLIENT, 'Bearer', tok.access_token, tok.expires_in, EE_SCOPES,
      undefined,   // callback -- with updateAuthLibrary false it is synchronous
      false,       // updateAuthLibrary: no GIS on this path, see note 1
      true);       // suppressDefaultScopes: earthengine alone, as everywhere

    if (manual) eeStep('starting Earth Engine', 'busy');
    await eeInitialise(project);
    if (manual) eeStep('starting Earth Engine', 'ok');

    CFG.eeProject = project;
    if ($('ee-project') && !$('ee-project').value) $('ee-project').value = project;
    eeOnConnected('service');
    return true;
  } catch (err) {
    // Quiet in the UI is not the same as quiet everywhere. The panel says
    // nothing in 'auto' -- a red step about a token broker is noise to the
    // labeller reading it -- but the person who DEPLOYED this needs the reason,
    // and a silently-swallowed 403 is a browser reproduction to diagnose
    // instead of one line in the console.
    console.warn('[label-app] the campaign Earth Engine account did not '
      + 'connect; falling back to sign-in. Reason:',
      String(err && err.message || err));
    // 'service' and a deliberate press are the two cases that asked to be told
    // on screen as well.
    if (manual || eeMode() === 'service') {
      const label = EE_STEPS.length ? EE_STEPS[EE_STEPS.length - 1].label
                                    : 'campaign account';
      eeStep(label, 'bad', String(err && err.message || err));
      eeNote($('ee-note').innerHTML
        + '<div style="margin-top:7px;line-height:1.45">This is a deployment '
        + 'problem, not an interpretation problem. Reference layers are optional '
        + 'and your labels are safe. Ask the project administrator to run '
        + '<code>eeTokenSelfTest()</code> in the Sheet\u2019s Apps Script '
        + 'editor.</div>');
    }
    if (manual) $('ee-signin').disabled = false;
    return false;
  } finally {
    EE.loading = false;
  }
}

/** `ee.initialize`, promised and bounded. The project is its SIXTH argument
 *  and there is no setter; see the note at the top of this section. */
function eeInitialise(project) {
  return new Promise((ok, bad) => {
    let settled = false;
    const guard = setTimeout(() => { if (!settled) { settled = true;
      bad(new Error('Earth Engine did not answer')); } }, 60000);
    ee.initialize(
      null, null,
      () => { if (!settled) { settled = true; clearTimeout(guard); ok(); } },
      err => { if (!settled) { settled = true; clearTimeout(guard);
               bad(new Error(String(err && err.message || err))); } },
      null,
      project || undefined);
  });
}

/** Everything that becomes true once a token is in, whichever path brought it.
 *  @param {string} mode 'service' or 'oauth' -- the button says which, because
 *  "connected" answers a different question from "connected as whom". */
function eeOnConnected(mode) {
  EE.ready = true;
  EE.mode = mode;
  eeShowSetup(false);
  $('ee-layers').style.display = '';
  const btn = $('ee-signin');
  if (mode === 'service') {
    btn.textContent = 'connected \u2713 — campaign account';
    btn.title = 'Connected on the deployment\u2019s own Earth Engine account, '
      + 'so you did not have to sign in. Press to use your own Google account '
      + 'instead.';
    btn.disabled = false;      // the press is now "use my account", not "connect"
  } else {
    btn.textContent = 'connected \u2713';
    btn.disabled = true;
    // Only ever set after a real round trip: an optimistic flag would make
    // every failed sign-in retry itself silently on every reload.
    eeSave('connected', '1');
  }
  if (mode === 'service')
    eeNote('Connected to the campaign’s Earth Engine account. Interpret the '
      + 'imagery first, then use the reference layers below as supporting '
      + 'evidence; each product has its own dates, resolution and errors.');
  renderEELegend();
  eeShowLayer();
}

// ───── PORT: Earth Engine: saved settings and setup box (app/js/app.js 5290-5346) ─────
// ── what the person signing in has to supply ────────────────────────────────
// Only the Cloud project, which is the thing they actually know. The OAuth
// client id is a per-deployment constant: one is made once, in the Cloud
// project registered for Earth Engine, and then shared by everyone who opens
// the page. GeoLibre gets away with shipping theirs as a default
// (`DEFAULT_GEE_OAUTH_CLIENT_ID` in packages/plugins/src/plugins/
// earth-engine-auth.ts) because it is registered for GeoLibre's own origins;
// a Web-application client validates `origin` exactly, so that id — or any
// other borrowed one — fails with "Error 400: origin_mismatch" the moment it
// is served from somewhere else. Hence: the id has a home in config.js AND a
// box in the panel, and the panel walks you through making one.
//
// Both are kept in localStorage as well, because config.js is the file that
// survives a redeploy of this one and a labeller cannot edit either.
const EE_STORE = 'recover-labels:ee';

function eeSaved() {
  try { return JSON.parse(localStorage.getItem(EE_STORE) || '{}') || {}; }
  catch (e) { return {}; }          // private mode, or someone else's key
}

function eeSave(key, value) {
  const s = eeSaved();
  if (value) s[key] = value; else delete s[key];
  try { localStorage.setItem(EE_STORE, JSON.stringify(s)); } catch (e) {}
}

/** URL parameter wins, then what this browser was told, then config.js. */
function eeLoadSaved() {
  const q = new URLSearchParams(location.search);
  const s = eeSaved();
  if (s.project && !q.get('eeProject') && !q.get('ee_project_id'))
    CFG.eeProject = s.project;
  if (s.clientId && !q.get('eeClientId') && !q.get('ee_client_id'))
    CFG.eeClientId = s.clientId;
}

/** The two boxes are the setting: read them before acting, and remember them.
 *  `change` fires on blur, so clicking the button already flushes them — this
 *  is the belt to that braces, and the single place that writes CFG. */
function eeReadFields() {
  const p = $('ee-project').value.trim(), c = $('ee-client').value.trim();
  $('ee-project').value = p;
  $('ee-client').value = c;
  if (p !== (CFG.eeProject || '')) { CFG.eeProject = p; eeSave('project', p); }
  if (c !== (CFG.eeClientId || '')) { CFG.eeClientId = c; eeSave('clientId', c); }
}

/** Put the deployment boxes back on screen. They live behind a closed
 *  disclosure now -- showing a client id field first thing reads as "this needs
 *  setting up", which is exactly what a labeller must not conclude -- so this
 *  has to open the disclosure as well as the block inside it. */
function eeShowSetup(on) {
  $('ee-setup').style.display = on ? '' : 'none';
  const wrap = $('ee-setup-wrap');
  if (wrap && on) wrap.open = true;
}

// ───── PORT: Earth Engine: presets (EE_PRESETS) and layers (EE_LAYERS) (app/js/app.js 5348-5655) ─────
// ── the overlays, as questions rather than as datasets ──────────────────────
// Four presets, one active at a time, each named for what an interpreter is
// trying to settle. A list of six dataset names is a list of six things to try;
// a question has one answer.
//
// THREE RULES, EACH OF WHICH WAS BROKEN
// 1. EVERY LAYER SHOWS ITS END YEAR. Hansen was pinned to the
//    `..._2023_v1_11` vintage, whose `lossyear` stops at 23, ramped 18..23, in
//    an app whose label window ENDS IN 2024 — so a 2024 clearance was invisible
//    and there was nothing on screen to say so. GHSL was `2015 -> 2020` labelled
//    as "built-up change" against a 2018 -> 2024 question.
// 2. EVERY LAYER GETS A LEGEND. `DW_PALETTE` was defined and rendered nowhere:
//    nine unlabelled colours is a puzzle, not a prior. ESA WorldCover ships
//    `vis: {}` and its own class colours are not guessable either.
// 3. AN EMPTY OVERLAY READS "outside coverage", NEVER BLANK. A layer with no
//    data must not look like "no disturbance" — that is a false negative
//    dressed as evidence.
//
// Scope: each layer is computed over a box around the current point and the
// mapid is re-minted per point. `dwMode` over a global collection reduces
// roughly 70 images per tile at every new location, which is most of what made
// the panel feel dead.

//: Dynamic World's nine classes, in band order. The palette exists in the
//: published dataset; the names are what make it readable.
const DW_CLASSES = [
  ['water',            '#419BDF'], ['trees',           '#397D49'],
  ['grass',            '#88B053'], ['flooded veg',     '#7A87C6'],
  ['crops',            '#E49635'], ['shrub & scrub',   '#DFC35A'],
  ['built',            '#C4281B'], ['bare',            '#A59B8F'],
  ['snow & ice',       '#B39FE1']
];
const DW_PALETTE = DW_CLASSES.map(c => c[1]);

//: ESA WorldCover v200 (2021). `vis: {}` renders a greyscale of raw class codes,
//: which is unreadable; these are the dataset's own published colours.
const WC_CLASSES = [
  [10, 'tree cover',        '#006400'], [20, 'shrubland',      '#ffbb22'],
  [30, 'grassland',         '#ffff4c'], [40, 'cropland',       '#f096ff'],
  [50, 'built-up',          '#fa0000'], [60, 'bare / sparse',  '#b4b4b4'],
  [70, 'snow & ice',        '#f0f0f0'], [80, 'water',          '#0064c8'],
  [90, 'herbaceous wetland','#0096a0'], [95, 'mangroves',      '#00cf75'],
  [100, 'moss & lichen',    '#fae6a0']
];

//: Impact Observatory / ESRI 10 m annual land cover, with its published
//: colours. The codes are not contiguous (3 and 6 were retired), so the layer
//: remaps them onto 0..8 rather than stretching a palette across the gaps and
//: painting "crops" with "flooded vegetation"'s colour.
const ESRI_ASSET =
  'projects/sat-io/open-datasets/landcover/ESRI_Global-LULC_10m_TS';
const ESRI_CLASSES = [
  ['water', '#1A5BAB'], ['trees', '#358221'], ['flooded vegetation', '#87D19E'],
  ['crops', '#FFDB5C'], ['built area', '#ED022A'], ['bare ground', '#EDE9E4'],
  ['snow/ice', '#F2FAFF'], ['clouds', '#C8C8C8'], ['rangeland', '#C6AD8D']
];
const ESRI_CODES = [1, 2, 4, 5, 7, 8, 9, 10, 11];
const ESRI_VIS = { min: 0, max: 8, palette: ESRI_CLASSES.map(c => c[1]) };

function esriLc(year, box) {
  return ee.ImageCollection(ESRI_ASSET)
    .filterDate(year + '-01-01', (year + 1) + '-01-01')
    .filterBounds(box).mosaic()
    .remap(ESRI_CODES, ESRI_CODES.map((_, i) => i)).clip(box);
}

/** Full width in km of the box minted for `p`: its own `box_km` (a patch, the view), else the 5 km cell with air. */
const eeBoxKm = (p) => p.box_km || (p.cell_km || 5) * 1.4;
/** Whether (lon, lat) is within `frac` of the half-width of `p`'s box (1 = anywhere in it, 0.6 = its central 60%). */
function eeInside(p, lon, lat, frac) {
  const half = eeBoxKm(p) / 2 * frac;
  return Math.abs((lat - p.lat) * 110.574) < half
    && Math.abs((lon - p.lon) * 111.320 * Math.cos(p.lat * Math.PI / 180)) < half;
}

/** The analysis box for the current point: the 5 km cell with a little air (or the point's own `box_km`). */
function eeBox(p) {
  const km = eeBoxKm(p);
  const dLat = km / 2 / 110.574;
  const dLon = km / 2 / (111.320 * Math.cos(p.lat * Math.PI / 180));
  return ee.Geometry.Rectangle([p.lon - dLon, p.lat - dLat,
                                p.lon + dLon, p.lat + dLat], null, false);
}

/** One year of Dynamic World over the point's box.
 *
 *  The collection id and the date window were written out twice, and they have
 *  to agree: `dwbuilt` is a difference of two `dwBuiltProb` reads and `dw18`/
 *  `dw24` are two `dwMode` reads, so a filter that drifts between them is a
 *  difference of two different things. Filtering stays here, per year, because
 *  `dwMode` over the global collection was reducing ~70 images per tile. */
function dwYear(year, box) {
  return ee.ImageCollection('GOOGLE/DYNAMICWORLD/V1')
    .filterDate(year + '-01-01', (year + 1) + '-01-01')
    .filterBounds(box);
}

function dwMode(year, box) {
  return dwYear(year, box).select('label').mode().clip(box);
}

function dwBuiltProb(year, box) {
  return dwYear(year, box).select('built').mean().clip(box);
}

function swatchLegend(rows) {
  return '<div class="ee-legend">' + rows.map(([label, colour]) =>
    '<span class="sw-row"><i style="background:' + colour + '"></i>'
    + esc(label) + '</span>').join('') + '</div>';
}

function rampLegend(stops, lo, hi, unit) {
  return '<div class="ee-legend"><span class="sw-ramp" style="background:'
    + 'linear-gradient(to right,' + stops.join(',') + ')"></span>'
    + '<span class="sw-ends">' + esc(String(lo)) + ' → ' + esc(String(hi))
    + (unit ? ' ' + esc(unit) : '') + '</span></div>';
}

const SCHEME = { dates: DATES, two: TWO, first: DATE_A, last: DATE_B };
const signed = v => String(v);      // the point mode's pixel read-out uses `decode`; there is none here
//: One layer per label date inside [from, to], plus their difference when there
//: are two. A date the product does not cover gets no button, rather than one
//: that draws nothing.
function datedLayers(opts) {
  const years = [...new Set(SCHEME.dates.map(d => d.year))]
    .filter(y => y >= opts.from && y <= opts.to);
  const common = { map: opts.map, res: '10 m', cover: opts.cover };
  const out = years.map(y => Object.assign({
    key: opts.key + String(y).slice(2), label: opts.label + ' ' + y, end: y,
    build: p => ({ image: opts.image(y, eeBox(p)), vis: opts.vis }),
    legend: () => swatchLegend(opts.classes),
    decode: v => (opts.classes[v] || [])[0] }, common));
  if (years.length === 2) out.push(Object.assign({
    key: opts.key + 'chg', label: opts.short + ' ' + years[0] + ' ≠ ' + years[1],
    end: years[1],
    build: p => {
      const box = eeBox(p);
      return { image: opts.image(years[0], box).neq(opts.image(years[1], box)).selfMask(),
               vis: { palette: ['#ff2d55'] } };
    },
    legend: () => swatchLegend([['the two years disagree', '#ff2d55']]),
    decode: v => v ? 'the two years disagree' : 'the two years agree' }, common));
  return out;
}
//: The two years a difference layer compares, pulled inside what it covers.
function clampYears(lo, hi) {
  return [SCHEME.first.year, SCHEME.last.year].map(y => Math.max(lo, Math.min(hi, y)));
}
const THIS_YEAR = new Date().getFullYear();
//: Hansen's `lossyear` window: the label's own years on to the end of the
//: vintage, or everything when there is no window to be inside.
const HANSEN_FROM = SCHEME.two ? Math.max(1, Math.min(24, SCHEME.first.year - 2000)) : 1;
const OB_YEARS = clampYears(2016, 2023);

//: `end` is the last year the dataset can answer for, and it is displayed. The
//: rule this establishes: nothing goes on screen without one.
const EE_PRESETS = {
  landcover: {
    name: 'land cover',
    ask: 'What is here, and did the class change?',
    layers: [
      ...datedLayers({ map: 'dynamic_world', key: 'dw', label: 'Dynamic World',
        short: 'Dynamic World', from: 2016, to: THIS_YEAR,
        cover: 'global, 2015–present', image: dwMode, classes: DW_CLASSES,
        vis: { min: 0, max: 8, palette: DW_PALETTE } }),
      { key: 'wc', map: 'worldcover', label: 'ESA WorldCover 2021 (v200)', end: 2021, res: '10 m',
        cover: 'global, 2020 & 2021 only',
        build: p => ({
          image: ee.ImageCollection('ESA/WorldCover/v200').first()
                   .select('Map').clip(eeBox(p)),
          vis: { min: 10, max: 100,
                 palette: WC_CLASSES.map(c => c[2]) } }),
        legend: () => swatchLegend(WC_CLASSES.map(c => [c[1], c[2]])),
        decode: v => (WC_CLASSES.find(c => c[0] === v) || [])[1] },
      // The one annual 10 m product that can answer for BOTH ends of the
      // question. Dynamic World is annual but has no Cropland class as such;
      // WorldCover has one and stops in 2021. The collection now runs to 2025
      // -- it stopped at 2023 when this app was written, which is exactly the
      // vintage trap the end-year rule exists to catch, in the other direction.
      ...datedLayers({ map: 'esri_landcover', key: 'esri', label: 'ESRI annual land cover',
        short: 'ESRI', from: 2017, to: 2025, cover: 'global, 2017–2025',
        image: esriLc, classes: ESRI_CLASSES, vis: ESRI_VIS })
    ]
  },
  forest: {
    name: 'forest loss',
    ask: 'Was the tree cover cleared, and when?',
    layers: [
      // The 2025 v1_13 vintage: `lossyear` runs to 25, which is the first
      // vintage that can see the far end of the label window at all.
      { key: 'hansen', map: 'forest', label: 'Hansen loss year', end: 2025, res: '30 m',
        cover: 'global, 2001–2025',
        build: p => {
          const ly = ee.Image(HANSEN_ASSET).select('lossyear').clip(eeBox(p));
          return { image: ly.updateMask(ly.gte(HANSEN_FROM)),
                   vis: { min: HANSEN_FROM, max: 25,
                          palette: ['#fef0d9', '#fdbb84', '#e34a33'] } };
        },
        legend: () => rampLegend(['#fef0d9', '#fdbb84', '#e34a33'], 2000 + HANSEN_FROM, 2025),
        decode: v => 'cleared in ' + (2000 + Math.round(v)) },
      // A 10 m forest/non-forest baseline for 2020, built for the EU
      // deforestation regulation and independent of Hansen's tree-cover
      // threshold: it excludes agricultural plantations, which is the one
      // distinction Hansen cannot make and which lands squarely on this
      // legend's Cropland / Nature line.
      { key: 'gfc2020', map: 'forest', label: 'JRC forest cover 2020 (V3)', end: 2020,
        res: '10 m', cover: 'global, 2020 only',
        build: p => ({
          image: ee.Image('JRC/GFC2020/V3').select('Map').clip(eeBox(p)),
          vis: { min: 0, max: 1, palette: ['#00000000', '#4d9221'] } }),
        legend: () => swatchLegend([['forest in 2020, EUDR definition', '#4d9221']]),
        decode: v => v ? 'forest in 2020 (EUDR definition)' : 'not forest' }
    ]
  },
  built: {
    name: 'built change',
    ask: 'Did something get built here between the two dates?',
    layers: [
      // GHSL's epochs are 2015 and 2020 against a 2018 -> 2024 question, so it
      // is labelled with the years it actually covers and is no longer the
      // headline. The Dynamic World built-probability difference is on the
      // right window and is the one to reach for.
      { key: 'dwbuilt', map: 'dynamic_world', twoDates: true, compares: [SCHEME.first.year, SCHEME.last.year], from: 2016,
        label: 'Dynamic World built probability, ' + SCHEME.last.year + ' − ' + SCHEME.first.year,
        end: SCHEME.last.year, res: '10 m', cover: 'global, 2015–present',
        build: p => {
          const box = eeBox(p);
          const d = dwBuiltProb(SCHEME.last.year, box)
            .subtract(dwBuiltProb(SCHEME.first.year, box));
          return { image: d.updateMask(d.abs().gt(0.15)),
                   vis: { min: -0.6, max: 0.6,
                          palette: ['#2166ac', '#f7f7f7', '#b2182b'] } };
        },
        legend: () => rampLegend(['#2166ac', '#f7f7f7', '#b2182b'],
                                 'less built', 'more built'),
        decode: v => signed(v, 3, 'built probability') },
      // 4 m, annual, and it answers the question this legend's Artificial
      // class actually asks -- "is there a building" -- rather than "is the
      // surface impervious". Regional, and the whole point of `cover` is that
      // an empty overlay outside the footprint reads as outside coverage
      // rather than as no buildings.
      { key: 'obtemporal', compares: OB_YEARS, from: 2016, map: 'built', twoDates: true,
        label: 'Open Buildings presence, ' + OB_YEARS[1] + ' − ' + OB_YEARS[0],
        end: OB_YEARS[1], res: '4 m',
        cover: 'Africa, S & SE Asia, Latin America & Caribbean ONLY — blank elsewhere means outside coverage, not "no buildings"',
        build: p => {
          const box = eeBox(p);
          const at = y => ee.ImageCollection('GOOGLE/Research/open-buildings-temporal/v1')
            .filterBounds(box).filter(ee.Filter.calendarRange(y, y, 'year'))
            .select('building_presence').mosaic().clip(box);
          const d = at(OB_YEARS[1]).subtract(at(OB_YEARS[0]));
          return { image: d.updateMask(d.abs().gt(0.2)),
                   vis: { min: -1, max: 1,
                          palette: ['#2166ac', '#f7f7f7', '#b2182b'] } };
        },
        legend: () => rampLegend(['#2166ac', '#f7f7f7', '#b2182b'],
                                 'building gone', 'building new'),
        decode: v => signed(v, 3, 'building presence') },
      { key: 'ghsl', map: 'built', twoDates: true, label: 'GHSL built surface, 2020 − 2015', end: 2020,
        res: '100 m',
        cover: 'global, 1975–2030 in 5-year epochs — but only to 2020 observed; 2025 and 2030 are extrapolated and are not used here',
        build: p => {
          const box = eeBox(p);
          const c = ee.ImageCollection('JRC/GHSL/P2023A/GHS_BUILT_S');
          const y15 = c.filter(ee.Filter.eq('system:index', '2015')).first()
            .select('built_surface');
          const y20 = c.filter(ee.Filter.eq('system:index', '2020')).first()
            .select('built_surface');
          const d = y20.subtract(y15).clip(box);
          return { image: d.updateMask(d.abs().gt(50)),
                   vis: { min: -2000, max: 2000,
                          palette: ['#2166ac', '#f7f7f7', '#b2182b'] } };
        },
        legend: () => rampLegend(['#2166ac', '#f7f7f7', '#b2182b'],
                                 '−2000', '+2000', 'm² / 100 m cell'),
        decode: v => signed(v, 0, 'm² per 100 m cell') }
    ]
  },
  terrain: {
    name: 'terrain & water',
    ask: 'Is this bare ground being read as built-up, or a wetland as a field?',
    layers: [
      // §AL-T: the "mountains" map error is a BARE GROUND error, not a slope
      // error — the misread rate falls with slope and rises 3.1x on WorldCover
      // bare. Both layers are here because both halves of that sentence are
      // worth seeing.
      { key: 'bare', map: 'terrain_water', label: 'WorldCover bare / sparse', end: 2021, res: '10 m',
        cover: 'global, 2021',
        build: p => {
          const wc = ee.ImageCollection('ESA/WorldCover/v200').first()
            .select('Map').clip(eeBox(p));
          return { image: wc.eq(60).selfMask(), vis: { palette: ['#b4b4b4'] } };
        },
        legend: () => swatchLegend([['bare / sparse vegetation', '#b4b4b4']]),
        decode: v => v ? 'bare / sparse' : 'not bare' },
      // GLO30 proper is deprecated in favour of this, and the batch builder was
      // already on it -- the overlay and the baked `slope_deg` were reading two
      // different assets.
      { key: 'slope', map: 'terrain_water', label: 'Copernicus DEM slope', end: 2021, res: '30 m',
        cover: 'global, 2019–2021 acquisition',
        build: p => {
          const box = eeBox(p);
          const dem = ee.ImageCollection('COPERNICUS/DEM/GLO30_2024_1')
            .select('DEM').mosaic().setDefaultProjection('EPSG:3857', null, 30);
          return { image: ee.Terrain.slope(dem).clip(box),
                   vis: { min: 0, max: 35,
                          palette: ['#ffffcc', '#a1dab4', '#41b6c4', '#225ea8'] } };
        },
        legend: () => rampLegend(['#ffffcc', '#a1dab4', '#41b6c4', '#225ea8'],
                                 0, 35, '°'),
        decode: v => v.toFixed(1) + '°' },
      { key: 'water', map: 'terrain_water', label: 'JRC surface-water occurrence', end: 2021,
        res: '30 m', cover: 'global, 1984–2021',
        build: p => {
          const occ = ee.Image('JRC/GSW1_4/GlobalSurfaceWater')
            .select('occurrence').clip(eeBox(p));
          return { image: occ.updateMask(occ.gt(5)),
                   vis: { min: 0, max: 100,
                          palette: ['#d0e8f2', '#3b8ede', '#08306b'] } };
        },
        legend: () => rampLegend(['#d0e8f2', '#3b8ede', '#08306b'], '5%', '100%',
                                 'of months'),
        decode: v => v.toFixed(0) + '% of months with water' }
    ]
  }
};

//: Pinned once, and quoted in the layer label. The v1_11 vintage stopped at 23.
const HANSEN_ASSET = 'UMD/hansen/global_forest_change_2025_v1_13';

// Only the maps this campaign chose, and no difference layer without two years
// to compare.
for (const [group, preset] of Object.entries(EE_PRESETS)) {
  preset.layers = preset.layers.filter(l => EVIDENCE.maps.includes(l.map)
    && !(l.twoDates && SCHEME.first.year === SCHEME.last.year)
    // ...nor one whose product has only one of the two, or starts later.
    && !(l.compares && (l.compares[0] === l.compares[1] || l.compares[0] < l.from)));
  if (!preset.layers.length) delete EE_PRESETS[group];
}
// js/layers.js is the point mode's file, loaded by map_app.html; it finds these where app.js leaves them.
Object.assign(window, { esc, eeBox, swatchLegend, rampLegend, loadScript, maplibregl });
const USER_LAYERS = (CFG.layers || []).filter(l => !l.basemap).map(l => window.userLayerSpec(l));

/** Every layer, flattened, so lookups by key stay simple. */
const EE_LAYERS = {};
for (const l of USER_LAYERS) EE_LAYERS[l.key] = l;
for (const [group, preset] of Object.entries(EE_PRESETS))
  for (const l of preset.layers) EE_LAYERS[l.key] = Object.assign({ group }, l);

// ───── PORT: Earth Engine: loader, sign-in, diagnosis, one overlay at a time, tile errors (app/js/app.js 5657-6166) ─────
function loadScript(src) {
  return new Promise((ok, bad) => {
    if (document.querySelector('script[src="' + src + '"]')) return ok();
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => ok();
    el.onerror = () => bad(new Error('could not load ' + src));
    document.head.appendChild(el);
  });
}

function eeNote(html) { $('ee-note').innerHTML = html; }

/** A visible trace of where sign-in got to. Without it "it does not work" is
 *  unactionable: not-configured, blocked popup, unregistered project and a
 *  missing Earth Engine account all look identical from the button. */
const EE_STEPS = [];
function eeStep(label, state, detail) {
  const at = EE_STEPS.findIndex(s => s.label === label);
  const row = { label, state, detail: detail || '' };
  if (at >= 0) EE_STEPS[at] = row; else EE_STEPS.push(row);
  const mark = { ok: '✓', bad: '✗', busy: '…' };
  eeNote(EE_STEPS.map(s =>
    '<div>' + (mark[s.state] || '·') + ' ' + esc(s.label)
    + (s.detail ? ' — <span style="color:var(--err)">' + esc(s.detail)
                + '</span>' : '') + '</div>').join(''));
}

/**
 * Load both libraries BEFORE anyone clicks.
 *
 * `ee.data.authenticateViaOauth` ends in `google.accounts.oauth2
 * .initTokenClient(...).requestAccessToken()`, which opens a popup — and a
 * browser only allows that inside a live user gesture. The SDK defers that call
 * behind its own async load of the Google Identity Services script unless
 * `window.default_gsi` is set, and the old code additionally awaited a 340 KB
 * SDK download inside the click handler. Both put the popup outside the gesture
 * on a cold or slow load.
 *
 * So: fetch both when the panel is opened, set `default_gsi`, and let the click
 * handler run straight through to `requestAccessToken()` with nothing awaited
 * in between.
 */
let eePrepared = null;
function eePrepare() {
  if (eePrepared) return eePrepared;
  eeStep('loading the sign-in library', 'busy');
  eePrepared = (async () => {
    await loadScript('https://accounts.google.com/gsi/client');
    eeStep('loading the sign-in library', 'ok');
    eeStep('loading the Earth Engine client', 'busy');
    await loadScript(EE_SDK);
    // Tells the SDK the sign-in library is already here, so it stops deferring
    // the popup behind its own loader.
    window.default_gsi = true;
    eeStep('loading the Earth Engine client', 'ok');
  })().catch(err => {
    eePrepared = null;
    eeStep('loading the Earth Engine client', 'bad',
           String(err && err.message || err));
    throw err;
  });
  return eePrepared;
}

/** Ask for a token. Silent when one can be refreshed, a popup when not.
 *
 *  Bounded, because the SDK calls NEITHER callback when the popup is dismissed
 *  or blocked — an unbounded promise here left the button disabled on
 *  "waiting…" forever, which is indistinguishable from a hang.
 */
function eeAuthorise(timeoutMs) {
  return new Promise((ok, bad) => {
    let settled = false;
    const done = fn => (arg) => { if (!settled) { settled = true; fn(arg); } };
    const timer = setTimeout(done(() => bad(new Error(
      'no answer from the Google sign-in window'))), timeoutMs || 90000);
    const finish = fn => arg => { clearTimeout(timer); done(fn)(arg); };
    try {
      ee.data.authenticateViaOauth(
        CFG.eeClientId,
        finish(ok),
        finish(err => bad(new Error(String(err && err.message || err)))),
        EE_SCOPES,
        undefined,   // no onImmediateFailed => the SDK falls back to the popup
        true         // suppressDefaultScopes: earthengine only, see note above
      );
    } catch (err) { finish(bad)(err); }
  });
}

/**
 * @param {{silent?: boolean}} opts  `silent` is the auto-connect path: a browser
 *   that has consented before gets its token back without a popup, and must not
 *   be shouted at with setup advice if it does not. A failure there leaves the
 *   button exactly where it was.
 */
async function eeSignIn(opts) {
  const silent = !!(opts && opts.silent === true);
  if (EE.loading) return;
  EE_STEPS.length = 0;
  eeReadFields();

  if (!CFG.eeClientId) {
    if (silent) return;
    eeStep('OAuth client id', 'bad', 'not set');
    eeShowSetup(true);
    eeNote($('ee-note').innerHTML + eeSetupHelp());
    $('ee-client').focus();
    return;
  }
  eeStep('OAuth client id', 'ok', '');
  if (!CFG.eeProject) {
    if (silent) return;
    // Stop here rather than warn. Without a project the SDK falls back to
    // `earthengine-legacy`, which means sign-in reports success and then every
    // layer fails -- the least legible failure this panel can produce.
    eeStep('Cloud project', 'bad', 'not set');
    eeNote($('ee-note').innerHTML
      + '<div style="margin-top:7px;line-height:1.45">Put the Cloud project '
      + 'that is registered for Earth Engine in the <b>project</b> box above — '
      + 'it is the one thing sign-in needs from you. Without it Google signs '
      + 'you in and every layer then fails, which is why this stops here.'
      + '</div>');
    $('ee-project').focus();
    return;
  }
  eeStep('Cloud project', 'ok', '');

  EE.loading = true;
  $('ee-signin').disabled = true;
  try {
    if (typeof ee !== 'undefined' && ee.data && ee.data.setAuthTokenRefresher)
      ee.data.setAuthTokenRefresher(null);
    await eePrepare();
    eeStep('Google sign-in — finish in the popup window', 'busy');
    await eeAuthorise();
    eeStep('Google sign-in — finish in the popup window', 'ok');
    eeStep('starting Earth Engine', 'busy');
    await eeInitialise(CFG.eeProject);
    eeOnConnected('oauth');
    eeStep('starting Earth Engine', 'ok');
    eeNote('Signed in. Interpret the imagery first, then use the reference '
      + 'layers below as supporting evidence.');
    clearTimeout(EE.timer);
    EE.timer = setTimeout(eeRefresh, EE_REFRESH_MS);
  } catch (err) {
    $('ee-signin').disabled = false;
    if (silent) {
      // The cached consent did not come back. That is a button press, not an
      // error page: say so once and stop.
      EE_STEPS.length = 0;
      eeNote('Earth Engine needs connecting again.');
      EE.loading = false;
      return;
    }
    const label = EE_STEPS.length ? EE_STEPS[EE_STEPS.length - 1].label : 'sign-in';
    eeStep(label, 'bad', String(err && err.message || err));
    // An origin that is not on the client id and a client id that is the wrong
    // type both need the boxes, so put them back on screen with the advice.
    if (/origin|no answer|invalid_client|redirect_uri/i.test(
          String(err && err.message || err)))
      eeShowSetup(true);
    eeNote($('ee-note').innerHTML + eeDiagnose(err));
  } finally {
    EE.loading = false;
  }
}

function eeSetupHelp() {
  return '<div style="margin-top:7px;line-height:1.45">This deployment has no '
    + '<b>OAuth client id</b> yet. One is made once and then shared by everyone '
    + 'who opens this page — ecologists never do this. In the Cloud project '
    + 'registered for Earth Engine: <b>APIs &amp; Services ▸ Credentials ▸ '
    + 'Create credentials ▸ OAuth client ID</b>, type <b>Web application</b> '
    + '(not Desktop), and add <code>' + esc(location.origin) + '</code> to '
    + '<b>Authorised JavaScript origins</b> — origin only, no path, no trailing '
    + 'slash. The two buttons above open that page and copy that origin.'
    + '<br><br>Paste the id into the box and this browser keeps it. To set it '
    + 'for everyone, put it in <code>config.js</code> as <code>eeClientId</code>'
    + ' — that file survives a redeploy of this one.</div>';
}

/** Where the client id is made, for the project that is actually configured. */
function eeConsoleUrl() {
  const base = 'https://console.cloud.google.com/apis/credentials';
  return CFG.eeProject
    ? base + '/oauthclient?project=' + encodeURIComponent(CFG.eeProject)
    : base;
}

async function eeRefresh() {
  if (!EE.ready) return;
  try {
    await eeAuthorise(30000);
    EE.timer = setTimeout(eeRefresh, EE_REFRESH_MS);
  } catch (err) {
    EE.ready = false;
    $('ee-signin').disabled = false;
    $('ee-signin').textContent = 'Sign in again';
    eeNote('The Earth Engine session expired. Sign in again to bring the '
      + 'reference layers back. Your saved labels are unaffected.');
  }
}

/** Turn the failures people actually hit into something actionable. */
function eeDiagnose(err) {
  const msg = String(err && err.message || err);
  const wrap = t => '<div style="margin-top:7px;line-height:1.45">' + t + '</div>';
  const originHelp = '<code>' + esc(location.origin) + '</code> has to be on '
    + 'the client id under <b>Authorised JavaScript origins</b> (origin only — '
    + 'no path, no trailing slash), and the client has to be type <b>Web '
    + 'application</b>, not Desktop.';
  // Silence has two causes and they are indistinguishable from here: the SDK
  // sets no error_callback on the GIS token client, so an unregistered origin
  // is reported by Google *inside the popup* ("Error 400: origin_mismatch") and
  // nothing comes back to this page -- exactly what a blocked popup looks like.
  // So name both, most-likely first for a client id that has never worked.
  if (/no answer/i.test(msg))
    return wrap('Two different faults look like this. If a window opened and '
      + 'said <b>Error 400: origin_mismatch</b>, or you never got as far as '
      + 'choosing an account: ' + originHelp + '<br><br>If no window appeared at '
      + 'all, the browser blocked the popup — allow popups for this site and '
      + 'press the button again.');
  if (/origin|idpiframe|redirect_uri|invalid_client|403/i.test(msg))
    return wrap('That reads like an origin problem: ' + originHelp);
  if (/popup|blocked|closed/i.test(msg))
    return wrap('Allow popups for this site and press the button again. If you '
      + 'never saw a window at all, the browser blocked it.');
  if (/project|permission|not.*registered|SERVICE_DISABLED|has not been used|404/i.test(msg))
    return wrap('Signed in, but the project is not usable: check <code>'
      + esc(CFG.eeProject || '(none set)') + '</code> is registered for Earth '
      + 'Engine and that <i>this Google account</i> has access to it. Every '
      + 'user needs their own Earth Engine registration — the client id does '
      + 'not grant it.');
  return wrap('The app works without Earth Engine; nothing else is affected.');
}

// ── one overlay at a time, scoped to the point ──────────────────────────────
// The mapid is minted per point, so the collection reductions run over a box
// (the loaded patch, a 7 km box round the selected cell, or the view: eeTarget)
// rather than over the globe at every tile. It is also re-minted when the
// point changes, which is why the layer is torn down rather than hidden.
const eeActive = { key: null, layerId: null, forPoint: null, gen: 0, slot: 0, retire: null };
// NEW (labeller): a V / B swap between the two members of a pair (dw18 <-> dw24, esri18 <-> esri24) used to remove the
// layer at once and mint the other from scratch, so every press blanked the overlay for a getMap round trip and a
// tile load. Now the new layer goes in the other slot over the old one, which is removed once the new tiles are in
// (`retire`), and a mint for the same layer and point is reused for EE_MINT_TTL_MS.
const eeMintCache = new Map();
const EE_MINT_TTL_MS = 20 * 60 * 1000;

function eeLayerId() { return eeActive.slot ? 'ee-active-2' : 'ee-active'; }
function eeRemove(id) {
  if (map && map.getLayer(id)) map.removeLayer(id);
  if (map && map.getSource(id)) map.removeSource(id);
}

function eeClearLayer() {
  eeRemove(eeLayerId());
  if (eeActive.retire) { eeRemove(eeActive.retire); eeActive.retire = null; }
  eeActive.layerId = null;
  eeActive.forPoint = null;
}

/** @param keep  a V / B swap: keep the current layer on screen until its replacement has tiles */
function eeSelectLayer(key, keep = false) {
  // Radio, not checkbox: two semi-transparent global rasters stacked on the
  // imagery is not two priors, it is a colour soup.
  eeActive.key = (eeActive.key === key) ? null : key;
  document.querySelectorAll('[data-ee]').forEach(b =>
    b.classList.toggle('on', b.dataset.ee === eeActive.key));
  if (keep && eeActive.key && map.getLayer(eeLayerId())) {
    if (eeActive.retire) eeRemove(eeActive.retire);
    eeActive.retire = eeLayerId();
    eeActive.forPoint = null;
  } else eeClearLayer();
  renderEELegend();
  // And the same argument one level up: a 70%-opaque global class raster over
  // a 0.5 m aerial survey is not two readings either. Picking a layer turns the
  // archive off, so the ground under it is the 10 m basemap it can actually be
  // compared against; clearing the last one hands the map back to the basemap.
  useMapSource(eeActive.key ? 'ee' : 'base');
  if (eeActive.key) eeShowLayer();
}

function eeShowLayer(point) {
  const key = eeActive.key;
  if (!key) return;
  const spec = EE_LAYERS[key];
  const p = point || eeTarget();
  if (!spec || !p || !map) return;
  if (spec.source) { showBrowserLayer(spec); return; }
  if (!EE.ready) {
    eeLayerNote('<b>' + esc(spec.label) + '</b> comes from Earth Engine. Connect it below to see this layer.');
    return;
  }
  if (eeActive.forPoint === p.id && map.getLayer(eeLayerId())) return;
  const gen = ++eeActive.gen;
  eeLayerNote('<span class="ld">…</span> Preparing ' + esc(spec.label)
    + ' for this sample');
  let built;
  try { built = spec.build(p); }
  catch (err) {
    eeLayerNote('Could not prepare ' + esc(spec.label) + ': '
      + esc(String(err && err.message || err)));
    return;
  }
  const { image, vis } = built;
  // getMap is the SDK's alias for getMapId and survives minification; the
  // callback carries `urlFormat`, which is already an {z}/{x}/{y} template.
  const cacheKey = key + '|' + p.id;
  const cached = eeMintCache.get(cacheKey);
  const minted = (m, failure) => {
    if (gen !== eeActive.gen) return;   // newer point asked
    if (m && m.urlFormat) eeMintCache.set(cacheKey, { url: m.urlFormat, at: Date.now() });
    if (!m || !m.urlFormat) {
      // An empty answer is NOT "no disturbance here". Say which it is -- and
      // "outside coverage" is the WRONG half of that for a permission denial,
      // which is a broken deployment affecting every point and every labeller.
      // Telling an interpreter to read a 403 as a coverage boundary is a fault
      // dressed as evidence, which is the thing this panel exists to prevent.
      eeLayerNote('<b>' + esc(spec.label) + '</b>: Earth Engine returned no '
        + 'tiles' + (failure ? ' — ' + esc(String(failure)) : '') + '. '
        + eeFailureAdvice(String(failure || '')));
      return;
    }
    const old = eeActive.retire;
    if (old) {
      // the swap: the new layer goes in the OTHER slot, on top of the old one, which goes once the new tiles are in
      eeActive.retire = null;
      eeActive.slot = old === 'ee-active' ? 1 : 0;
      eeRemove(eeLayerId());           // a third press can land here before the second one's old layer went
      // unless a later swap has made `old` the active layer again
      wbWhenLoaded(eeLayerId(), () => { if (eeActive.layerId !== old) eeRemove(old); });
    } else eeClearLayer();
    map.addSource(eeLayerId(), { type: 'raster', tiles: [m.urlFormat],
                                 tileSize: 256 });
    map.addLayer({ id: eeLayerId(), type: 'raster', source: eeLayerId(),
      layout: { visibility: eeHiddenBySpace() ? 'none' : 'visible' },   // Space may have been pressed while getMap was in flight
      paint: { 'raster-opacity': $('ee-opacity').value / 100, 'raster-fade-duration': 0 } }, ANCHOR_OVERLAY);
    eeActive.layerId = eeLayerId();
    eeActive.forPoint = p.id;
    eeActive.minted = p;
    eeActive.tiles = m.urlFormat;     // kept so a tile error can be read back
    eeLayerNote('');
  };
  if (cached && Date.now() - cached.at < EE_MINT_TTL_MS) { minted({ urlFormat: cached.url }, null); return; }
  image.getMap(vis, minted);
}

/** A layer the browser draws itself (app.js `showBrowserLayer`). It covers the whole map, so it is added once and left
 *  alone as the view moves. */
function showBrowserLayer(spec) {
  if (eeActive.forPoint === 'everywhere' && map.getLayer(eeLayerId())) return;
  const gen = ++eeActive.gen;
  Promise.resolve(spec.prepare ? spec.prepare() : null).then(() => {
    if (gen !== eeActive.gen || eeActive.key !== spec.key) return;
    eeClearLayer();
    map.addSource(eeLayerId(), spec.source());
    map.addLayer({ id: eeLayerId(), type: 'raster', source: eeLayerId(),
      layout: { visibility: eeHiddenBySpace() ? 'none' : 'visible' },
      paint: { 'raster-opacity': $('ee-opacity').value / 100 } }, ANCHOR_OVERLAY);
    eeActive.layerId = eeLayerId(); eeActive.forPoint = 'everywhere';
    eeLayerNote('');
  }).catch(err => {
    if (gen === eeActive.gen) eeLayerNote('<b>' + esc(spec.label) + '</b> could not be drawn: '
      + esc(String(err && err.message || err)));
  });
}

/** Provenance and legend for the active layer. Nothing goes on screen without
 *  its end year: a 2021 dataset asked about 2024 answers 2021. */
/** The × hides the box for the current layer only; the layer stays on, and
 *  choosing another layer shows its legend again. */
var legendDismissedFor = null;
function renderEELegend() {
  // the legend's Space state follows the ACTIVE layer, which can change while hidden (a paired V/B layer stays shown)
  document.documentElement.classList.toggle('layers-hidden', eeHiddenBySpace());
  $('ee-op-row').style.display = EE_LAYERS[eeActive.key] ? '' : 'none';
  if (!eeActive.key) eeLayerNote('');
  const el = $('ee-legend'), box = $('ee-legend-box');
  if (!el || !box) return;
  const spec = EE_LAYERS[eeActive.key];
  if (!spec) { el.innerHTML = ''; box.style.display = 'none';
    legendDismissedFor = null; return; }
  legendDismissedFor = legendDismissedFor === eeActive.key ? legendDismissedFor : null;
  $('ee-legend-title').textContent = spec.label;
  box.style.display = legendDismissedFor ? 'none' : '';
  el.innerHTML = '<div class="ee-prov">'
    + (spec.end ? 'ends <b>' + spec.end + '</b> · ' : '')
    + [spec.res, spec.cover].filter(Boolean).map(esc).join(' · ') + '</div>'
    + spec.legend()
    + (spec.end && spec.end < DATE_B.year
       ? '<div class="ee-stale">This stops before ' + esc(DATE_B.label)
         + '. Absence here is not evidence of stability after ' + spec.end + '.</div>'
       : '');
  syncLegendBox();
}

/** Bottom-align the legend box with the controls stack, which is top-anchored
 *  and changes height when its cards open or collapse. */
function syncLegendBox() {
  const box = $('ee-legend-box'), ctrl = $('ctrl-right'), m = map.getContainer();
  if (!box || !ctrl || !m) return;
  const gap = Math.max(m.getBoundingClientRect().bottom
    - ctrl.getBoundingClientRect().bottom, 8);
  box.style.bottom = gap + 'px';
}
function initLegendBox() {
  const close = $('ee-legend-close');
  if (close) close.addEventListener('click', () => {
    legendDismissedFor = eeActive.key;
    $('ee-legend-box').style.display = 'none';
  });
  const ctrl = $('ctrl-right');
  if (ctrl && window.ResizeObserver) new ResizeObserver(syncLegendBox).observe(ctrl);
  window.addEventListener('resize', syncLegendBox);
}

function eeLayerNote(html) {
  const el = $('ee-layer-note');
  if (el) { el.innerHTML = html; el.style.display = html ? '' : 'none'; }
}

/** Is this Earth Engine saying "nothing here", or "your deployment is broken"?
 *
 *  The two need opposite reactions and they arrive down the same channel. An
 *  interpreter told to treat a 403 as **outside coverage** has been handed a
 *  configuration fault as though it were a reading of the ground — and it will
 *  be every point, for every labeller, not this one.
 *
 *  `earthengine.maps.create` denied is the one that actually happened: a
 *  service account is created with NO roles, so the campaign account mints a
 *  token, computes fine, and is refused the moment it asks for map tiles.
 *
 *  `fallback` is what to say when it is neither, and the two callers need
 *  DIFFERENT defaults. A mint that returns nothing may genuinely be an empty
 *  result, so "outside coverage" is the honest reading. A tile that returns an
 *  HTTP error is never that -- it is the expression failing at render time, and
 *  calling it coverage would be the same lie one level down. */
function eeFailureAdvice(msg, fallback) {
  const m = String(msg || '');
  const denied = /permission|denied|forbidden|not authori|403|401|unauthenticated/i.test(m);
  const quota = /quota|rate limit|429|too many/i.test(m);
  if (denied)
    return '<b>This is a deployment problem, not evidence about this sample</b> — '
         + 'it will be the same everywhere, for everybody. The campaign’s '
         + 'Earth Engine service account needs <code>roles/serviceusage.'
         + 'serviceUsageConsumer</code> and an Earth Engine role on the '
         + 'project. If the message above names <code>earthengine.maps.create'
         + '</code> and <code>roles/earthengine.viewer</code> is already '
         + 'granted, grant <code>roles/earthengine.writer</code>: minting map '
         + 'tiles is a different permission from running a computation, and '
         + 'the account can have one without the other. Tell whoever set the '
         + 'campaign up; nothing you do here will change it. Everything except '
         + 'the overlays still works.';
  if (quota)
    return 'Earth Engine is rate-limiting this project. Wait and select the '
         + 'layer again — this is not evidence about this sample.';
  return fallback
      || 'Treat this as <b>outside coverage</b>, not as an absence of change.';
}

//: One message per selection, not one per tile: a failing layer fails in every
//: tile in the viewport at once.
let eeTileErr = { gen: -1, shown: false };

/** An Earth Engine overlay that mints and then draws nothing.
 *
 *  THE LAST SILENT FAILURE IN THIS PANEL, and the reason "I select a layer and
 *  it does not appear" had nothing on screen to go on. `getMapId` validates the
 *  *request*; most of what can go wrong in an Earth Engine expression goes
 *  wrong when a TILE is rendered — a band name that does not match, a filter
 *  that leaves the collection empty, a memory limit, an expired token. Those
 *  come back as an HTTP error per tile, which MapLibre reports on `map.on
 *  ('error')` and which this app was sending to `console.warn` and nowhere
 *  else. So the mint succeeded, the note was cleared, and the map stayed
 *  exactly as it was.
 *
 *  MapLibre's `AJAXError` carries `body`, and Earth Engine puts the real reason
 *  in it, so the interpreter gets the actual message rather than a status code.
 */
function eeTileError(e) {
  if (!e || e.sourceId !== eeLayerId() || !eeActive.key) return;
  if (eeTileErr.gen !== eeActive.gen) eeTileErr = { gen: eeActive.gen, shown: false };
  if (eeTileErr.shown) return;
  eeTileErr.shown = true;

  const err = e.error || {};
  const spec = EE_LAYERS[eeActive.key];
  let why = '';
  try {                                   // EE answers {"error":{"message":…}}
    const b = JSON.parse(err.body);
    why = (b && b.error && b.error.message) || '';
  } catch (x) { why = typeof err.body === 'string' ? err.body.slice(0, 300) : ''; }

  //: A tile that errored is the expression failing at RENDER time. It is never
  //: a coverage boundary, so that is not this caller's fallback.
  const TILE_FALLBACK = 'This is an error in the layer itself, not a blank '
    + 'area: do NOT read the empty map as "nothing here".';
  const hint = eeFailureAdvice(
    err.status === 429 ? 'quota'
      : (err.status === 401 || err.status === 403)
        ? 'permission denied ' + err.status : '',
    TILE_FALLBACK);
  const status = err.status;

  const say = msg => eeLayerNote(
    '<b>' + esc(spec ? spec.label : 'This layer') + '</b>: Earth Engine '
    + 'accepted the request and then refused the tiles'
    + (status ? ' (HTTP ' + esc(String(status)) + ')' : '') + '. '
    + (msg ? '<br><i>' + esc(msg) + '</i><br>' : '')
    + (msg ? eeFailureAdvice(msg, TILE_FALLBACK) : hint));
  say(why);
  // MapLibre loads raster tiles as images, so `body` is usually empty and the
  // status is all it can offer. Earth Engine puts the REAL reason in the
  // response -- a band name that did not match, an empty collection, a memory
  // limit -- and that is the difference between "something is wrong" and
  // knowing what. So fetch one tile directly and, if the fetch is allowed,
  // upgrade the message in place. Best effort: a CORS refusal changes nothing.
  if (!why) eeTileReason(eeActive.gen, say);
}

/** GET one tile of the active overlay and read Earth Engine's own message. */
function eeTileReason(gen, say) {
  if (!eeActive.tiles || !map) return;
  const z = Math.max(0, Math.min(Math.round(map.getZoom()), 20));
  const c = map.getCenter();
  const n = Math.pow(2, z);
  const rad = c.lat * Math.PI / 180;
  const url = eeActive.tiles
    .replace('{z}', z)
    .replace('{x}', Math.floor((c.lng + 180) / 360 * n))
    .replace('{y}', Math.floor(
      (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n));
  fetch(url).then(r => r.ok ? null : r.text()).then(text => {
    if (!text || gen !== eeActive.gen) return;
    let msg = text.slice(0, 300);
    try {
      const b = JSON.parse(text);
      msg = (b && b.error && b.error.message) || msg;
    } catch (x) { /* not JSON: show the first of it */ }
    say(msg);
  }).catch(() => {});
}

/** Sources cache tile URLs, so a session about to be re-authorised against a
 *  different project has to lose them or the old project's tiles stay up. */
function eeDropLayers() {
  eeActive.key = null;
  eeClearLayer();
  document.querySelectorAll('[data-ee]').forEach(b => b.classList.remove('on'));
  renderEELegend();
  // Re-authorising against a different project drops the layers from under the
  // interpreter, so the tracked source must stop claiming one is on the map.
  // Not when `useMapSource` is the caller -- it is mid-switch and about to set
  // the real answer itself.
  if (!mapSourceBusy && mapSource === 'ee') mapSource = 'base';
  yearLabel = null; updateYearNote();   // NEW (labeller): a V / B pill for a layer that is gone
}

/** Called from goTo: the overlay follows the point rather than being minted
 *  once over the globe. */
function eeOnPointChange(p) {
  if (!EE.ready || !eeActive.key) return;
  eeShowLayer(p);
}


// ───── PORT: initEE (app/js/app.js 6435-6538) ─────
function initEE() {
  eeLoadSaved();
  $('ee-project').value = CFG.eeProject || '';
  $('ee-client').value = CFG.eeClientId || '';
  $('ee-signin').addEventListener('click', () => {
    // Pinned to 'service' the button IS the campaign account and a press can
    // only mean "try again". Everywhere else it means "my own Google account"
    // -- including once the campaign account is already connected, which is
    // the only reason it is left enabled there.
    if ((eeMode() === 'service' || (CFG.localServer && eeMode() === 'auto')) && !EE.ready)
      return eeConnectService({ manual: true });
    eeSignIn();
  });

  // The preset buttons, built from EE_PRESETS so the panel cannot drift from
  // the layer table.
  const buttons = layers => layers.map(l =>
    '<button class="ee-layer" data-ee="' + esc(l.key) + '" title="'
    + esc([l.label, l.end && 'ends ' + l.end, l.res, l.cover].filter(Boolean).join(', '))
    + '">' + esc(l.label)
    + (l.end ? ' <span class="yr">→' + l.end + '</span>' : '') + '</button>').join('');
  $('ee-presets').innerHTML = Object.values(EE_PRESETS).map(preset =>
    '<div class="ee-group"><div class="ee-ask" title="' + esc(preset.ask) + '">'
    + esc(preset.name) + '</div>' + buttons(preset.layers) + '</div>').join('');
  $('user-layers').innerHTML = USER_LAYERS.length
    ? '<div class="ee-group"><div class="ee-ask">campaign layers</div>'
      + buttons(USER_LAYERS) + '</div>' : '';
  $('c-ee').style.display = EVIDENCE.maps.length || USER_LAYERS.length ? '' : 'none';
  document.querySelectorAll('[data-ee]').forEach(b =>
    b.addEventListener('click', () => eeSelectLayer(b.dataset.ee)));

  for (const id of ['ee-project', 'ee-client'])
    $(id).addEventListener('change', () => {
      const was = CFG.eeProject + '\n' + CFG.eeClientId;
      eeReadFields();
      // The project is baked into the session by `ee.initialize`; editing it
      // afterwards has to send you back through sign-in or the layers keep
      // answering for the old one.
      // Only an OAuth session: on the campaign account the project comes
      // from the broker and these boxes are a read-out, not the setting.
      if (EE.ready && EE.mode === 'oauth'
          && was !== CFG.eeProject + '\n' + CFG.eeClientId) {
        EE.ready = false;
        clearTimeout(EE.timer);
        eeDropLayers();
        $('ee-layers').style.display = 'none';
        $('ee-signin').disabled = false;
        $('ee-signin').textContent = 'Connect Earth Engine';
        eeNote('Project changed — connect again to reload the layers.');
      }
      // A client id typed just now still has to reach requestAccessToken()
      // inside the gesture of the *next* click, so warm the libraries here too.
      if (CFG.eeClientId) eePrepare();
    });
  $('ee-console').addEventListener('click', () => {
    eeReadFields();
    window.open(eeConsoleUrl(), '_blank', 'noopener');
  });
  $('ee-copy-origin').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.origin);
      eeNote('Copied <code>' + esc(location.origin) + '</code>. Paste it into '
        + '<b>Authorised JavaScript origins</b> on the client id.');
    } catch (e) {
      eeNote('This browser would not copy it. The origin is <code>'
        + esc(location.origin) + '</code>.');
    }
  });

  // Opening the panel is the signal that this user intends to sign in. Fetching
  // the two libraries now is what lets the click reach the popup inside its own
  // user gesture; doing it in the handler is what broke it.
  document.querySelector('[data-toggle="b-ee"]').addEventListener('click', () => {
    if ($('b-ee').style.display === 'none') return;
    if (CFG.eeClientId) eePrepare();
  });
  $('ee-opacity').addEventListener('input', e => {
    if (map && map.getLayer(eeLayerId()))
      map.setPaintProperty(eeLayerId(), 'raster-opacity', e.target.value / 100);
  });
  // Before the `off` return below: the checkbox has to be inert rather than
  // unwired in a deployment with no Earth Engine.

  // ── the campaign account ────────────────────────────────────────────────
  // Nothing is asked of the labeller and nothing waits for a click: a service
  // account needs no gesture, so the layers are simply there. A deployment
  // without one is left exactly where it was, with the button below.
  if (eeMode() === 'off') {
    $('ee-signin').style.display = 'none';
    eeNote('Earth Engine is switched off for this deployment. Everything but '
      + 'the live imagery chips works without it.');
    return;
  }
  if (eeServiceWanted())
    idle(() => { if (!EE.ready && !EE.loading) eeConnectService(); });

  // ── auto-connect ────────────────────────────────────────────────────────
  // The session re-authorises silently every 50 minutes anyway, so a person who
  // has already consented on this browser gains nothing from a button that
  // makes them consent again on every reload. Only when both the project and
  // the client id are already known: without them the click is the only place
  // that can ask for them.
  if (CFG.eeClientId && CFG.eeProject && eeSaved().connected) {
    eePrepare();
    idle(() => { if (!EE.ready && !EE.loading) eeSignIn({ silent: true }); });
  }
}


// ════════════════════════════════════════════════════════════════════════════
// NEW (labeller): the stack, the card chrome, the point, V / B
// ════════════════════════════════════════════════════════════════════════════

/** Every raster of the page, added to an empty style (App.tsx EMPTY_STYLE) below the `deck-floor` sentinel. deck.gl's
 *  ZarrLayer is given `beforeId: 'deck-floor'` and the other deck layers sit on top, so the order is: basemaps,
 *  `imagery-slot` (Wayback), `labels`, Earth Engine, [deck-floor], embeddings, deck's own layers. */
export const DECK_FLOOR = 'deck-floor';
/** The basemap shown on first paint: Esri World Imagery, which is what the deployed app opens on
 *  (`base-select`'s first, and so selected, option in app/label_app.html 219-224). */
export const DEFAULT_BASE = 'esri';
function addStack() {
  if (map.getLayer(DECK_FLOOR)) return;
  map.addLayer({ id: DECK_FLOOR, type: 'background', layout: { visibility: 'none' },
                 paint: { 'background-opacity': 0 } });
  for (const [k, b] of Object.entries(BASES)) {
    map.addSource('base-' + k, { type: 'raster', tiles: b.tiles, tileSize: 256,
                                 maxzoom: b.maxzoom, attribution: b.attribution });
    map.addLayer({ id: 'base-' + k, type: 'raster', source: 'base-' + k,
                   layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } }, DECK_FLOOR);
  }
  // The Wayback slot: declared with the rest, not reached for at insertion time (see ANCHOR_IMAGERY).
  map.addLayer({ id: ANCHOR_IMAGERY, type: 'background', layout: { visibility: 'none' },
                 paint: { 'background-opacity': 0 } }, DECK_FLOOR);
  map.addSource('labels', { type: 'raster', tiles: LABEL_TILES, tileSize: 256, maxzoom: 19 });
  map.addLayer({ id: 'labels', type: 'raster', source: 'labels',
                 layout: { visibility: 'none' } }, DECK_FLOOR);
  applyBase(DEFAULT_BASE);
}

/** Show one basemap: the `base-select` change handler's body, factored out so first paint and the picker
 *  are one code path. */
const S2C = { a: 's2c' + DATE_A.year, b: 's2c' + DATE_B.year };
const S2C_PAIR = TWO ? { [S2C.a]: S2C.b, [S2C.b]: S2C.a } : {};
function applyBase(v) {
  const base = v === 'esri-labels' ? 'esri' : v;
  // NEW (labeller): the other V / B year of Sentinel-2 cloudless is kept loaded at opacity 0, so V / B is an
  // opacity swap over tiles already in, not a layer switched on from nothing and faded in over the basemap.
  const partner = S2C_PAIR[base];
  for (const k of Object.keys(BASES)) {
    map.setLayoutProperty('base-' + k, 'visibility', k === base || k === partner ? 'visible' : 'none');
    map.setPaintProperty('base-' + k, 'raster-opacity', k === base ? 1 : 0);
  }
  map.setLayoutProperty('labels', 'visibility', !hidden && v === 'esri-labels' ? 'visible' : 'none');
}

/** CARDS_OPEN_BY_DEFAULT .. initChrome (app.js 8893-8921, theme part not ported). */
const CARDS_OPEN_BY_DEFAULT = new Set(['b-wayback', 'b-layers']);
function setCard(id, open) {
  const body = $(id);
  const head = document.querySelector('[data-toggle="' + id + '"]');
  body.style.display = open ? '' : 'none';
  head.querySelector('.caret').textContent = open ? '▾' : '▸';
  head.setAttribute('aria-expanded', open ? 'true' : 'false');
  try { localStorage.setItem('plotcall-map:card:' + id, open ? '1' : '0'); }
  catch (e) { /* private mode */ }
}
/** A laptop screen: the breakpoint of the COMPACT blocks in layers.css, control-panel.css and label.css. There the
 *  card's sections start folded (until the user opens one, which is then remembered as on a big screen). */
const COMPACT_MQ = '(max-width: 1480px), (max-height: 820px)';
function initChrome() {
  const compact = window.matchMedia?.(COMPACT_MQ).matches ?? false;
  document.querySelectorAll('#ctrl-right [data-toggle]').forEach(h => {
    const id = h.dataset.toggle;
    let saved = null;
    try { saved = localStorage.getItem('plotcall-map:card:' + id); } catch (e) { /* private mode */ }
    setCard(id, saved === null ? CARDS_OPEN_BY_DEFAULT.has(id) && !compact : saved === '1');
    h.addEventListener('click', () => setCard(id, $(id).style.display === 'none'));
  });
  const ids0 = [...document.querySelectorAll('#ctrl-right [data-toggle]')].map(h => h.dataset.toggle);
  $('btn-cards').textContent = ids0.some(id => $(id).style.display !== 'none') ? '⌃ Hide' : '⌄ Show';
  $('btn-cards').addEventListener('click', () => {
    const ids = [...document.querySelectorAll('#ctrl-right [data-toggle]')].map(h => h.dataset.toggle);
    const anyOpen = ids.some(id => $(id).style.display !== 'none');
    ids.forEach(id => setCard(id, !anyOpen));
    $('btn-cards').textContent = anyOpen ? '⌄ Show' : '⌃ Hide';
  });
}

// ── Space: hide everything but the imagery (the basemap and whatever V / B shows) ─────────────────────────────────────────────────
// NEW (labeller; the deployed app binds Space to no hide). The deck layers are hidden by App.tsx (`visible`
// props, so the embedding tiles stay loaded). Here ONE flag, `hidden`, is read by every place that shows
// something (applyBase, applyRelease, the Earth Engine getMap callback, `syncHidden`) and the DOM furniture
// (the Earth Engine legend) is hidden by an `html.layers-hidden`
// class in layers.css. Nothing is snapshotted: restoring re-derives what is shown from the CURRENT model
// (mapSource, wb.on, the active Earth Engine layer, the picker), so a switch made while hidden is honoured.
let hidden = false;
/** An Earth Engine layer with a 2018/2024 pair (Dynamic World, ESRI land cover) is a V/B view: Space leaves it
 *  on screen. Any other Earth Engine layer is an overlay and Space hides it. */
function eeHiddenBySpace() { return hidden && !!eeActive.key && !EE_YEAR_PAIR[eeActive.key]; }
function syncHidden() {
  if (!map) return;
  document.documentElement.classList.toggle('layers-hidden', eeHiddenBySpace());   // the legend goes with its layer
  // Wayback (single view or the 2018/2024 swipe) is the V/B imagery and is NOT hidden: V and B own it, Space does not.
  if (map.getLayer(eeLayerId()))
    map.setLayoutProperty(eeLayerId(), 'visibility', eeHiddenBySpace() ? 'none' : 'visible');
  bigSync();                                          // a model map is an overlay: Space hides it
  applyBase($('base-select').value);                  // place labels
  updateYearNote();
}
/** @param {boolean} on  hide (true) or restore (false); idempotent either way. */
function setLayersHidden(on) {
  if (hidden === !!on) return;
  hidden = !!on;
  syncHidden();
}

/** The basemap picker: initLayerControls (app.js 3078-3101), minus the batch overlays. */
function initLayerControls() {
  initLegendBox();
  // Built from EOX_YEARS rather than written out in the markup, so the year list
  // has one definition and the <select> cannot offer a year `BASES` has no
  // source for. The endpoints the campaign is about are marked, because nine
  // near-identical rows is a list you have to read rather than scan.
  const eox = $('base-eox');
  if (eox) eox.innerHTML = EOX_YEARS.map(y =>
    '<option value="s2c' + y + '">' + y
    + (y === DATE_A.year ? ' — ' + esc(DATE_A.label) : y === DATE_B.year ? ' — ' + esc(DATE_B.label)
       : y === EOX_PARTIAL_YEAR ? ' — partial coverage' : '')
    + '</option>').join('');
  $('base-user').innerHTML = USER_BASEMAPS.map(l => '<option value="' + esc(l.key) + '">' + esc(l.name) + '</option>').join('');
  if (!USER_BASEMAPS.length) $('base-user').remove();
  $('c-wayback').style.display = EVIDENCE.wayback ? '' : 'none';

  $('base-select').addEventListener('change', e => {
    const v = e.target.value;
    e.target.blur();   // a focused <select> is a typing field to keys.ts and would own Space (the other panels blur theirs)
    applyBase(v);
    // Picking a basemap is asking to SEE it, and both of the layers above it
    // are opaque enough to make this control look broken otherwise. Wayback
    // especially: it covers every basemap completely, so choosing the 2018
    // Sentinel-2 mosaic under it changes nothing on screen at all.
    useMapSource('base');
    updateYearNote();
  });
  // NEW (labeller): the embedding overlay's own checkbox (it is the labeller's, not the app's).
  $('ov-embed').addEventListener('change', e => host.embeddingVisible(e.target.checked));
  $('btn-year-a').addEventListener('click', () => showYear('a'));
  $('btn-year-b').addEventListener('click', () => showYear('b'));
  $('btn-year-b').style.display = TWO ? '' : 'none';
}

// ── V / B: the first and the second date in the active imagery source ─────────────────────────────────
// NEW (labeller), in the app's style: one source at a time, said out loud. What each source's pair is:
//   Wayback  -> a single view (swipe OFF) of the release snapped for that target;
//   EOX      -> Sentinel-2 cloudless of that year;
//   Earth Engine -> Dynamic World, ESRI land cover or a `per_date` layer of the campaign's own;
// and anything else says so rather than doing nothing (a key that does nothing reads as a broken key,
// which is the silence this app's header is about).
//: layer key -> { a, b }: the same product at the campaign's two dates. Built-in ones are `dw18` / `dw24`; a campaign's own
//: `per_date` layer is `user0_0` / `user0_1` (settings.js).
const EE_YEAR_PAIR = {};
if (TWO) {
  const yy = d => String(d.year).slice(2);
  const pairs = [...['dw', 'esri'].map(k => [k + yy(DATE_A), k + yy(DATE_B)]),
                 ...USER_LAYERS.filter(l => /_0$/.test(l.key)).map(l => [l.key, l.key.replace(/_0$/, '_1')])];
  for (const [a, b] of pairs) if (a !== b && EE_LAYERS[a] && EE_LAYERS[b]) EE_YEAR_PAIR[a] = EE_YEAR_PAIR[b] = { a, b };
}
let yearLabel = null;   // { year: 'a' | 'b', text } while a V/B view is on screen, else null

function baseName() {
  const sel = $('base-select');
  const t = sel.options[sel.selectedIndex].textContent.replace(/ — .*$/, '');
  return /^s2c\d{4}$/.test(sel.value) ? 'Sentinel-2 cloudless ' + t + ' (EOX)' : t;
}

/** What is on screen, in words, for the card and for the pill on the map. */
function describeScreen() {
  if (mapSource === 'wayback' && wb.on) {
    const r = wb.releases[wb.idx];
    const g = typeof sideGapsPublic === 'function' ? sideGapsPublic() : [];
    if (wbCmp.on) {
      const a = g.find(x => x.side === 'left'), b = g.find(x => x.side === 'right');
      return { text: 'Wayback swipe: ◀ ' + (a ? a.date + wbFmtGap(a.gap, a.targetYear) : '…') + ' ⇆ '
                     + (b ? b.date + wbFmtGap(b.gap, b.targetYear) : '…') + ' ▶' };
    }
    if (!r) return { text: 'Wayback' };
    const a = g.find(x => x.side === 'left');
    const cap = wbIso(wbMeta('a'));
    const target = wb.year === 'a' ? WB_TARGET_A : wb.year === 'b' ? WB_TARGET_B : null;
    const date = cap || r.date;
    return { text: 'Wayback ' + (cap ? 'capture ' + cap + ' (release ' + r.date + ')' : 'release ' + r.date)
                   + (target ? wbFmtGap(wbGapYears(date, target), target.slice(0, 4)) : (a ? wbFmtGap(a.gap, a.targetYear) : '')) };
  }
  if (mapSource === 'ee' && eeActive.key) {
    const spec = EE_LAYERS[eeActive.key];
    return { text: spec.label + (spec.end ? ' (ends ' + spec.end + ')' : '') };
  }
  const v = $('base-select').value;
  return { text: baseName() };
}

function updateYearNote() {
  const note = $('img-year'), pill = $('img-year-label');
  if (!note || !pill) return;
  const d = describeScreen();
  note.innerHTML = 'On screen: <b>' + esc(d.text) + '</b>';
  // The pill is the V/B answer ("which year am I looking at"), shown while the swipe's own two labels are not.
  const show = !!yearLabel && !(wbCmp.on && mapSource === 'wayback');
  if (yearLabel) yearLabel.text = (yearLabel.year === 'b' ? DATE_B : DATE_A).label + ' · ' + d.text;
  pill.style.display = show ? '' : 'none';
  pill.textContent = yearLabel ? yearLabel.text : '';
}

/** @return {Promise<string>} what to tell the labeller ('' = nothing needed). */
async function showYear(year) {
  if (!map) return '';
  let msg = '';
  if (mapSource === 'wayback' && wb.on) {
    const ok = await wb.showYear(year);
    if (!ok) msg = 'Could not load the Wayback releases.';
  } else if (mapSource === 'ee') {
    const pair = EE_YEAR_PAIR[eeActive.key];
    if (!pair) {
      msg = 'The active Earth Engine layer (' + EE_LAYERS[eeActive.key].label + ') is the same for every date.';
    } else if (!EE.ready && !EE_LAYERS[pair[year]].source) {
      msg = 'Earth Engine is not connected.';
    } else if (eeActive.key !== pair[year]) {
      eeSelectLayer(pair[year], true);
    }
  } else if (/^s2c\d{4}$/.test($('base-select').value) || !EVIDENCE.wayback) {
    const sel = $('base-select');
    if (!BASES[S2C[year]]) msg = 'There is no Sentinel-2 mosaic for ' + (year === 'b' ? DATE_B : DATE_A).label + ' (they run ' + EOX_YEARS[0] + '–' + EOX_YEARS[EOX_YEARS.length - 1] + ').';
    else if (sel.value !== S2C[year]) { sel.value = S2C[year]; sel.dispatchEvent(new Event('change')); }
  } else if (wb.setOn) {
    // the basemap has no year pair: V / B switch the archive on and show that year rather than refuse
    wb.setOn(true);
    // the switch's handler loads the release list first (async): wait for it, up to 15 s
    for (let i = 0; i < 150 && !wb.on; i++) await new Promise(r => setTimeout(r, 100));
    if (!wb.on) msg = 'Could not turn on the Wayback archive.';
    else if (!(await wb.showYear(year))) msg = 'Could not load the Wayback releases.';
  }
  if (msg) { host.toast(msg); return msg; }
  yearLabel = { year, text: '' };
  updateYearNote();
  return '';
}

/** A new selected point, or a new place to look at. The app's `flyToPoint` tail (2875-2881): the
 *  capture-date read-out and the archive's local filter follow the point, and so does the Earth Engine
 *  overlay (`eeOnPointChange`, called from goTo). The labeller does not recentre the map here. */
// ── NEW (labeller): model maps too large to read whole ─────────────────────────────────────────────────────
// Drawn tile by tile from the file by big-map.ts through its own protocol, just under `deck-floor`: above the basemaps,
// Wayback and Earth Engine, below everything deck draws. The controls are the app's Model maps panel.
const BIG = { maps: [], shown: new Set(), srcs: [], on: true, opacity: 0.8, opts: { filter: 'all', hi: [] },
              pt: null, seq: 0, abort: null, readText: '', proto: false };
let bigCb = null;
const bigActive = () => BIG.maps.filter(m => BIG.shown.has(m.name));
const bigTiles = m => [`bigmap://${m.id}/{z}/{x}/{y}?${optsQuery(BIG.opts)}`];
function bigReset() {
  Object.assign(BIG, { maps: [], shown: new Set(), srcs: [], on: true, pt: null, readText: '' });
}
function bigNotify() {
  if (!bigCb) return;
  bigCb(BIG.on ? bigActive() : [], BIG.maps.length ? { names: BIG.maps.map(m => m.name), shown: bigActive().map(m => m.name),
    on: BIG.on, opacity: BIG.opacity, readout: BIG.readText } : null);
}
function bigSync() {
  for (const id of BIG.srcs) if (map && map.getLayer(id)) {
    map.setLayoutProperty(id, 'visibility', BIG.on && !hidden ? 'visible' : 'none');
    map.setPaintProperty(id, 'raster-opacity', BIG.opacity);
  }
}
function bigRebuild() {
  for (const id of BIG.srcs) { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); }
  BIG.srcs = bigActive().map((m, i) => {
    const id = 'big-map-' + i;
    // 10 m data: past zoom 16 MapLibre enlarges the z16 tiles (nearest) and reads nothing more
    map.addSource(id, { type: 'raster', tiles: bigTiles(m), tileSize: 256, bounds: m.bounds, maxzoom: 16, attribution: esc(m.name) });
    map.addLayer({ id, type: 'raster', source: id, layout: { visibility: 'none' },
                   paint: { 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } }, DECK_FLOOR);
    return id;
  });
  bigSync(); bigReadout(); bigNotify();
}
function setBigMaps(all, opened) {
  if (!BIG.proto) { maplibregl.addProtocol('bigmap', bigMapProtocol); BIG.proto = true; }
  BIG.maps = all; BIG.on = true;
  for (const m of opened) BIG.shown.add(m.name);
  bigRebuild();
}
function setBigDisplay(o) {
  if (optsQuery(o) === optsQuery(BIG.opts)) return;
  BIG.opts = o;
  bigActive().forEach((m, i) => map.getSource(BIG.srcs[i])?.setTiles(bigTiles(m)));
}
function setBigView(v) {
  if (v.opacity != null) BIG.opacity = v.opacity;
  if (v.on != null) BIG.on = v.on;
  if (v.show) { if (v.show[1]) BIG.shown.add(v.show[0]); else BIG.shown.delete(v.show[0]); bigRebuild(); return; }
  bigSync(); bigReadout(); bigNotify();
}
async function bigReadout() {
  const act = BIG.on ? bigActive() : [], seq = ++BIG.seq;
  if (BIG.abort) BIG.abort.abort();                      // a new click cancels the last one's reads
  let text = '';
  if (act.length && BIG.pt) {
    const ac = BIG.abort = new AbortController();
    try {
      const got = await Promise.all(act.map(async m => {
        const v = await bigMapValue(m.id, BIG.pt.lon, BIG.pt.lat, ac.signal);
        return v ? (act.length > 1 ? m.name + ': ' : '') + v.label : '';
      }));
      text = 'At the selected cell: ' + (got.filter(Boolean).join('; ') || 'outside the map');
    } catch { /* cancelled, or the read failed: the map itself says why */ }
  }
  if (seq !== BIG.seq || text === BIG.readText) return;
  BIG.readText = text;
  bigNotify();
}

/** NEW (labeller): the loaded patch, as an Earth Engine box covering all of it (`setEeArea`); null = none. */
let eeArea = null;
/** Where the overlay is computed: the patch while the view is on it; else the selected point while it is in view;
 *  else the view itself (its size, 7-25 km). The box used to be 7 km round the last click, or the view's centre with
 *  nothing selected, and nothing moved it when a patch was loaded: a patch (9-17 km) was never wholly covered, and the
 *  layer stayed wherever the last click had been, often another patch. */
function eeTarget() {
  const c = map.getCenter();
  if (eeArea && eeInside(eeArea, c.lng, c.lat, 1)) return eeArea;
  if (eePoint && map.getBounds().contains([eePoint.lon, eePoint.lat])) return eePoint;
  const b = map.getBounds();
  const wKm = (b.getEast() - b.getWest()) * 111.320 * Math.cos(c.lat * Math.PI / 180), hKm = (b.getNorth() - b.getSouth()) * 110.574;
  const km = Math.min(25, Math.max(7, Math.max(wKm, hKm) * 1.2));
  return { id: 'view:' + c.lng.toFixed(3) + ',' + c.lat.toFixed(3) + ':' + km.toFixed(0), lon: c.lng, lat: c.lat, box_km: km };
}
/** Re-mint the overlay if what it should cover has moved: kept while the minted box is at least as large as the
 *  target's and the target's centre is in its central 60% (each mint is a round trip and re-requests the tiles). */
function eeFollow() {
  if (!EE.ready || !eeActive.key || !map || EE_LAYERS[eeActive.key].source) return;
  const t = eeTarget(), m = eeActive.minted;
  if (m && eeActive.forPoint && map.getLayer(eeLayerId())
      && (m.id === t.id || (eeBoxKm(m) >= eeBoxKm(t) && eeInside(m, t.lon, t.lat, 0.6)))) return;
  eeShowLayer(t);
}
/** The loaded patch's extent ({lon, lat, km}: centre and side), or null when none is loaded. */
function setEeArea(a) {
  eeArea = a ? { id: 'area:' + a.lon.toFixed(4) + ',' + a.lat.toFixed(4) + ':' + a.km.toFixed(1), lon: a.lon, lat: a.lat, box_km: a.km } : null;
  eeFollow();
}

function setPoint(p) {
  if (!p) return;
  BIG.pt = { lon: p.lon, lat: p.lat };
  bigReadout();
  wb.pt = { lng: p.lon, lat: p.lat };
  wb.clickPt = null;
  if ($('wb-click')) $('wb-click').style.display = 'none';
  if (wb.onPointChange) wb.onPointChange();
  eeOnPointChangeLoose({ id: p.lon.toFixed(4) + ',' + p.lat.toFixed(4), lon: p.lon, lat: p.lat, cell_km: p.cellKm || 5 });
}

/** NEW: the app mints the Earth Engine overlay per batch point. A labeller clicking around inside a few
 *  km of one place must not re-mint on every click (each mint is a round trip and the tiles are
 *  re-requested): keep the layer while the point is inside the central 60% of the box it was minted for. */
function eeOnPointChangeLoose(p) {
  eePoint = p;
  eeFollow();
}

export type BigMeta = {
  names: string[]; shown: string[]; on: boolean; opacity: number;
  /** the class at the selected cell, '' when none */
  readout: string;
};
export type ImageryApi = {
  setPoint: (p: { lon: number; lat: number; cellKm?: number } | null) => void;
  /** The loaded patch's centre and side (km): the Earth Engine overlay covers all of it while the view is on it. */
  setEeArea: (a: { lon: number; lat: number; km: number } | null) => void;
  showYear: (side: 'a' | 'b') => Promise<string>;
  /** imagery_a / imagery_b for a saved label: the capture notes of the imagery on screen (app.js 1483). */
  captureNotes: () => { a: string; b: string };
  /** The large model maps open now (big-map.ts), and the ones just opened, which are switched on. */
  setBigMaps: (all: import("./big-map.js").BigMap[], opened: import("./big-map.js").BigMap[]) => void;
  /** Called with the large maps drawn now, and with their controls' state (null = none open), now and on every change. */
  onBigMaps: (cb: (maps: import("./big-map.js").BigMap[], meta: BigMeta | null) => void) => void;
  /** The Display panel's filter and highlighted classes. */
  setBigDisplay: (o: import("./big-map.js").BigOpts) => void;
  setBigView: (v: { on?: boolean; show?: [string, boolean]; opacity?: number }) => void;
  /** Space: hide (true) or restore (false) everything in the map style / DOM except the basemap imagery. */
  setHidden: (on: boolean) => void;
  /** For the Playwright test: the module's own state, read-only by convention. */
  debug: () => unknown;
};

export async function mountImagery(m, h): Promise<ImageryApi> {
  map = m; host = h;
  // React StrictMode mounts the map twice in development: whatever a first mount left behind (the
  // swipe's second map, an open archive, a layer id) belongs to a map that is gone.
  wb.on = false; wb.loaded = false; wb.idx = 0; wb.year = null; wb.metaA = wb.metaB = wb.metaAFor = wb.metaBFor = null;
  for (const sl of WB_SLOTS) sl.url = null; wbFront = 0; wbSwapGen++;
  wbCmp.map = null; wbCmp.els = null; wbCmp.on = false; wbCmp.everSet = false;
  mapSource = 'base'; mapSourceBusy = false; yearLabel = null; hidden = false; document.documentElement.classList.remove('layers-hidden');
  eeActive.key = null; eeActive.layerId = null; eeActive.forPoint = null; eeActive.minted = null; eeActive.slot = 0; eeActive.retire = null; eeMintCache.clear();
  EE.ready = false; EE.loading = false;
  const root = document.createElement('div');
  root.id = 'labeller-layers';
  root.innerHTML = CARD_HTML;
  map.getContainer().appendChild(root);
  const pill = document.createElement('div');
  pill.id = 'img-year-label'; pill.className = 'wb-swipe-label'; pill.style.display = 'none';
  pill.setAttribute('role', 'status'); pill.setAttribute('data-testid', 'img-year-label');
  map.getContainer().appendChild(pill);
  // A `console.warn` is not a report. Earth Engine's tile failures in particular were arriving here and
  // going nowhere -- see `eeTileError` (app.js 2699-2702).
  map.on('error', e => {
    console.warn('map', e && e.error);
    try { eeTileError(e); } catch (err) { /* never break the map */ }
  });
  addStack();
  initChrome();
  initLayerControls();
  initWayback();
  initEE();
  map.on('moveend', () => eeFollow());     // the overlay follows the view (eeTarget): re-minted only off its box
  bigReset();
  updateYearNote();
  if (EVIDENCE.wayback) idle(() => { if (wb.warm) wb.warm(); });
  return {
    setPoint, setEeArea, showYear, setHidden: setLayersHidden, setBigMaps, setBigDisplay, setBigView,
    onBigMaps: (cb) => { bigCb = cb; bigNotify(); },
    // b only while the swipe is on: with one picture on screen there is no second imagery to record
    captureNotes: () => ({ a: wbCaptureNote('a'), b: wbCmp.on ? wbCaptureNote('b') : '' }),
    debug: () => ({ mapSource, wbYear: wb.year, wbOn: wb.on, wbCmpOn: wbCmp.on, wbIdx: wb.idx, wbIdxB: wbCmp.idxB,
                    release: wb.releases[wb.idx]?.date, releaseB: wb.releases[wbCmp.idxB]?.date,
                    ee: { ready: EE.ready, key: eeActive.key, layer: eeActive.layerId, minted: eeActive.minted ? { id: eeActive.minted.id, lon: eeActive.minted.lon, lat: eeActive.minted.lat, km: eeBoxKm(eeActive.minted) } : null },
                    base: $('base-select').value, hidden, yearLabel: yearLabel && yearLabel.text }),
  };
}
