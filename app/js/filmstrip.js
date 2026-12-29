// One Sentinel-2 image per year. The colour recipes are in chips.js.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ════════════════════════════════════════════════════════════════════════════
// Sentinel-2 chips — live browser Earth Engine, prefetched
//
// The one part of the evidence that is not baked. Everything here degrades to a
// sentence: with Earth Engine not connected the filmstrip says so and the rest
// of the app is untouched.
// ════════════════════════════════════════════════════════════════════════════

// The vis scheme, the combo table and the display ramp are in js/chips.js,
// which loads before this file. `chipStretch()` stays here: it reads app
// state, and js/chips.js calls it as a global.

/** This point's measured display bounds, or null for the global ones.
 *
 *  Written by `build_batch_chips.py` from the point's own nine years, because
 *  the fixed bounds in CHIP_RGB are one ramp for a global draw and they
 *  saturate: on the first bake of b001, 55 of 900 year-cells were more than
 *  half-saturated, 38 more than half-floored, and the median cell's 98th
 *  percentile was 252 of 255. A desert baked as flat cream and a lake as flat
 *  black, and neither is a picture of anything.
 *
 *  Width has to match because the ramp is a measurement of a 640 m box. */
function chipStretch(p) {
  const b = S.batch && S.batch.chips;
  if (!b || !p || b.version !== CHIP_BAKE_VERSION) return null;
  if (Number(b.stretch_width_m) !== Number(chipVis.w)) return null;
  return (b.stretch || {})[p.id] || null;
}


//: Below this the widest of the three bands gets fewer than ~50 of 255 levels
//: and a cell reads as a solid block. Measured on b001: 7 points of 99, of
//: which 3 are under 6% and are the ones people report.
const CHIP_FLAT_USE = 0.20;

/** Why this point's strip is flat, when it is flat ON PURPOSE — or null.
 *
 *  §AL10 ships ONE affine transform shared by the three channels: `lo` is the
 *  darkest of their floors and `hi` the brightest of their ceilings. The cost
 *  of that choice is exactly this. At a point where the three bands sit at very
 *  different levels — bright bare ground runs SWIR1 ~6600, NIR ~4900, GREEN
 *  ~2800 — the shared ramp is ~4000 DN wide while each band's own p2–p98 spread
 *  is ~140, so the widest band uses 3.5% of the ramp and nine years bake as
 *  nine identical orange squares. On b001 that is p0022, p0040 and p0065.
 *
 *  That is the correct picture of a uniform desert, and on screen it is
 *  indistinguishable from the bake having failed — which is the one confusion
 *  §AL9's `chipBakeMiss` and §AL10's re-bake were between them meant to end.
 *  The numbers are already in the batch, so say it.
 *
 *  DO NOT "fix" this by narrowing the ramp. Per-band bounds are a decorrelation
 *  stretch: they move hue, and hue here is a convention the legend teaches. A
 *  narrow ramp of any kind turns the few hundred DN of ordinary atmospheric
 *  drift between two years into a full-scale colour swing — p0022 cycled
 *  yellow / brown / white / black / teal / orange / blue across nine unchanging
 *  years — and a filmstrip that manufactures change is worse than one that is
 *  flat. Both are tested-negative in §AL10; this note is the alternative. */
function chipFlatNote(p) {
  if (chipIsIndex(chipVis.combo)) return null;
  const st = chipStretch(p);
  if (!st) return null;
  const bd = comboBounds(p, chipVis.combo);
  const span = bd.max - bd.min;
  if (!(span > 0)) return null;
  const widest = Math.max(...bd.bands.map(k => (st[k] ? st[k][1] - st[k][0] : 0)));
  if (!(widest > 0) || widest / span > CHIP_FLAT_USE) return null;
  return 'These pictures are all one colour because <b>the ground is</b>, not '
    + 'because they failed to load. Across all nine years the brightness here '
    + 'covers only ' + Math.round(widest / span * 100) + '% of the range they '
    + 'are drawn through. Somewhere uniform — desert, bare rock, open water — '
    + 'genuinely looks like this, and stretching the contrast to fill the frame '
    + 'would invent year-to-year change that is not there.';
}

function chipFlatHTML(p) {
  const why = chipFlatNote(p);
  return why ? '<div class="chip-off calm">' + why + '</div>' : '';
}

/** What year `i` of this point's timeline looks like under the current scheme,
 *  mixed from the BAKED reflectance the batch already carries.
 *
 *  No Earth Engine, no network, no wait: the same six bands that draw the
 *  spectral profile give every dot on the chart and every chip cell its colour
 *  the moment the point opens. That is the whole answer to "the chips are
 *  slow" for the half of the question that is *which year looks different* —
 *  the strip of colours answers it before a single image has arrived.
 *
 *  Through the SAME bounds the sprite was baked with, so the tint and the image
 *  that lands on top of it are one picture rather than two.
 *
 *  Returns null where the year has no cloud-free composite, which the callers
 *  render as an empty dot rather than as a colour. */
/** The colour a year's cell would be under `combo`, from the baked bands.
 *
 *  `combo` is an argument rather than always `chipVis.combo` because the strip
 *  and the chart are answering two different questions with it: a chip cell is
 *  a preview of the chip, so it follows the vis scheme; a chart dot is a
 *  reading of the series under it, so it follows the index being plotted. They
 *  were the same setting, so plotting NDVI while the strip was on SWIR/NIR/GREEN
 *  gave a row of dots whose colour had nothing to do with the line through them.
 */
function evVisColor(p, t, i, combo) {
  if (!t || !t.bands) return null;
  combo = combo || chipVis.combo;
  const spec = comboBounds(p, combo);
  const at = k => {
    const v = (t.bands[k] || [])[i];
    return (v === null || v === undefined) ? null : Number(v);
  };
  if (chipIsIndex(combo)) {
    const a = at(spec.bands[0]), b = at(spec.bands[1]);
    if (a === null || b === null || (a + b) === 0) return null;
    return rampColor(INDEX_RAMP,
      ((a - b) / (a + b) - spec.min) / (spec.max - spec.min));
  }
  const ch = spec.bands.map(k => {
    const v = at(k);
    if (v === null) return null;
    return Math.max(0, Math.min(255,
      Math.round(255 * (v - spec.min) / (spec.max - spec.min))));
  });
  if (ch.some(v => v === null)) return null;
  return '#' + ch.map(v => v.toString(16).padStart(2, '0')).join('');
}

const CHIP_STORE = 'recover-labels:chips';
// Defaults, then what this browser was last set to, then what the LINK says --
// in that order, because a link is somebody asking for a specific view and the
// remembered setting is only this browser's habit. `syncDeepLink` writes both
// keys back on every change, so the URL always describes what is on screen.
const chipVis = Object.assign({ combo: 'SWIR1/NIR/GREEN', w: 640 }, (() => {
  try { return JSON.parse(localStorage.getItem(CHIP_STORE) || '{}'); }
  catch (e) { return {}; }
})(), (() => {
  const q = new URLSearchParams(location.search), out = {};
  if (q.get('scheme')) out.combo = q.get('scheme');
  if (Number(q.get('w')) > 0) out.w = Number(q.get('w'));
  return out;
})());
// A scheme remembered from an older build that no longer exists would other-
// wise silently fall back inside chipSpec() while the <select> showed nothing.
if (!CHIP_RGB[chipVis.combo] && !CHIP_INDEX[chipVis.combo])
  chipVis.combo = 'SWIR1/NIR/GREEN';

function saveChipVis() {
  try { localStorage.setItem(CHIP_STORE, JSON.stringify(chipVis)); }
  catch (e) { /* private mode */ }
}

/** A remembered width that disables the bake must not outlive the batch it was
 *  set in.
 *
 *  `chipVis.w` is persisted, and the sprite path requires it to equal the
 *  bake's width EXACTLY. So one nudge of the width slider disables every baked
 *  chip in every batch, for that browser, across reloads -- and from then on
 *  every point opens as nine flat tints and stays that way until Earth Engine
 *  answers, or forever for somebody not signed in. Measured: nudge it once,
 *  step to the next point, reload, and the strip is still flat. The note under
 *  the strip names the condition and offers the width back, and a person who
 *  moved that slider three points ago has stopped reading it.
 *
 *  Width is a VIEW preference; the bake is the instrument. Opening a batch that
 *  has one snaps to it. Dragging the slider still works and still drops to live
 *  Earth Engine for as long as the interpreter wants it -- what it no longer
 *  does is follow them into the next batch or the next morning. */
function snapChipWidthToBake() {
  const b = chipBake();
  if (!b || !Number(b.width_m) || Number(chipVis.w) === Number(b.width_m)) return;
  chipVis.w = Number(b.width_m);
  saveChipVis();
  if ($('ev-chip-controls')) buildChipControls();
}

//: Bumped on every point change so a chip that arrives late for the previous
//: point is dropped rather than painted over the current one. The images
//: already in flight are cancelled outright: dropping the *result* still leaves
//: nine downloads for a point nobody is looking at competing with the nine for
//: the point they are.
let chipGen = 0;
let chipPending = [];

function cancelChips() {
  for (const img of chipPending) { img.onload = img.onerror = null; img.src = ''; }
  chipPending = [];
}
const chipCache = new Map();      // 'id|year|combo|w' -> resolved thumb URL

/** Everything that makes two chips different pictures, INCLUDING which batch
 *  the point came from.
 *
 *  `build_label_batches.py` numbers points from `range(len(frame))`, so round
 *  two starts at `p0000` again and collides with b001 inside one session. The
 *  point id alone was the key until 2026-08-31: switching batches without a
 *  reload served the previous batch's imagery under the new batch's point, and
 *  it would have looked like nothing at all -- a real S2 chip of a real place,
 *  just not this one. Coordinates are in the key too, so the same id at moved
 *  coordinates cannot alias either. */
function chipScope(p) {
  const b = S.batch || {};
  return (b.campaign || '') + '|' + (b.batch_id || '') + '|' + p.id
       + '|' + p.lon.toFixed(5) + ',' + p.lat.toFixed(5);
}

function chipKey(p, year, opts) {
  const o = opts || {};
  return chipScope(p) + '|' + year + '|' + chipVis.combo + '|' + chipVis.w
       + '|' + (o.dim || CHIP_DIM) + '|' + (o.full ? 'full' : 'cap');
}

/** The compositing window for a point at this latitude.
 *
 *  MUST MATCH `growing_season` in src/plotcall/build_batch_evidence.py. The timeline in
 *  the panel is baked with that function and the chips are rendered with this
 *  one; if they diverge, the filmstrip and the chart are two different pictures
 *  of two different seasons and every disagreement between them is an artefact.
 *
 *  Derived from the point's own latitude rather than read out of the batch's
 *  schema, because a global batch spans hemispheres and one recorded window
 *  cannot be right for all of it. The schema's `season` records what the FIRST
 *  point used and is documentation. */
function growingSeason(lat) {
  if (Math.abs(lat) <= 15)
    return { name: 'tropical (full year)', start_month: 1, months: 12,
             year_offset: 0 };
  if (lat > 15)
    return { name: 'northern (Jun-Sep)', start_month: 6, months: 4,
             year_offset: 0 };
  // December to March, which STARTS IN THE PREVIOUS CALENDAR YEAR. A southern
  // point composited over June-September is its dry season, and a dry-season
  // NDVI series read as a growing-season one says "vegetation loss" about a
  // place where nothing happened.
  return { name: 'southern (Dec-Mar)', start_month: 12, months: 4,
           year_offset: -1 };
}

// ── baked filmstrips ────────────────────────────────────────────────────────
// The fastest chip is the one Earth Engine was asked for last week.
//
// `src/plotcall/build_batch_chips.py` bakes each point's nine years into ONE sprite next
// to the batch, and this reads it: opening a point then costs a single static
// file and no Earth Engine at all. It is `warm_ts_cache.py` from the DIST-ALERT
// inspector, for a host with no server to warm -- that app computes nothing
// before a click either, and feels instant because somebody already paid.
//
// Everything degrades. No bake, a scheme that was not baked, a different chip
// width, a version the app does not know, a dropped-in batch file with no URL,
// a missing sprite -- each falls straight back to the live path below, which is
// unchanged. The bake is a latency optimisation and is never the only way to
// see a chip.
// chip2 -> chip3: the marks. A chip2 sprite carries one red ring 6x the area
// of the cell being called, while the map now draws the cell itself -- two
// different footprints for one call. chip1 -> chip2: the per-point ramp; a
// chip1 sprite was rendered through the fixed global bounds and would disagree
// with the tint painted under it. Either way an un-rebaked batch has to fall
// back rather than mix the two.
const CHIP_BAKE_VERSION = 'chip3';

//: MUST MATCH `slug()` in build_batch_chips.py.
function comboSlug(combo) { return combo.toLowerCase().split('/').join('_'); }

function chipBake() {
  const b = S.batch && S.batch.chips;
  if (!b || b.version !== CHIP_BAKE_VERSION || !Array.isArray(b.combos))
    return null;
  return b;
}

/** WHY this point has no baked sprite, or null if it has one.
 *
 *  Every one of these conditions used to fail silently into the live path,
 *  which is correct behaviour and illegible behaviour at the same time: the
 *  strip goes back to flat tints and there is nothing on screen that says a
 *  bake exists and is not being used. A stale `chipVis.w` in one person's
 *  localStorage disables every sprite in the batch and looks exactly like the
 *  bake never having been run. */
function chipBakeMiss(p) {
  const b = S.batch && S.batch.chips;
  if (!b) return null;                              // no bake: nothing to say
  if (b.version !== CHIP_BAKE_VERSION)
    return 'they were prepared by an older version of the tool (' + b.version
         + ', this app reads ' + CHIP_BAKE_VERSION + ') and need re-making';
  if (!S.batchUrl)
    return 'this batch was opened as a file, so there is no folder to look in';
  if (!Array.isArray(b.combos) || b.combos.indexOf(chipVis.combo) < 0)
    return chipVis.combo + ' was not one of the views prepared in advance ('
         + (b.combos || []).join(', ') + ' were)';
  if (Number(b.width_m) !== Number(chipVis.w))
    return 'they were prepared ' + b.width_m + ' m across and the width is set '
         + 'to ' + chipVis.w + ' m';
  return null;
}

/** The sprite for this point under the CURRENT scheme and width, or null.
 *
 *  Width has to match: the bake is a picture of a 640 m box and the interpreter
 *  asking for 1280 m is asking a different question, not for the same picture
 *  bigger.
 *
 *  `?v=` is the BAKE STAMP and it is load-bearing. A re-bake writes new pixels
 *  to the same path, so a browser or CDN that already has the old sprite keeps
 *  serving it — invisible from a fresh profile, and indistinguishable from the
 *  re-bake not having worked. */
function chipSpriteUrl(p) {
  const b = chipBake();
  if (!b || !p || chipBakeMiss(p)) return null;
  const base = S.batchUrl.slice(0, S.batchUrl.lastIndexOf('/') + 1);
  return base + b.dir + '/' + comboSlug(chipVis.combo) + '/'
       + encodeURIComponent(p.id) + '.' + (b.format || 'webp')
       + (b.built ? '?v=' + b.built : '');
}

/** Slice one sprite across the cells already on screen.
 *
 *  `background-size: n00% 100%` with `background-position-x` stepping in
 *  1/(n-1) of the remaining width is the standard no-repeat sprite formula.
 *  The cells keep their baked tint underneath, so the strip is never blank. */
function paintSprite(strip, url, n) {
  const cells = [...strip.querySelectorAll('.chip')];
  cells.forEach((cell, i) => {
    if (cell.classList.contains('nodata')) return;
    cell.style.backgroundImage = 'url("' + url + '")';
    cell.style.backgroundSize = (n * 100) + '% 100%';
    cell.style.backgroundPosition = (n > 1 ? (i / (n - 1)) * 100 : 0) + '% 0';
    cell.style.backgroundRepeat = 'no-repeat';
    cell.classList.add('baked');
    const ld = cell.querySelector('.ld');
    if (ld) ld.remove();
    if (!cell.querySelector('.chip-zoom')) {
      const b = document.createElement('button');
      b.className = 'chip-zoom';
      b.title = 'Enlarge — ←/→ step years, Space plays them as a film';
      b.setAttribute('aria-label',
        'Enlarge the ' + cell.dataset.year + ' chip');
      b.textContent = '⤢';
      b.addEventListener('click', ev => {
        ev.stopPropagation(); openLightbox(Number(cell.dataset.year));
      });
      cell.appendChild(b);
    }
  });
}

/** How many scenes a CHIP composites, at most.
 *
 *  MEASURED, and it is the single largest thing between "the chips are slow"
 *  and the inspector this app is modelled on. Nine 220 px chips over the
 *  uncapped growing-season collection took 15-41 s per point; the same nine
 *  restricted to the least-cloudy twelve scenes took 5-6 s, on four points,
 *  with the capped arm run FIRST so the win is not the raw-tile cache the
 *  other arms would have warmed. Request shape is not the lever — one
 *  nine-year filmstrip in a single mosaicked request LOST to nine parallel
 *  ones on four points of five, and swapping s2cloudless for MSK_CLDPRB or
 *  Cloud Score+ moved nothing outside the noise.
 *
 *  The cap applies to the PICTURE only. The baked chart is an uncapped median
 *  and stays one; the season is identical either way, which is the property
 *  §AL8 says must not drift. `0` disables the cap — that is what the lightbox
 *  asks for, because an interpreter who has deliberately enlarged a year is
 *  waiting on purpose. */
const CHIP_SCENE_CAP = 12;

/** Growing-season cloud-masked S2 composite, matching the recipe the baked
 *  timeline uses: S2_SR_HARMONIZED joined to S2_CLOUD_PROBABILITY, probability
 *  < 40, SCL shadow/cloud/cirrus dropped. */
function s2Chip(p, year, box, cap) {
  const season = growingSeason(p.lat);
  const start = ee.Date.fromYMD(year + season.year_offset,
                                season.start_month, 1);
  const end = start.advance(season.months, 'month');
  let col = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterDate(start, end).filterBounds(box);
  // `distinct` before `limit`, or the cap counts GRANULES rather than dates:
  // MGRS tiles overlap by ~10 km and orbits overlap heavily at high latitude,
  // so a point in an overlap spends two slots on one overpass. Sorted first,
  // so the granule that survives each date is that date's clearest.
  if (cap) col = col.sort('CLOUDY_PIXEL_PERCENTAGE')
                    .distinct('DATATAKE_IDENTIFIER').limit(cap);
  const cp = ee.ImageCollection('COPERNICUS/S2_CLOUD_PROBABILITY')
    .filterDate(start, end).filterBounds(box);
  const joined = ee.Join.saveFirst('c').apply(col, cp,
    ee.Filter.equals({ leftField: 'system:index', rightField: 'system:index' }));
  const masked = ee.ImageCollection(joined).map(im => {
    im = ee.Image(im);
    const prob = ee.Image(im.get('c')).select('probability');
    const scl = im.select('SCL');
    const bad = scl.eq(3).or(scl.gte(8).and(scl.lte(11)));
    // Select the six optical bands BEFORE the median: early S2 SR scenes carry
    // a different band set and reducing the raw collection raises "Expected a
    // homogeneous image collection".
    return im.updateMask(prob.lt(40).and(bad.not()))
             .select(['B2', 'B3', 'B4', 'B8', 'B11', 'B12']);
  });
  return masked.median();
}

//: The strip cell is 88 CSS px; 176 covers a 2x display and is a quarter of
//: the pixels the old 220 asked for. The lightbox asks for its own.
const CHIP_DIM = 176;
const CHIP_DIM_BIG = 512;

/** One year's chip URL, with the red pixel ring painted in.
 *
 *  Without the ring a 10 m chip of an agricultural landscape is unlocatable —
 *  the interpreter cannot tell which of nine fields the point is in, which
 *  makes the chip worse than nothing.
 *
 *  `opts.full` drops the scene cap and `opts.dim` raises the size; both are
 *  the lightbox's, and both get their own cache key so the strip's cheap
 *  version is never evicted by the expensive one. */
function chipUrl(p, year, opts) {
  const o = opts || {};
  const key = chipKey(p, year, o);
  if (chipCache.has(key)) { perfCount('evHit'); return chipCache.get(key); }
  perfCount('evMiss');
  const promise = new Promise((ok, bad) => {
    if (!EE.ready) { bad(new Error('not connected')); return; }
    const pt = ee.Geometry.Point([p.lon, p.lat]);
    const box = pt.buffer(chipVis.w / 2).bounds();
    const spec = comboBounds(p, chipVis.combo);
    const comp = s2Chip(p, year, box, o.full ? 0 : CHIP_SCENE_CAP);
    // An index chip is one normalised difference through the shared ramp, so
    // the picture, the dot on the chart and the plotted line are three views
    // of one number rather than three definitions of it.
    const vis = chipIsIndex(chipVis.combo)
      ? comp.normalizedDifference(spec.bands)
            .visualize({ min: spec.min, max: spec.max, palette: INDEX_RAMP })
      : comp.visualize({ bands: spec.bands, min: spec.min, max: spec.max });
    // Two marks, saying two different things, and `sprite_url` in
    // build_batch_chips.py paints the same pair for the baked path. The RED
    // SQUARE is the labelling cell -- the Sentinel-2 pixel itself -- so the
    // picture outlines what the map asks the interpreter to judge. The WHITE
    // RING is a locator: a fixed fraction of the chip width, so a fixed ~7
    // screen pixels at every width, naming no ground area at all.
    const ring = Math.max(chipVis.w * 0.02, 6);      // metres
    const paint = ee.Image().byte().paint(pt.buffer(ring), 1, 1)
      .paint(ee.Geometry.Polygon([pointCell(p).ring], null, false), 2, 1);
    const marker = paint.visualize({ palette: ['ffffff', 'ff2d2d'],
                                     min: 1, max: 2 });
    const out = vis.blend(marker.updateMask(paint.gt(0)));
    out.getThumbURL({ region: box, dimensions: o.dim || CHIP_DIM,
                      crs: 'EPSG:3857', format: 'png' },
      (url, err) => {
        if (!url) { chipCache.delete(key); bad(new Error(String(err || 'no url'))); }
        else ok(url);
      });
  });
  chipCache.set(key, promise);
  // Bounded, because the cache is no longer cleared when the scheme changes:
  // every scheme x width the interpreter tries keeps its own entries and a
  // long session would otherwise hold every one of them for ever.
  if (chipCache.size > 600)
    for (const k of [...chipCache.keys()].slice(0, 200)) chipCache.delete(k);
  return promise;
}

const CHIP_TIMEOUT_MS = 45000;

function renderChips(p) {
  const strip = $('ev-strip');
  if (!strip) return;
  cancelChips();
  const gen = ++chipGen;
  const years = evYears();
  if (!years.length) { strip.innerHTML = ''; return; }
  // Every cell opens already carrying that year's colour under the current
  // scheme, mixed from the baked bands. It costs nothing, it works with Earth
  // Engine never connected, and it means the strip answers "which year is
  // different" the instant the point opens rather than thirty seconds later.
  const t = evTimeline(p);
  // A year the baked timeline has no reflectance for is a year with no
  // cloud-free composite, and Earth Engine renders that as a BLACK chip --
  // which reads as a broken image, not as an absence. Marked here, once, and
  // then neither path paints over it: the sprite skips the cell and the live
  // path does not spend a request on it. Only when there IS a timeline to
  // read; with no baked evidence the app knows nothing and must not guess.
  const known = !!(t && t.bands) && !t.live;
  strip.innerHTML = years.map((y, i) => {
    const col = evVisColor(p, t, i);
    const none = known && !col;
    const lbl = String(y)
      + (none ? ' — no cloud-free composite in the growing season' : '');
    return '<div class="chip' + (col ? ' tinted' : '') + (none ? ' nodata' : '')
      + '" data-year="' + y + '" role="button" tabindex="0"'
      + (col ? ' style="background:' + col + '"' : '')
      + ' aria-label="' + esc('Sentinel-2 ' + lbl) + '"'
      + ' title="' + esc(lbl)
      + '"><span class="yr" aria-hidden="true">' + y + '</span>'
      + (none ? '' : '<span class="ld"></span>') + '</div>';
  }).join('');
  strip.querySelectorAll('.chip').forEach(c => {
    c.addEventListener('click', () => selectEvYear(Number(c.dataset.year)));
    c.addEventListener('dblclick', () => openLightbox(Number(c.dataset.year)));
    // Enter selects the year the way a click does; the enlarge is on the ⤢
    // button inside the cell, which is a real button and now Tab-reachable.
    c.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault(); ev.stopPropagation();
      selectEvYear(Number(c.dataset.year));
    });
  });
  // A flat strip that is flat on purpose says so on BOTH paths, so it is set
  // here and `liveChips` starts its own note from the same string.
  $('ev-strip-note').innerHTML = chipFlatHTML(p);

  // The baked sprite first, and it is not a fallback: where it exists this is
  // the whole of the work, one static file and no Earth Engine. A 404 or a
  // decode failure drops through to the live path rather than leaving an empty
  // strip -- a bake can be stale, partial, or not deployed alongside the batch.
  const sprite = chipSpriteUrl(p);
  if (sprite) {
    const probe = new Image();
    chipPending.push(probe);
    probe.onload = () => { if (gen === chipGen) paintSprite(strip, sprite, years.length); };
    probe.onerror = () => {
      if (gen === chipGen)
        liveChips(p, years, gen, 'the sprite is not on the server — deploy '
                  + (S.batch.chips || {}).dir + '/ alongside the batch');
    };
    probe.src = sprite;
    return;
  }
  liveChips(p, years, gen);
}

/** The live Earth Engine path: one thumbnail per year, on demand. */
function liveChips(p, years, gen, why) {
  const strip = $('ev-strip');
  if (!strip || gen !== chipGen) return;
  // A bake that exists and is not being used says so, and says which of the
  // four conditions it failed. Silent fallback is correct and unreadable: the
  // strip reverts to flat tints, and "the chips are one colour" is then a
  // question nobody on this side of the screen can answer.
  // THE NOTE IS BUILT AS ONE STRING AND WRITTEN ONCE. `innerHTML +=` re-parses
  // the whole subtree, which silently discards the event listeners already
  // attached inside it -- the first version of this wired the width button and
  // then appended the Earth Engine line, and the button rendered perfectly and
  // did nothing.
  const miss = why || chipBakeMiss(p);
  const wrong = Number(((S.batch && S.batch.chips) || {}).width_m);
  const canFix = miss && wrong && wrong !== Number(chipVis.w);
  let note = chipFlatHTML(p);
  // A bake that exists and is not being used says so, and says which of the
  // conditions it failed. Silent fallback is correct and unreadable at the same
  // time: the strip reverts to flat tints, and "the chips are one colour" is
  // then a question nobody on this side of the screen can answer.
  // An index scheme reaching this point is not a bake that failed -- index
  // schemes are NEVER baked, on purpose (§AL10: one normalised difference
  // through a ramp does not clip and is cheap live). Reported as a bake miss it
  // reads as a fault, and the interpreter's next move is to go looking for the
  // broken thing rather than to wait the few seconds it actually costs.
  if (miss && !why && chipIsIndex(chipVis.combo))
    note += '<div class="chip-off calm"><b>' + esc(chipVis.combo) + '</b> '
         + 'images are generated when requested and may take a few seconds. The '
         + 'placeholder colours already show the index value for the 10 m label '
         + 'square, matching the chart.</div>';
  else if (miss)
    note += '<div class="chip-off">The prepared pictures are not being used: '
         + esc(miss) + '. Drawing them fresh from Earth Engine instead, which is '
         + 'slower.'
         + (canFix ? ' <button id="chip-usebake">Use ' + wrong + ' m</button>'
                   : '')
         + '</div>';
  // Not connected is not the same as nothing to show. The strip of baked
  // colours above is a real reading of the same nine years, so the note sits
  // UNDER it rather than in place of it -- replacing the strip threw away
  // evidence the app already had in hand in order to report a missing
  // connection. Its own element, not a member of the strip: inside the strip
  // it was a tenth flex item and pushed the ninth year off the scroll.
  // "Connect" is the WRONG ask on a service-account deployment, and it was the
  // first thing on screen: the campaign account takes a few seconds to come up,
  // and for those seconds every labeller was being told to sign in to Google
  // for a campaign designed so that nobody ever does. Offer the button only
  // where a personal sign-in is actually what this deployment runs on.
  if (!EE.ready)
    note += '<div class="chip-off' + (eeServiceWanted() ? ' calm' : '') + '">'
         + 'The colours below are measurements for the 10 m label square. '
         + 'The annual images are still loading'
         + (eeServiceWanted()
            ? ' — the shared campaign account is starting up, which takes a few '
              + 'seconds on the first sample. Nothing for you to do.'
            : ', and they are the one thing on this page that needs a Google '
              + 'sign-in. '
              + '<button id="chip-connect">Sign in</button>')
         + '</div>';

  $('ev-strip-note').innerHTML = note;
  const bw = $('chip-usebake');
  if (bw) bw.addEventListener('click', () => {
    chipVis.w = wrong;
    buildChipControls();
    applyChipVis();
  });
  const bc = $('chip-connect');
  if (bc) bc.addEventListener('click', () => { setCard('b-ee', true); eeSignIn(); });

  if (!EE.ready) {
    strip.querySelectorAll('.chip .ld').forEach(l => l.remove());
    return;
  }
  // All nine at once, 2018 and 2024 issued first so they win the browser's six
  // connections. They used to be *awaited* first, which meant the other seven
  // did not start until both of them had fully arrived -- a guaranteed second
  // wave, and the largest self-inflicted part of the wait.
  const isDate = y => SCHEME.dates.some(d => d.year === y);
  const order = years.filter(isDate).concat(years.filter(y => !isDate(y)));
  loadChips(p, order, gen);
}

async function loadChips(p, years, gen) {
  await Promise.all(years.map(y => loadOneChip(p, y, gen)));
}

function loadOneChip(p, year, gen) {
  const strip = $('ev-strip');
  const cell = strip && strip.querySelector('.chip[data-year="' + year + '"]');
  if (!cell) return Promise.resolve();
  if (cell.classList.contains('nodata')) return Promise.resolve();
  // A chip that hung and a chip that failed look identical without this, and an
  // interpreter will sit and wait for the one that is never coming.
  const fail = why => {
    if (gen !== chipGen) return;
    cell.innerHTML = '<span class="yr">' + year + '</span>'
      + '<button class="chip-retry" aria-label="Retry this annual image" title="'
      + esc(why) + ' — click to retry">↻</button>';
    const b = cell.querySelector('.chip-retry');
    if (b) b.addEventListener('click', ev => {
      ev.stopPropagation();
      cell.innerHTML = '<span class="yr">' + year + '</span><span class="ld">…</span>';
      loadOneChip(p, year, gen);
    });
  };
  return new Promise(resolve => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return; done = true; fail('timed out'); resolve();
    }, CHIP_TIMEOUT_MS);
    chipUrl(p, year).then(url => {
      if (done || gen !== chipGen) {
        perfCount('stale'); clearTimeout(timer); resolve(); return;
      }
      const img = new Image();
      img.alt = 'Sentinel-2 ' + year;
      chipPending.push(img);
      img.onload = () => {
        if (done || gen !== chipGen) return;
        done = true; clearTimeout(timer);
        cell.innerHTML = '<span class="yr">' + year + '</span>'
          + '<button class="chip-zoom" aria-label="Enlarge this annual image"'
          + ' title="Enlarge — ←/→ step years, Space plays them as a film">⤢</button>';
        cell.insertBefore(img, cell.firstChild);
        cell.querySelector('.chip-zoom').addEventListener('click', ev => {
          ev.stopPropagation(); openLightbox(year);
        });
        resolve();
      };
      img.onerror = () => {
        if (done) return; done = true; clearTimeout(timer); fail('failed'); resolve();
      };
      img.src = url;
    }).catch(err => {
      if (done) return; done = true; clearTimeout(timer);
      fail(String(err && err.message || err)); resolve();
    });
  });
}

/** Changing the scheme or the width repaints everything that reads it.
 *
 *  It does NOT clear the chip cache. The key already carries the scheme and
 *  the width, so clearing threw away every image the interpreter had already
 *  waited for and made stepping back to a scheme cost the full wait a second
 *  time -- which is most of why toggling felt punitive. */
function applyChipVis() {
  saveChipVis();
  syncDeepLink();
  const p = S.points[S.i];
  renderEvidenceChart(p);
  renderChips(p);
  const leg = $('chip-legend');
  if (leg) leg.innerHTML = chipLegendHTML();
  // The lightbox holds one decoded frame per year, and the scheme and the
  // width are both in the key of what a frame IS. Changing either while a year
  // is enlarged has to drop them, or the new scheme's caption sits over the old
  // scheme's bands.
  if (lightboxOpen()) {
    lbKey = lbFrameKey();
    lbDropFrames();
    // The ruler too, and not just its `on` mark: which years have no composite
    // is read through `evVisColor`, which depends on the scheme -- an index can
    // be undefined at a year where the three-band mix is fine.
    lbRuler();
    renderLightbox();
    lbPrefetch();
  }
}

function chipLegendHTML() {
  if (!chipIsIndex(chipVis.combo)) return '';
  const spec = CHIP_INDEX[chipVis.combo];
  return '<span class="ramp" style="background:linear-gradient(to right,'
    + INDEX_RAMP.join(',') + ')"></span><span class="ends">'
    + spec.min.toFixed(1) + ' → ' + spec.max.toFixed(1) + '</span>';
}

function buildChipControls() {
  const el = $('ev-chip-controls');
  if (!el) return;
  const opt = k => '<option value="' + esc(k) + '" title="'
    + esc(chipSpec(k).tip) + '"' + (k === chipVis.combo ? ' selected' : '')
    + '>' + esc(k) + '</option>';
  el.innerHTML = '<select id="chip-combo" aria-label="Annual image display" title="Choose the bands used for annual images. Selecting an index also updates the chart.">'
    + '<optgroup label="Three-band composites">'
    + Object.keys(CHIP_RGB).map(opt).join('') + '</optgroup>'
    + '<optgroup label="Spectral indices">'
    + Object.keys(CHIP_INDEX).map(opt).join('') + '</optgroup></select>'
    + '<span id="chip-legend" class="chip-legend">' + chipLegendHTML() + '</span>'
    + '<label class="chip-w" title="Context shown around the fixed 10 m label square">image extent <input type="range" id="chip-w" min="240" '
    + 'max="2000" step="80" value="' + chipVis.w + '">'
    + '<span id="chip-w-val">' + chipVis.w + ' m</span></label>';
  $('chip-combo').addEventListener('change', e => {
    chipVis.combo = e.target.value;
    // An index scheme IS a series, so picking one plots it. Picking a
    // three-band scheme leaves the plotted series alone -- there is no single
    // number behind a colour mix to plot.
    if (chipIsIndex(chipVis.combo)) {
      evSeries = CHIP_INDEX[chipVis.combo].series;
      syncSeriesButtons();
    }
    applyChipVis();
  });
  $('chip-w').addEventListener('input', e => {
    $('chip-w-val').textContent = e.target.value + ' m';
  });
  $('chip-w').addEventListener('change', e => {
    chipVis.w = Number(e.target.value); applyChipVis();
  });
}
