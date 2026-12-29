// The evidence block: reference maps, index charts and the spectral profile.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ════════════════════════════════════════════════════════════════════════════
// Evidence
//
// WHY MOST OF THIS IS BAKED AND ONE PART IS NOT
// ---------------------------------------------
// Hosting is static: an app folder on a bucket, no service. Point values and the
// annual index timeline are therefore computed once, at batch build time, by
// src/plotcall/build_batch_evidence.py and carried inside the batch JSON. The whole
// labelling loop — the queues, the form, the timeline, the point values, the
// save — works with Earth Engine never signed in. Only the Sentinel-2 chips are
// live browser Earth Engine, because a filmstrip of PNGs is the one thing that
// cannot be baked into a 1 MB file. Losing the chips is acceptable. Losing the
// app is not.
//
// WHY THIS SITS APART FROM THE MODEL HINT
// ---------------------------------------
// Section P of the ledger: a single-date auxiliary path is bought on ERROR
// INDEPENDENCE, not on accuracy. Dynamic World, WorldCover, Hansen and the S2
// timeline get their answers wrong in ways that have nothing to do with how the
// AlphaEarth two-tower gets them wrong — which is exactly why they are evidence.
// The posterior is not: it is the thing being corrected, and on the two visible
// map errors it is confident and wrong. So the evidence is open by default and
// the model hint stays behind a closed disclosure.
// ════════════════════════════════════════════════════════════════════════════

//: The batch-level half of the evidence contract. The builder writes the schema
//: once — dataset name, end year, resolution — and each point carries only
//: values, which is what keeps a 100-point batch under a megabyte.
function evSchema() {
  return (S.batch && S.batch.evidence_schema) || null;
}

function fmtEvValue(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'number')
    return Number.isInteger(v) ? String(v) : v.toFixed(3);
  return String(v);
}

// ── the datasets' own colours ───────────────────────────────────────────────
// A class name is a word; a class name next to the colour the dataset paints it
// in is the same thing the overlay on the map is showing. These are the
// published palettes, resolved BY DATASET rather than by name, because "water"
// is three different blues across the three products and picking one at random
// would quietly tie a value to the wrong legend.
const EV_PALETTES = [
  [/DYNAMICWORLD/i, Object.fromEntries(DW_CLASSES.map(c => [c[0], c[1]]))],
  [/WorldCover/i,   Object.fromEntries(WC_CLASSES.map(c => [c[1], c[2]]))],
  [/ESRI_Global-LULC/i, Object.fromEntries(ESRI_CLASSES)]
];

function evClassColor(dataset, value) {
  if (typeof value !== 'string') return null;
  for (const [re, table] of EV_PALETTES)
    if (re.test(dataset || '')) return table[value] || null;
  return null;
}

// ── the questions, and which rows answer them ───────────────────────────────
// The builder may name a `group` on each row; where it does not -- every batch
// baked before this -- the key says which question it belongs to. Order here is
// reading order, and it is the order an interpreter works in: what is here,
// then is it built, then is it farmed or felled, then is this one of the two
// known traps.
const EV_GROUPS = [
  { id: 'state',   label: 'What is here',     re: /^(dw_\d{4}|wc_|esri_|glc)/ },
  { id: 'built',   label: 'Built',            re: /(built|ghsl|building)/ },
  { id: 'veg',     label: 'Farmed or felled', re: /(crop|tree|hansen|forest|dist)/ },
  { id: 'terrain', label: 'Terrain & water',  re: /(slope|bare|water|elev)/ }
];

function evGroupOf(row) {
  if (row.group) return { id: row.group, label: row.group_label || row.group };
  for (const g of EV_GROUPS) if (g.re.test(row.key)) return g;
  return { id: 'other', label: 'Other' };
}

/** A 0..1 probability as a bar plus its number. The bar is what makes a pair
 *  readable at a glance: 0.081 -> 0.118 is a sentence, two short bars are a
 *  picture, and the picture is what says "nothing happened here". */
function evBar(v) {
  const f = Math.max(0, Math.min(1, Number(v)));
  return '<span class="ev-bar"><i style="width:' + (f * 100).toFixed(0)
    + '%"></i></span><span class="ev-num">' + f.toFixed(3) + '</span>';
}

function evIsProb(row, v) {
  return typeof v === 'number' && v >= 0 && v <= 1
    && /prob/i.test(row.label || '');
}

/** One class value with its dataset's colour beside it. */
function evChip(row, v) {
  const col = evClassColor(row.dataset, v);
  return '<span class="ev-cls">'
    + (col ? '<i style="background:' + col + '"></i>' : '')
    + esc(fmtEvValue(v)) + '</span>';
}

/** The point-values table.
 *
 *  ONE LINE PER DATASET, not per dataset-year. Written flat this is
 *  twenty-three rows, which pushed the annual-index chart -- the more useful
 *  instrument of the two -- off the bottom of the panel. Rows the builder marks
 *  with a shared `pair` collapse to `a -> b`, which is also the shape of the
 *  2018 -> 2024 question; rows sharing a `seq` collapse to one line of the whole
 *  sequence, because in an annual series the sequence *is* the reading.
 *
 *  Every line still carries its dataset's end year, and still marks it when it
 *  cannot see the far end of the label window.
 */
function renderEvidenceValues(p) {
  const el = $('ev-values');
  const schema = evSchema();
  const vals = (p.evidence && p.evidence.v) || null;
  if (!schema || !schema.rows || !vals) {
    el.innerHTML = '<div class="ev-none">Reference-map values are unavailable '
      + 'for this batch. You can still interpret and save the sample; ask the '
      + 'project coordinator if these values were expected.</div>';
    return;
  }
  const rows = schema.rows.filter(r => r.key in vals);

  // Group in first-appearance order, so the builder controls the reading order.
  const lines = [];
  const byId = new Map();
  for (const r of rows) {
    const id = r.pair || r.seq || r.key;
    if (!byId.has(id)) { byId.set(id, []); lines.push(id); }
    byId.get(id).push(r);
  }

  // ...then gather those lines under the question each one answers. Twenty-three
  // rows flat is a wall; four labelled blocks of three or four is something an
  // interpreter can read in the order they actually work in.
  const blocks = [];
  const byGroup = new Map();
  for (const id of lines) {
    const g = evGroupOf(byId.get(id)[0]);
    if (!byGroup.has(g.id)) { byGroup.set(g.id, { g, ids: [] }); blocks.push(g.id); }
    byGroup.get(g.id).ids.push(id);
  }
  const order = EV_GROUPS.map(g => g.id).filter(id => byGroup.has(id))
    .concat(blocks.filter(id => !EV_GROUPS.some(g => g.id === id)));

  el.innerHTML = order.map(gid => {
    const { g, ids } = byGroup.get(gid);
    return '<div class="ev-group"><div class="ev-ghdr">' + esc(g.label)
      + '</div>' + ids.map(id => evLineHTML(byId.get(id), vals)).join('')
      + '</div>';
  }).join('');
  el.querySelectorAll('.ev-seq i').forEach(sw => {
    // "the sequence is the reading", and it was nine 9x13 px <i> elements with
    // a click handler -- unreachable by keyboard and under half the minimum
    // target size in both directions.
    const y0 = Number(sw.dataset.year);
    if (y0) {
      sw.setAttribute('role', 'button');
      sw.setAttribute('tabindex', '0');
      if (!sw.getAttribute('aria-label') && sw.title)
        sw.setAttribute('aria-label', sw.title);
      sw.addEventListener('keydown', ev => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        ev.preventDefault(); ev.stopPropagation(); selectEvYear(y0);
      });
    }
    sw.addEventListener('click', () => {
      const y = Number(sw.dataset.year);
      if (y) selectEvYear(y);
    });
  });
}

/** One line: the label, the years it spans, and the value rendered as what it
 *  actually is -- a class, a probability, an annual sequence or a number. */
function evLineHTML(group, vals) {
  const head = group[0];
  const label = group.length > 1
    ? (head.pair_label || head.seq_label || head.label) : head.label;
  const ends = group.map(r => r.end);
  const last = Math.max(...ends);
  const stale = last < SCHEME.last.year;
  const yr = y => "'" + String(y).slice(2);
  const span = group.length === 1 ? yr(head.end)
    : (head.seq ? yr(ends[0]) + '…' + yr(ends[ends.length - 1])
                : ends.map(yr).join('→'));
  const tip = head.dataset + ' — ends ' + last + ', ' + head.res
    + (head.note ? '. ' + head.note : '');

  let value;
  if (head.seq) {
    // The sequence IS the reading, and a row of nine colours says "it flipped
    // in 2019 and flipped back" in a way nine comma-separated words do not.
    value = '<span class="ev-seq">' + group.map(r => {
      const v = vals[r.key];
      const col = evClassColor(r.dataset, v);
      return '<i data-year="' + (r.at || r.end) + '" title="'
        + esc((r.at || r.end) + ': ' + fmtEvValue(v)) + '" style="background:'
        + (col || 'var(--line-strong)') + '"></i>';
    }).join('') + '</span>'
      + '<span class="ev-seq-now">' + esc(fmtEvValue(vals[group[group.length - 1].key]))
      + '</span>';
  } else if (group.length === 2) {
    const a = vals[group[0].key], b = vals[group[1].key];
    const same = a === b;
    if (evIsProb(head, a) || evIsProb(head, b)) {
      const d = (typeof a === 'number' && typeof b === 'number') ? b - a : null;
      value = '<span class="ev-pair prob">' + evBar(a)
        + '<span class="arr">→</span>' + evBar(b) + '</span>'
        + (d === null ? '' : '<span class="ev-delta '
            + (Math.abs(d) < 0.05 ? 'flat' : (d > 0 ? 'up' : 'down')) + '">'
            + (d > 0 ? '+' : '') + d.toFixed(3) + '</span>');
    } else {
      value = '<span class="ev-pair' + (same ? '' : ' diff') + '">'
        + evChip(group[0], a) + '<span class="arr">' + (same ? '=' : '→')
        + '</span>' + evChip(group[1], b) + '</span>';
    }
  } else {
    const v = vals[head.key];
    value = evIsProb(head, v) ? evBar(v) : evChip(head, v);
  }

  return '<div class="ev-row" title="' + esc(tip) + '">'
    + '<div class="ev-name">' + esc(label)
    + '<span class="ev-when' + (stale ? ' stale' : '') + '">' + esc(span)
    + ' · ' + esc(head.res) + '</span></div>'
    + '<div class="ev-val">' + value + '</div></div>';
}

// ── the annual index timeline ───────────────────────────────────────────────
// Ported from the DIST-ALERT inspector's NBR chart, with two deliberate
// differences.
//
// 1. THE DEFAULT SERIES IS NDVI, NOT NBR. NBR is a forest-loss index; this
//    legend is Nature / Cropland / Artificial and the ledger's vegetation cut is
//    on NDVI at 0.31. NBR is still selectable — it is the right instrument for
//    the one transition that IS a clearance — but it is not the default.
// 2. NO SEGMENTER OVERLAYS. The inspector draws LandTrendr, VeRDET, CCDC, COLD
//    and S-CCD fits beside the buttons. Five model opinions next to a label
//    control is precisely the anchoring §AL7 built the collapsed model hint to
//    prevent, and none of them is even fitted to this target.
//
// 3. THE SERIES AND THE CHIP SCHEME ARE ONE SETTING WHERE THEY CAN BE. NDVI,
//    NDMI and NBR are defined once, in CHIP_INDEX, and that definition draws
//    the chip, colours the dot and plots the line. A chart whose "NDVI" and a
//    filmstrip whose "NDVI" came from two band lists is a disagreement waiting
//    to be read as change.
function evSeriesList() {
  return Object.keys(CHIP_INDEX).map(k => ({
    key: CHIP_INDEX[k].series, label: k, tip: CHIP_INDEX[k].tip
  }));
}
let evSeries = 'ndvi';
let evSelYear = null;
let evChartModel = null;

function evTimeline(p) {
  return (p && p.evidence && p.evidence.t) || liveTimeline(p);
}
/** The baked years, or this campaign's own when nothing was baked and Earth
 *  Engine can answer live. */
function evYears() {
  const sc = evSchema();
  return (sc && sc.timeline && sc.timeline.years) || (EE.ready ? LIVE_YEARS : []);
}

// ── the dense series ────────────────────────────────────────────────────────
// EVERY clear-sky observation at the point, all seasons, not one composite a
// year.
//
// It is here because it is the best instrument this app can carry for the
// boundary the ledger says caps the model. A cropped field and rough grazing
// have the same annual-composite NDVI and completely different SHAPES inside
// the year: the field is bare, then green, then cut; the grazing is flat. One
// composite a year cannot see that by construction.
//
// BAKED, and the note that said it could not be is now wrong. It said "nine
// years of Sentinel-2 at a point is a few hundred rows, and a hundred points of
// that is a batch file nobody can download" — true of the batch JSON, which has
// to stay near a megabyte, and irrelevant once `build_batch_chips.py`
// established the SIDECAR. ~300 rows is ~10 KB per point, one static file, and
// it is on by default because a series the interpreter has to ask for is a
// series they ask for after they have already decided.
//
// The annual chart drops to a faint line when this is on: the dense cloud is
// the reading and the composite is the context, not the other way round.
//: Keyed by `chipScope(p)`, not by point id -- same collision, same reason as
//: the chip cache: `p0000` exists in every batch. See chipScope().
const denseCache = new Map();     // scope -> {t: [ms], ndvi/ndmi/nbr: [...]}
let denseOn = EVIDENCE.series === 'dense';
let denseState = 'off';           // off | loading | ready | error | offline

//: Bumped when the recipe in `build_batch_dense.py` changes. An unknown version
//: falls back to live Earth Engine, the same way a stale chip bake does.
//: MUST MATCH `DENSE_BAKE_VERSION` in build_batch_dense.py. `dense3` is the
//: Sentinel-2 pixel; `dense2` was a 10 m square centred on the point and
//: `dense1` a 30 m circle, and neither is served -- an unknown version falls
//: back to live, which is how a stale sidecar stops answering a new brief.
const DENSE_BAKE_VERSION = 'dense3';

function denseBake() {
  const b = S.batch && S.batch.dense;
  return (b && b.version === DENSE_BAKE_VERSION) ? b : null;
}

/** This point's baked dense series, or null. Sidecar next to the batch, so it
 *  needs the batch to have been FETCHED — a dropped-in file has no base URL. */
function denseUrl(p) {
  const b = denseBake();
  if (!b || !p || !S.batchUrl) return null;
  const base = S.batchUrl.slice(0, S.batchUrl.lastIndexOf('/') + 1);
  return base + b.dir + '/' + encodeURIComponent(p.id) + '.json'
       + (b.built ? '?v=' + b.built : '');    // same cache buster as the sprite
}

function denseNote(state, detail) {
  denseState = state;
  const b = $('ev-dense-btn');
  if (b) {
    b.classList.toggle('on', denseOn && state === 'ready');
    b.classList.toggle('busy', state === 'loading');
    if (state === 'loading') b.innerHTML = SPIN + ' all observations';
    else b.textContent = 'all observations';
    if (detail) b.title = detail;
  }
}

/** One Earth Engine call: mean reflectance in a 60 m circle at the point, for
 *  every scene that is not cloud or shadow there.
 *
 *  Deliberately NOT the s2cloudless join the composites use. The join is what
 *  made a first attempt at this take 100 s -- it has to materialise a pair per
 *  scene over nine years -- and `MSK_CLDPRB` is the same s2cloudless product
 *  already carried as a band of the SR scene. For a per-scene point series
 *  that is the same mask for none of the cost. */
function denseFetch(p) {
  const url = denseUrl(p);
  if (url) {
    // The baked path. A 404 or a malformed sidecar drops through to Earth
    // Engine rather than failing, exactly as a missing sprite does.
    return fetch(url).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(d => {
      if (!d || !Array.isArray(d.t)) throw new Error('malformed sidecar');
      return d;
    }).catch(() => denseFetchLive(p));
  }
  return denseFetchLive(p);
}

function denseFetchLive(p) {
  const years = evYears();
  if (!years.length) return Promise.reject(new Error('this batch declares no years'));
  if (!EE.ready) return Promise.reject(new Error('not connected'));
  const pt = ee.Geometry.Point([p.lon, p.lat]);
  // THE PIXEL, not a neighbourhood and not a square around the point.
  // `reduceRegion` over the point at scale 10 is the value of the Sentinel-2
  // pixel containing it, in the granule's own grid -- the same pixel the app
  // outlines in yellow. See build_batch_dense.py: this read a 30 m radius
  // circle at 20 m until 2026-08-31 (~28x the area of the call), then a 10 m
  // square centred on the point, which straddles four pixels and is none.
  const start = ee.Date.fromYMD(years[0], 1, 1);
  const end = ee.Date.fromYMD(years[years.length - 1] + 1, 1, 1);
  const col = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterDate(start, end).filterBounds(pt)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 85));
  const masked = col.map(im => {
    const scl = im.select('SCL');
    const bad = scl.eq(3).or(scl.gte(8).and(scl.lte(11)));
    return im.updateMask(im.select('MSK_CLDPRB').lt(40).and(bad.not()))
             .select(['B4', 'B8', 'B11', 'B12']);
  });
  const fc = ee.FeatureCollection(masked.map(im => {
    const v = ee.Image(im).reduceRegion(ee.Reducer.mean(), pt, 10);
    return ee.Feature(null, v.set('t', ee.Image(im).date().millis()));
  })).filter(ee.Filter.notNull(['B8']));
  return new Promise((ok, bad) => {
    fc.reduceColumns(ee.Reducer.toList(5), ['t', 'B4', 'B8', 'B11', 'B12'])
      .evaluate((res, err) => {
        if (!res || !res.list) { bad(new Error(String(err || 'no rows'))); return; }
        const nd = (a, b) => (a + b === 0 ? null
                              : Math.round((a - b) / (a + b) * 1e4) / 1e4);
        const rows = res.list.filter(r => r.every(v => v !== null && v !== undefined))
          .sort((a, b) => a[0] - b[0]);
        ok({
          t: rows.map(r => r[0]),
          ndvi: rows.map(r => nd(r[2], r[1])),
          ndmi: rows.map(r => nd(r[2], r[3])),
          nbr:  rows.map(r => nd(r[2], r[4]))
        });
      });
  });
}

function toggleDense() {
  if (!EE.ready && !denseBake() && !denseOn) {
    denseNote('offline', 'This batch has no baked dense series, so this one '
      + 'part of the chart needs Earth Engine. Connect in the Earth Engine card.');
    setCard('b-ee', true);
    return;
  }
  denseOn = !denseOn;
  const p = S.points[S.i];
  if (!denseOn || !p) { denseNote('off'); renderEvidenceChart(p); return; }
  if (denseCache.has(chipScope(p))) {
    denseNote('ready', denseCache.get(chipScope(p)).t.length + ' clear observations');
    renderEvidenceChart(p);
    return;
  }
  denseNote('loading');
  const id = p.id, scope = chipScope(p);
  denseFetch(p).then(d => {
    denseCache.set(scope, d);
    if (S.points[S.i] && S.points[S.i].id !== id) return;
    denseNote('ready', d.t.length + ' clear observations');
    renderEvidenceChart(S.points[S.i]);
  }).catch(err => {
    if (S.points[S.i] && S.points[S.i].id !== id) return;
    denseNote('error', 'Dense series failed: ' + (err && err.message || err));
  });
}

function denseFor(p) {
  if (!denseOn || !p) return null;
  const d = denseCache.get(chipScope(p));
  return (d && d.t.length) ? d : null;
}

/** The setting is sticky across points; the data is not. Left on, the next
 *  point fetches its own series rather than silently showing nothing. */
function ensureDense(p) {
  if (EVIDENCE.series === 'off' || !denseOn || !p) {
    denseNote(denseOn ? denseState : 'off'); return;
  }
  if (denseCache.has(chipScope(p))) {
    denseNote('ready', denseCache.get(chipScope(p)).t.length + ' clear observations');
    return;
  }
  if (!EE.ready && !denseUrl(p)) { denseNote('offline'); return; }
  denseNote('loading');
  const id = p.id, scope = chipScope(p);
  denseFetch(p).then(d => {
    denseCache.set(scope, d);
    if (!S.points[S.i] || S.points[S.i].id !== id) return;
    denseNote('ready', d.t.length + ' clear observations');
    renderEvidenceChart(S.points[S.i]);
  }).catch(err => {
    if (!S.points[S.i] || S.points[S.i].id !== id) return;
    denseNote('error', 'Dense series failed: ' + (err && err.message || err));
  });
}

/** Four gridlines and their labels down the left of a plot.
 *
 *  The evidence chart and the spectral profile emitted this identically, which
 *  is two definitions of what a tick looks like: change the label precision in
 *  one and the two plots stacked in the same panel disagree about it. The only
 *  difference was the range and the value->y function, so those are arguments.
 */
function yAxisSVG(lo, hi, toY, geom) {
  let g = '';
  for (let k = 0; k <= 3; k++) {
    const v = lo + (hi - lo) * k / 3, y = toY(v).toFixed(1);
    g += '<line class="grid" x1="' + geom.ml + '" y1="' + y + '" x2="'
       + (geom.W - geom.mr) + '" y2="' + y + '"/>'
       + '<text class="tick" x="' + (geom.ml - 4) + '" y="'
       + (toY(v) + 3).toFixed(1) + '" text-anchor="end">' + v.toFixed(2)
       + '</text>';
  }
  return g;
}

function renderEvidenceChart(p) {
  const el = $('ev-chart');
  const t = evTimeline(p);
  const years = evYears();
  if (!t || !years.length) { el.innerHTML = ''; return; }
  const series = (t[evSeries] || []).map(v => (v === null ? null : Number(v)));
  const dense = denseFor(p);
  const vals = series.filter(v => v !== null && isFinite(v));
  if (!vals.length && !dense) {
    el.innerHTML = '<div class="ev-none">' + liveTimelineNote(p,
      'No cloud-free growing-season composite is available for this 10 m label '
      + 'square.') + '</div>';
    return;
  }

  const W = 300, H = 132, ml = 32, mr = 8, mt = 8, mb = 20;
  const iw = W - ml - mr, ih = H - mt - mb;
  const y0 = years[0], y1 = years[years.length - 1];
  const fracYear = ms => {
    const d = new Date(ms);
    const a = Date.UTC(d.getUTCFullYear(), 0, 1);
    const b = Date.UTC(d.getUTCFullYear() + 1, 0, 1);
    return d.getUTCFullYear() + (ms - a) / (b - a);
  };
  const dv = dense ? (dense[evSeries] || []).filter(v => v !== null && isFinite(v)) : [];
  const all = vals.concat(dv);
  const lo0 = Math.min(...all), hi0 = Math.max(...all);
  const pad = (hi0 - lo0) * 0.15 || 0.05;
  const lo = lo0 - pad, hi = hi0 + pad;
  const x = y => ml + ((y - y0) / Math.max(1, y1 - y0)) * iw;
  const yp = v => mt + (1 - (v - lo) / (hi - lo)) * ih;

  let g = yAxisSVG(lo, hi, yp, { W, ml, mr });
  years.forEach(yr => {
    g += '<text class="tick" x="' + x(yr).toFixed(1) + '" y="' + (H - 5)
       + '" text-anchor="middle">' + ("'" + String(yr).slice(2)) + '</text>';
  });
  // The two dates the label is about, marked. Everything on this chart is in
  // service of that call and the eye should not have to count ticks.
  for (const { year: yr } of SCHEME.dates) {
    if (yr < y0 || yr > y1) continue;
    g += '<line class="ev-target" x1="' + x(yr).toFixed(1) + '" y1="' + mt
       + '" x2="' + x(yr).toFixed(1) + '" y2="' + (mt + ih) + '"/>';
  }
  // The vegetation cut, where the plotted series is the one it is defined on.
  if (evSeries === 'ndvi' && 0.31 > lo && 0.31 < hi) {
    g += '<line class="ev-cut" x1="' + ml + '" y1="' + yp(0.31).toFixed(1)
       + '" x2="' + (W - mr) + '" y2="' + yp(0.31).toFixed(1) + '"/>'
       + '<text class="ev-cut-lbl" x="' + (W - mr - 2) + '" y="'
       + (yp(0.31) - 3).toFixed(1) + '" text-anchor="end">green cover \u2248 0.31</text>';
  }

  let d = '', on = false;
  const pos = {};
  years.forEach((yr, i) => {
    const v = series[i];
    if (v === null || !isFinite(v)) { on = false; return; }
    d += (on ? ' L' : 'M') + x(yr).toFixed(1) + ' ' + yp(v).toFixed(1);
    on = true;
    pos[yr] = { cx: x(yr), cy: yp(v), v, n: (t.n || [])[i], i };
  });
  g += '<path class="ev-line' + (dense ? ' faint' : '') + '" d="' + d + '"/>';

  // The dense cloud goes UNDER the annual dots: it is the fine structure and
  // they are the summary, and putting it on top hides the years the label is
  // about behind two hundred small circles.
  if (dense) {
    const dser = dense[evSeries] || [];
    let dd = '', don = false, last = null;
    for (let i = 0; i < dense.t.length; i++) {
      const v = dser[i];
      if (v === null || !isFinite(v)) { don = false; continue; }
      const fy = fracYear(dense.t[i]);
      if (fy < y0 || fy > y1 + 1) continue;
      const px = x(fy), py = yp(v);
      // A gap of more than four months is a gap, not a trend through one.
      if (don && last !== null && fy - last > 0.34) don = false;
      dd += (don ? ' L' : 'M') + px.toFixed(1) + ' ' + py.toFixed(1);
      don = true; last = fy;
      g += '<circle class="dense-dot" cx="' + px.toFixed(1) + '" cy="'
         + py.toFixed(1) + '" r="1.3"/>';
    }
    g = '<path class="dense-line" d="' + dd + '"/>' + g;
  }

  // THE DOT IS PAINTED ON THE RAMP OF THE INDEX IT IS PLOTTED ON, so colour and
  // height are the same number said twice and higher NDVI is ALWAYS greener.
  //
  // Settled three times, and the third one has a measurement behind it. AL10
  // chose the index ramp; AL11.5 switched to the chip colour so a dot could be
  // matched to its filmstrip cell; AL11.8 switched back, because a false-colour
  // mix is not the index and at some points it runs the other way. Measured over
  // all 99 points of b001 with a stretch, under SWIR1/NIR/GREEN: NDVI and
  // perceived greenness correlate positively at 84 and **negatively at 15**
  // (p0005 r=-0.85, p0056 -0.84, p0010 -0.81, p0013 -0.71) -- because red is
  // SWIR1 there, so dry-but-vegetated ground renders brown at a high NDVI. Four
  // of the first fourteen points do it, so it reads as a broken ramp rather than
  // as honest false colour.
  //
  // The cross-link that motivated AL11.5 is genuinely lost. It is worth less
  // than a colour scale the interpreter can trust without checking which scheme
  // is loaded.
  const dotCombo = indexComboForSeries(evSeries);
  for (const yr of Object.keys(pos)) {
    const q = pos[yr];
    const col = evVisColor(p, t, q.i, dotCombo);
    g += '<circle class="ev-dot' + (Number(yr) === evSelYear ? ' sel' : '')
       + '" data-year="' + yr + '" cx="' + q.cx.toFixed(1) + '" cy="'
       + q.cy.toFixed(1) + '" r="4.5"'
       // INLINE STYLE, not a `fill` attribute. In SVG a CSS *property* always
       // beats a presentation attribute, so `.ev-plot .ev-dot { fill: accent }`
       // repainted every one of these blue while the attribute sat there
       // holding the right colour -- and a test asserting `getAttribute('fill')`
       // passed throughout. The stylesheet keeps the blue as the fallback for a
       // dot whose colour cannot be computed.
       + (col ? ' style="fill:' + col + '"' : '') + '/>';
  }
  g += '<rect class="hit" x="' + ml + '" y="' + mt + '" width="' + iw
     + '" height="' + ih + '" fill="transparent" style="cursor:crosshair"/>';

  el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" '
    + 'aria-label="' + esc(evSeries.toUpperCase()) + ' by year">' + g + '</svg>'
    + '<div class="ev-tip" id="ev-tip" style="display:none"></div>'
    + (dense ? '<div class="dense-cap">' + dense.t.length + ' clear-sky '
        + 'observations in the 10 m label square, across all seasons. The annual '
        + 'composite is the faint line.'
        + '</div>' : '');
  evChartModel = { W, H, ml, iw, y0, y1, pos, x };
  wireEvChart(el);
}

function wireEvChart(el) {
  const svg = el.querySelector('svg');
  const hit = el.querySelector('.hit');
  const tip = $('ev-tip');
  if (!svg || !hit || !evChartModel) return;
  const cm = evChartModel;
  const yearAt = evt => {
    const rect = svg.getBoundingClientRect();
    const sx = (evt.clientX - rect.left) / rect.width * cm.W;
    const frac = (sx - cm.ml) / cm.iw;
    return Math.max(cm.y0, Math.min(cm.y1,
      Math.round(cm.y0 + frac * (cm.y1 - cm.y0))));
  };
  hit.addEventListener('mousemove', evt => {
    const yr = yearAt(evt);
    const q = cm.pos[yr];
    tip.style.display = '';
    tip.innerHTML = '<b>' + yr + '</b> · '
      + (q ? evSeries.toUpperCase() + ' ' + q.v.toFixed(3)
             + (q.n != null ? ' · ' + q.n + ' clear scene'
                              + (q.n === 1 ? '' : 's') : '')
           : 'no clear scene');
    const rect = svg.getBoundingClientRect();
    const wrap = el.getBoundingClientRect();
    tip.style.left = Math.max(4, Math.min(el.clientWidth - 120,
      cm.x(yr) / cm.W * rect.width + (rect.left - wrap.left) - 55)) + 'px';
  });
  hit.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
  hit.addEventListener('click', evt => selectEvYear(yearAt(evt)));
  el.querySelectorAll('.ev-dot').forEach(dot =>
    dot.addEventListener('click', () => selectEvYear(Number(dot.dataset.year))));
}

/** The sync hub. Selecting a year drives the chart highlight, the spectral
 *  spotlight, the chip filmstrip, the Wayback A/B release, and the
 *  `When did it change?` selector — one year, one meaning, everywhere. */
function selectEvYear(year, opts) {
  const quiet = !!(opts && opts.quiet);
  evSelYear = (evSelYear === year && !quiet) ? null : year;
  document.querySelectorAll('#ev-chart .ev-dot').forEach(dot =>
    dot.classList.toggle('sel', Number(dot.dataset.year) === evSelYear));
  document.querySelectorAll('#ev-strip .chip').forEach(c => {
    const sel = Number(c.dataset.year) === evSelYear;
    c.classList.toggle('sel', sel);
    if (sel) c.scrollIntoView({ block: 'nearest', inline: 'center' });
  });
  renderSpectral();
  if (evSelYear == null || quiet) return;
  // Drive the imagery. The Wayback release nearest that year is what the
  // interpreter would otherwise hunt for in a dropdown of eighty dates.
  if (wb.loaded && wb.on) {
    const idx = wbNearestRelease(evSelYear + '-07-01');
    if (idx != null && idx !== wb.idx) {
      wb.idx = idx;
      const sel = $('wb-select');
      if (sel) sel.value = String(idx);
      const src = map && map.getSource(WB_SOURCE);
      const r = wb.releases[idx];
      if (src && src.setTiles && r) src.setTiles([r.tileUrl]);
      if (wb.refreshMeta) wb.refreshMeta();
    }
  }
  // ...and the change-year answer, when the form is asking for one.
  if ($('sec-year').style.display !== 'none') {
    const asStr = String(evSelYear);
    if (CHANGE_YEARS.indexOf(asStr) >= 0 && cur.year !== asStr) setYear(asStr);
  }
}

// ── the spectral profile ────────────────────────────────────────────────────
// Median reflectance against band wavelength, one polyline per year. Ported
// unchanged in shape from the inspector because it reads the same payload —
// and because it is the best available instrument for the Cropland / Nature
// boundary, which the ledger's standing verdict says caps change-F1. A cropped
// field and rough grazing look the same in a 10 m RGB chip and separate cleanly
// in SWIR.
const SPEC_BANDS = [
  { key: 'B2',  wl: 492,  name: 'Blue' },
  { key: 'B3',  wl: 560,  name: 'Green' },
  { key: 'B4',  wl: 665,  name: 'Red' },
  { key: 'B8',  wl: 833,  name: 'NIR' },
  { key: 'B11', wl: 1614, name: 'SWIR1' },
  { key: 'B12', wl: 2202, name: 'SWIR2' }
];
let SPEC_HIDE = new Set();

function specYearColor(i, n) {
  const t = n <= 1 ? 0 : i / (n - 1);
  const stops = [[37, 99, 235], [13, 148, 136], [234, 179, 8], [215, 48, 39]];
  const seg = t * (stops.length - 1);
  const k = Math.min(stops.length - 2, Math.floor(seg));
  const f = seg - k;
  const c = (a, b) => Math.round(a + (b - a) * f);
  const [r, g, b] = [0, 1, 2].map(j => c(stops[k][j], stops[k + 1][j]));
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}

function renderSpectral() {
  const el = $('ev-spectral'), leg = $('ev-spec-legend');
  if (!el) return;
  const p = S.points[S.i];
  const t = evTimeline(p);
  const years = evYears();
  if (!t || !t.bands || !years.length) { el.innerHTML = ''; if (leg) leg.innerHTML = ''; return; }
  // Stored 0-10000 scaled, as S2 SR is; /10000 puts reflectance on 0-1.
  const rows = years.map((yr, i) => ({
    yr, i,
    vals: SPEC_BANDS.map(b => {
      const v = (t.bands[b.key] || [])[i];
      return v == null ? null : v / 10000;
    })
  })).filter(r => r.vals.some(v => v != null));
  if (!rows.length) {
    el.innerHTML = '<div class="ev-none">'
      + liveTimelineNote(p, 'No cloud-free spectra here.') + '</div>';
    if (leg) leg.innerHTML = '';
    return;
  }

  const W = 300, H = 140, ml = 34, mr = 8, mt = 8, mb = 24;
  const iw = W - ml - mr, ih = H - mt - mb;
  const wls = SPEC_BANDS.map(b => b.wl);
  const wmin = Math.min(...wls), wmax = Math.max(...wls);
  const xw = wl => ml + (wl - wmin) / (wmax - wmin) * iw;
  const yv = v => mt + (1 - v / 0.6) * ih;    // 0..0.6 covers land reflectance

  let g = yAxisSVG(0, 0.6, yv, { W, ml, mr });
  SPEC_BANDS.forEach(b => {
    const bx = xw(b.wl);
    g += '<line class="grid" x1="' + bx.toFixed(1) + '" y1="' + mt + '" x2="'
       + bx.toFixed(1) + '" y2="' + (mt + ih) + '" style="opacity:.5"/>'
       + '<text class="band-lbl" x="' + bx.toFixed(1) + '" y="' + (mt + ih + 10)
       + '">' + b.key + '</text>';
  });
  const n = years.length;        // not rows: live years arrive out of order
  rows.forEach(r => {
    if (SPEC_HIDE.has(r.yr)) return;
    const col = specYearColor(r.i, n);
    let d = '', on = false; const pts = [];
    SPEC_BANDS.forEach((b, bi) => {
      const v = r.vals[bi];
      if (v == null) { on = false; return; }
      const px = xw(b.wl), py = yv(Math.min(v, 0.6));
      d += (on ? ' L' : 'M') + px.toFixed(1) + ' ' + py.toFixed(1);
      pts.push([px, py]); on = true;
    });
    const cls = 'spec-line'
      + (evSelYear === r.yr ? ' sel' : (evSelYear != null ? ' dim' : ''));
    g += '<path class="' + cls + '" stroke="' + col + '" d="' + d + '"/>';
    if (evSelYear === r.yr)
      pts.forEach(q => { g += '<circle class="spec-dot" cx="' + q[0].toFixed(1)
        + '" cy="' + q[1].toFixed(1) + '" r="2.4" fill="' + col + '"/>'; });
  });
  el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img">' + g + '</svg>';

  if (leg) {
    leg.innerHTML = rows.map(r =>
      '<label class="' + (SPEC_HIDE.has(r.yr) ? 'dim' : '') + '" data-year="'
      + r.yr + '"><span class="sl-sw" style="background:'
      + specYearColor(r.i, n) + '"></span>' + r.yr + '</label>').join('');
    leg.querySelectorAll('label').forEach(lb =>
      lb.addEventListener('click', () => {
        const y = Number(lb.dataset.year);
        if (SPEC_HIDE.has(y)) SPEC_HIDE.delete(y); else SPEC_HIDE.add(y);
        renderSpectral();
      }));
  }
}

//: Whether anything goes in the evidence section of the panel at all.
const USES_EVIDENCE = EVIDENCE.spectral || EVIDENCE.series !== 'off'
  || EVIDENCE.chips || EVIDENCE.maps.length > 0;

// ── the whole evidence block ────────────────────────────────────────────────
function renderEvidence(p) {
  const sec = $('sec-evidence');
  if (!sec) return;
  const baked = !!(p && p.evidence) || !!evSchema();
  const on = USES_EVIDENCE && (baked || EE.ready);
  const charts = EVIDENCE.spectral || EVIDENCE.series !== 'off'
    || (EVIDENCE.maps.length > 0 && baked);
  // An unbaked batch used to hide this section with nothing to say why.
  $('ev-off').style.display =
    (charts || EVIDENCE.chips) && !on && CFG.evidence && eeMode() !== 'off' ? '' : 'none';
  sec.style.display = on && charts ? '' : 'none';
  $('ev-mod-spectral').style.display = EVIDENCE.spectral ? '' : 'none';
  $('ev-mod-series').style.display = EVIDENCE.series === 'off' ? 'none' : '';
  $('ev-values-fold').style.display = EVIDENCE.maps.length && baked ? '' : 'none';
  // The chip controls sit on top of the imagery. A batch with no evidence in it
  // has no filmstrip, so it does not get the controls for one either.
  $('ev-film').style.display = (EVIDENCE.chips && on && evYears().length) ? '' : 'none';
  if (!on) return;
  evSelYear = null;
  // The dense series first, so its request — a static sidecar, or one Earth
  // Engine call — is in flight while the rest of the panel paints. Everything
  // below is synchronous and reads baked numbers.
  ensureDense(p);
  if (EVIDENCE.spectral || EVIDENCE.series !== 'off') ensureLiveTimeline(p);
  renderSpectral();
  renderEvidenceChart(p);
  renderEvidenceValues(p);
  if (EVIDENCE.chips) renderChips(p);
  const v = $('ev-version');
  if (v) {
    const ver = S.batch && S.batch.evidence_version;
    v.textContent = '';
    v.title = ver ? 'Evidence data version: ' + ver : '';
  }
}

function syncSeriesButtons() {
  const el = $('ev-series');
  if (!el) return;
  el.querySelectorAll('button[data-series]').forEach(x =>
    x.classList.toggle('on', x.dataset.series === evSeries));
}

function buildEvidenceControls() {
  const el = $('ev-series');
  if (!el) return;
  el.innerHTML = evSeriesList().map(s =>
    '<button data-series="' + s.key + '" title="' + esc(s.tip) + '"'
    + (s.key === evSeries ? ' class="on"' : '') + '>' + s.label + '</button>').join('')
    + '<button id="ev-dense-btn" class="dense" title="Show every usable '
    + 'Sentinel-2 observation in the 10 m label square. Within-year cycles can '
    + 'help separate cultivated fields from permanent pasture or rough grazing.'
    + '"' + (EVIDENCE.series === 'dense' ? '' : ' hidden') + '>all observations</button>';
  el.querySelectorAll('button[data-series]').forEach(b =>
    b.addEventListener('click', () => {
      evSeries = b.dataset.series;
      syncSeriesButtons();
      renderEvidenceChart(S.points[S.i]);
    }));
  $('ev-dense-btn').addEventListener('click', () => toggleDense());
}
