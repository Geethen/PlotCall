// Esri Wayback: finding, dating and comparing archive images.
// src/plotcall/build_batch_wayback.py repeats part of this in Python; the two
// must agree (tests/test_wayback_bake.py).
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ════════════════════════════════════════════════════════════════════════════
// Esri Wayback — the instrument this whole task runs on
//
// The label is a 2018 -> 2024 transition, so the interpreter needs two dated
// looks at the same ground. Wayback is the only free global archive of
// sub-metre imagery with dates attached.
//
// Adapted from the DIST-ALERT inspector (Geethen_forests/inspector), which in
// turn follows GeoLibre's maplibre-esri-wayback / vannizhang's wayback-core:
//   * config:  waybackconfig.json -> { <releaseNum>: { itemURL, itemTitle } }
//   * itemURL is already an XYZ {level}/{row}/{col} WMTS template.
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

//: The two dates the label is about. Mid-year, because a release or a capture
//: is a point in time and "2018" as a target should not favour January.
const WB_TARGET_A = SCHEME.first.date;
const WB_TARGET_B = SCHEME.last.date;

//: Past this the difference between the two pictures could be the gap rather
//: than the change, which is exactly what the `imagery date gap` flag records.
const WB_GAP_WARN_YR = 1.5;

const wb = {
  releases: [], view: [], idx: 0, loaded: false, on: false,
  localOnly: false,
  pt: null,          // the point being labelled — what the record describes
  clickPt: null,     // wherever the interpreter last clicked, for inspection
  metaA: null, metaB: null, onPointChange: null
};
const wbCmp = { map: null, on: false, idxB: 0, f: 0.5, els: null, onResize: null,
                everSet: false };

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
  const m = side === 'a' ? wb.metaA : wb.metaB;
  const r = side === 'a' ? wb.releases[wb.idx] : wb.releases[wbCmp.idxB];
  // Side B is picked in advance but only seen while the swipe is on.
  if (!wb.on || !r || (side === 'b' && !wbCmp.on)) return '';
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

// ── capture dates ahead of the interpreter ──────────────────────────────────
// The old releases take 10-60 s a query on Esri's side, so the only way the
// date is on screen when a point opens is to have asked before it opened.
// Two halves:
//   * BAKED: build_batch_wayback.py writes the answers for each expert's first
//     few points into the batch (`point.wayback`), and `wbSeedBaked` loads
//     them into the same caches a live lookup fills. Nothing is requested.
//   * LOOK-AHEAD: for the next few outstanding points, the same walk the point
//     change does -- the local releases, then `wbBestRelease` towards both
//     targets -- at low priority, one point at a time.
const WB_BAKE_VERSION = 'wbm1';
const WB_PREFETCH_AHEAD = 3;
const wbPrefetched = new Set();         // point ids already walked
let wbPrefetchList = [];
let wbPrefetchRunning = false;

/** Load a batch's baked capture dates into the live caches.
 *
 *  Only a bake of THIS recipe: same version, same band (the metadata zoom) and
 *  the same tilemap zoom. A bake of another recipe is ignored rather than
 *  half-trusted; the live path fills in. */
function wbSeedBaked(points) {
  let n = 0;
  for (const p of points || []) {
    const b = p.wayback;
    if (!b || b.v !== WB_BAKE_VERSION) continue;
    const pt = { lng: p.lon, lat: p.lat };
    if (b.z === wbMetaZoom() && b.meta) {
      for (const num of Object.keys(b.meta)) {
        const key = wbMetaKey({ num: Number(num) }, pt);
        if (!(key in wbMetaCache)) { wbMetaCache[key] = b.meta[num]; n++; }
      }
    }
    if (b.local_z === WB_LOCAL_Z && b.local_hops === WB_LOCAL_HOPS
        && Array.isArray(b.local)) {
      const k = wbLocalKey(pt).key;
      if (!wbLocalCache[k]) wbLocalCache[k] = new Set(b.local.map(Number));
    }
  }
  return n;
}

/** Everything the point change will ask for at `p`, asked now, at low priority. */
async function wbPrefetchPoint(p) {
  const pt = { lng: p.lon, lat: p.lat };
  const sig = wbPrefetchCtl.signal;
  let view = wb.releases.map((_, i) => i);
  if (wb.localOnly) {
    let nums = null;
    try { nums = await wbLocalReleases(pt, sig); } catch (err) { nums = null; }
    if (nums && nums.size)
      view = view.filter(i => nums.has(wb.releases[i].num));
  }
  if (sig.aborted) return;
  const alive = () => !sig.aborted;
  await Promise.all([WB_TARGET_A, WB_TARGET_B].map(t =>
    wbBestRelease(view, t, pt, { low: true }, alive)));
}

/** Point the look-ahead at `points` (the next outstanding ones, in order).
 *  Replaces the list rather than appending: a point the interpreter skipped
 *  past is no longer worth asking about. One point at a time, so the
 *  look-ahead never holds more than one point's probes in the queue. */
function wbPrefetchQueue(points) {
  if (!wb.loaded || !wb.on) return;
  wbPrefetchList = points.filter(p => !wbPrefetched.has(p.id));
  if (!wbPrefetchRunning) wbPrefetchRun();
}

async function wbPrefetchRun() {
  wbPrefetchRunning = true;
  try {
    while (wbPrefetchList.length) {
      const p = wbPrefetchList.shift();
      if (wbPrefetched.has(p.id)) continue;
      wbPrefetched.add(p.id);
      try { await wbPrefetchPoint(p); } catch (err) { /* the live path covers it */ }
    }
  } finally { wbPrefetchRunning = false; }
}

/** A new batch: the old look-ahead is for points that are no longer here. */
function wbPrefetchReset() {
  wbPrefetchCtl.abort();
  wbPrefetchCtl = new AbortController();
  for (const k of Object.keys(wbMetaInflight))
    if (!wbMetaInflight[k].ctx.fg) delete wbMetaInflight[k];
  wbPrefetchList = [];
  wbPrefetched.clear();
}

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

  function applyRelease() {
    const r = wb.releases[wb.idx];
    if (!r) return;
    const src = map.getSource(WB_SOURCE);
    if (src && src.setTiles) {
      src.setTiles([r.tileUrl]);   // in-place retile: no flicker, marker untouched
    } else {
      map.addSource(WB_SOURCE, { type: 'raster', tiles: [r.tileUrl], tileSize: 256,
        maxzoom: 23, attribution: 'Esri World Imagery Wayback' });
      // ANCHOR_IMAGERY, not ANCHOR_OVERLAY: the archive is the basemap and
      // belongs under every overlay whichever was turned on first.
      map.addLayer({ id: WB_LAYER, type: 'raster', source: WB_SOURCE,
        paint: { 'raster-opacity': opacity.value / 100 } }, ANCHOR_IMAGERY);
    }
    map.setLayoutProperty(WB_LAYER, 'visibility', wb.on ? 'visible' : 'none');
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
      const [a, bm] = await Promise.all([
        side(wb.releases[wb.idx]),
        wbCmp.on ? side(wb.releases[wbCmp.idxB]) : Promise.resolve(null)
      ]);
      if (gen !== wbMetaGen) return;
      wb.metaA = a;
      wb.metaB = wbCmp.on ? bm : null;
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
        if (!cur.flags.has('imagery_gap')) toggleFlag('imagery_gap');
      });
      updateSwipeLabels();
    } catch (err) {
      // An abort is this function being superseded, not a failure to report.
      if (gen === wbMetaGen && err.name !== 'AbortError')
        metaEl.innerHTML = 'Capture-date lookup failed (' + esc(err.message) + ').';
    }
  }
  wb.refreshMeta = queueWbMeta;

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
      + (SCHEME.two ? ' — the difference could be the gap rather than the change. '
                    : ' — the ground may have changed since. ')
      + (!FLAGS.some(f => f.key === 'imagery_gap') ? '</div>' : '<button id="wb-flag-gap" style="border:none;'
      + 'background:var(--warnbg);border-radius:999px;padding:2px 10px;cursor:pointer;'
      + 'font-size:10.5px;font-weight:450;color:var(--warn)">flag it</button></div>');
  }

  /** Per side: the date actually on screen (capture where known, release
   *  otherwise) and its signed distance from that side's target. */
  function sideGaps() {
    const out = [];
    const one = (side, relIdx, meta, target, label) => {
      const r = wb.releases[relIdx];
      if (!r) return;
      const cap = wbIso(meta);
      const iso = cap || r.date;
      out.push({ side: label, date: iso, gap: wbGapYears(iso, target),
                 targetYear: target.slice(0, 4), exact: !!cap });
    };
    one('a', wb.idx, wb.metaA, WB_TARGET_A, 'left');
    if (wbCmp.on) one('b', wbCmp.idxB, wb.metaB, WB_TARGET_B, 'right');
    return out;
  }

  let wbLocalAbort = null;
  async function applyLocalFilter() {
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
    if (!wbCmp.on || !wbCmp.els) return;
    const gaps = sideGaps();
    const a = gaps.find(g => g.side === 'left'), b = gaps.find(g => g.side === 'right');
    wbCmp.els.la.textContent = '◀ ' + (a ? a.date + wbFmtGap(a.gap, a.targetYear) : '');
    wbCmp.els.lb.textContent = (b ? b.date + wbFmtGap(b.gap, b.targetYear) : '') + ' ▶';
  }

  function ensureCompare() {
    if (wbCmp.map) { showCompare(true); return; }
    const mapEl = $('map');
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
    wbCmp.map.setPadding(mapPad());
    wbCmp.map.on('load', () => {
      const r = wb.releases[wbCmp.idxB];
      wbCmp.map.addSource('wayback-b', { type: 'raster',
        tiles: [r ? r.tileUrl : ''], tileSize: 256, maxzoom: 23 });
      wbCmp.map.addLayer({ id: 'wayback-b', type: 'raster', source: 'wayback-b',
        paint: { 'raster-opacity': opacity.value / 100 } });
      // Mirror the point, footprint and scale square: the B side has to be
      // locatable on its own, or the swipe is two unrelated pictures.
      wbCmp.map.addSource('footprint', { type: 'geojson', data: GEO.footprint });
      wbCmp.map.addLayer({ id: 'footprint', type: 'line', source: 'footprint',
        paint: { 'line-color': '#ffd43b', 'line-width': 1.6,
                 'line-dasharray': [3, 2], 'line-opacity': 0.95 } });
      wbCmp.map.addSource('scalebox', { type: 'geojson', data: GEO.scalebox });
      wbCmp.map.addLayer({ id: 'scalebox', type: 'line', source: 'scalebox',
        paint: { 'line-color': '#ffffff', 'line-width': 1.4, 'line-opacity': 0.9 } });
      // The cell, which this map did not draw at all: the B side of a swipe
      // is where a change call is actually made, and it was the one view with
      // no unit on it.
      wbCmp.map.addSource('cell', { type: 'geojson', data: GEO.cell });
      wbCmp.map.addLayer({ id: 'cell', type: 'line', source: 'cell',
        paint: { 'line-color': '#ffd43b', 'line-width': 2,
                 'line-opacity': 0.95 } });
      wbCmp.map.addSource('here', { type: 'geojson', data: GEO.here });
      wbCmp.map.addLayer({ id: 'here-halo', type: 'circle', source: 'here',
        paint: { 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)',
                 'circle-stroke-width': 2,
                 'circle-stroke-color': '#ff2d55',
                 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'],
                                           15, 0.9, 17, 0] } });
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
    $('flicker-hint').style.display = '';
  }

  /** Hidden, not destroyed. `remove()` threw away a whole MapLibre instance and
   *  its tile cache, so un-ticking and re-ticking the box re-downloaded every
   *  tile on the B side — and un-ticking is how you look at the A side alone. */
  function showCompare(on) {
    if (!wbCmp.els) return;
    for (const el of Object.values(wbCmp.els)) el.style.display = on ? '' : 'none';
    $('flicker-hint').style.display = on ? '' : 'none';
    if (on && wbCmp.map) { wbCmpSync(); wbCmp.map.resize(); }
  }

  // ── wiring ────────────────────────────────────────────────────────────────
  onBox.addEventListener('change', async () => {
    if (onBox.checked) {
      const ok = await ensureLoaded();
      if (!ok) return;
      wb.on = true;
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
      await wbSnapToTargets();
      if (localBox.checked) {
        await applyLocalFilter();
        if (wb.on && wb.localOnly) await wbSnapToTargets();
      }
      // Start on the points still to come only now, behind this one.
      if (wb.on && S.batch) wbPrefetchQueue(nextOutstandingPoints(WB_PREFETCH_AHEAD));
    } else {
      wb.on = false;
      if (map.getLayer(WB_LAYER))
        map.setLayoutProperty(WB_LAYER, 'visibility', 'none');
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

  sel.addEventListener('change', () => { wb.idx = Number(sel.value); applyRelease(); });
  prev.addEventListener('click', () => {
    const p = viewPos(wb.idx);
    if (p < wb.view.length - 1) { wb.idx = wb.view[p + 1]; applyRelease(); }
  });
  next_.addEventListener('click', () => {
    const p = viewPos(wb.idx);
    if (p > 0) { wb.idx = wb.view[p - 1]; applyRelease(); }
  });
  selB.addEventListener('change', () => {
    wbCmp.idxB = Number(selB.value); applyReleaseB();
  });
  prevB.addEventListener('click', () => {
    const p = viewPos(wbCmp.idxB);
    if (p < wb.view.length - 1) { wbCmp.idxB = wb.view[p + 1]; applyReleaseB(); }
  });
  nextB.addEventListener('click', () => {
    const p = viewPos(wbCmp.idxB);
    if (p > 0) { wbCmp.idxB = wb.view[p - 1]; applyReleaseB(); }
  });
  opacity.addEventListener('input', () => {
    if (map.getLayer(WB_LAYER))
      map.setPaintProperty(WB_LAYER, 'raster-opacity', opacity.value / 100);
    if (wbCmp.map && wbCmp.map.getLayer('wayback-b'))
      wbCmp.map.setPaintProperty('wayback-b', 'raster-opacity', opacity.value / 100);
  });
  localBox.addEventListener('change', applyLocalFilter);

  cmpBox.addEventListener('change', () => {
    if (cmpBox.checked) {
      wbCmp.on = true;
      rowB.style.display = 'flex';
      if (!wbCmp.everSet) {
        wbCmp.idxB = wbNearestRelease(WB_TARGET_B); wbCmp.everSet = true;
      }
      fillSelect(selB, wbCmp.idxB);
      ensureCompare();
      applyReleaseB();
    } else {
      wbCmp.on = false; rowB.style.display = 'none';
      showCompare(false); queueWbMeta();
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
    if (!wb.loaded) { const ok = await ensureLoaded(); if (!ok) return; }
    wbCmp.everSet = true;
    if (SCHEME.two && !cmpBox.checked) { cmpBox.checked = true; cmpBox.dispatchEvent(new Event('change')); }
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
      if (wbCmp.everSet) { wbPickTargets(); wbSnapRefine(); }
      else queueWbMeta();
      return;
    }
    queueWbMeta();
    // A new point is a new place: the release that was nearest 2018's imagery
    // there may be serving 2011 here. Same two passes as the turn-on -- pick by
    // release date immediately so the new point has its endpoints at once, then
    // find out which releases actually hold imagery HERE (a new answer at every
    // point, and a few seconds of tilemap walk) and pick again inside those.
    if (wbCmp.everSet) { wbPickTargets(); wbSnapRefine(); }
    if (wb.localOnly) {
      await applyLocalFilter();
      if (wb.on && wbCmp.everSet) { wbPickTargets(); wbSnapRefine(); }
    }
  };

  // Click-to-inspect, kept apart from the point. What the record says about the
  // imagery must describe the point, whatever the interpreter clicked on.
  map.on('click', async e => {
    wb.clickPt = e.lngLat;
    if (!wb.on || !clickEl) return;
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
