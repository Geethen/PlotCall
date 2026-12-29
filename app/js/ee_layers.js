// Earth Engine map layers: what is offered, showing one, and its errors.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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

/** The analysis box for the current point: the 5 km cell with a little air. */
function eeBox(p) {
  const km = (p.cell_km || 5) * 1.4;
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
const USER_LAYERS = (CFG.layers || []).filter(l => !l.basemap).map(userLayerSpec);

/** Does this campaign use Earth Engine for anything at all? */
const USES_EE = !!(EVIDENCE.maps.length || EVIDENCE.spectral || EVIDENCE.chips
  || EVIDENCE.series !== 'off' || USER_LAYERS.some(l => l.build));

/** Every layer, flattened, so lookups by key stay simple. */
const EE_LAYERS = {};
for (const l of USER_LAYERS) EE_LAYERS[l.key] = l;
for (const [group, preset] of Object.entries(EE_PRESETS))
  for (const l of preset.layers) EE_LAYERS[l.key] = Object.assign({ group }, l);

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
// The mapid is minted per point, so the collection reductions run over a 7 km
// box rather than over the globe at every tile. It is also re-minted when the
// point changes, which is why the layer is torn down rather than hidden.
const eeActive = { key: null, layerId: null, forPoint: null, gen: 0 };

function eeLayerId() { return 'ee-active'; }

function eeClearLayer() {
  const id = eeLayerId();
  if (map && map.getLayer(id)) map.removeLayer(id);
  if (map && map.getSource(id)) map.removeSource(id);
  eeActive.layerId = null;
  eeActive.forPoint = null;
}

function eeSelectLayer(key) {
  // Radio, not checkbox: two semi-transparent global rasters stacked on the
  // imagery is not two priors, it is a colour soup.
  eeActive.key = (eeActive.key === key) ? null : key;
  document.querySelectorAll('[data-ee]').forEach(b =>
    b.classList.toggle('on', b.dataset.ee === eeActive.key));
  eeClearLayer();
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
  const p = point || S.points[S.i];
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
  image.getMap(vis, (m, failure) => {
    if (gen !== eeActive.gen) { perfCount('stale'); return; }   // newer point asked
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
    eeClearLayer();
    map.addSource(eeLayerId(), { type: 'raster', tiles: [m.urlFormat],
                                 tileSize: 256 });
    map.addLayer({ id: eeLayerId(), type: 'raster', source: eeLayerId(),
      paint: { 'raster-opacity': $('ee-opacity').value / 100 } }, ANCHOR_OVERLAY);
    eeActive.layerId = eeLayerId();
    eeActive.forPoint = p.id;
    eeActive.tiles = m.urlFormat;     // kept so a tile error can be read back
    eeLayerNote('');
  });
}

/** A layer the browser draws itself. It covers the whole map, so it is added
 *  once and left alone as the point changes. */
function showBrowserLayer(spec) {
  if (map.getLayer(eeLayerId())) return;
  const gen = ++eeActive.gen;
  Promise.resolve(spec.prepare ? spec.prepare() : null).then(() => {
    if (gen !== eeActive.gen || eeActive.key !== spec.key) return;
    eeClearLayer();
    map.addSource(eeLayerId(), spec.source());
    map.addLayer({ id: eeLayerId(), type: 'raster', source: eeLayerId(),
      paint: { 'raster-opacity': $('ee-opacity').value / 100 } }, ANCHOR_OVERLAY);
    eeActive.layerId = eeLayerId();
    eeLayerNote('');
  }).catch(err => {
    if (gen === eeActive.gen) eeLayerNote('<b>' + esc(spec.label) + '</b> could not be drawn: '
      + esc(String(err && err.message || err)));
  });
}

/** Provenance and legend for the active layer. Nothing goes on screen without
 *  its end year: a 2021 dataset asked a 2024 question answers 2021. */
/** The × hides the box for the current layer only; the layer stays on, and
 *  choosing another layer shows its legend again. */
var legendDismissedFor = null;
function renderEELegend() {
  const el = $('ee-legend'), box = $('ee-legend-box');
  if (!el || !box) return;
  const spec = EE_LAYERS[eeActive.key];
  $('ee-op-row').style.display = spec ? '' : 'none';
  if (!spec) {
    el.innerHTML = ''; box.style.display = 'none'; legendDismissedFor = null;
    eeLayerNote(''); return;
  }
  if (legendDismissedFor !== eeActive.key) legendDismissedFor = null;
  $('ee-legend-title').textContent = spec.label;
  box.style.display = legendDismissedFor ? 'none' : '';
  el.innerHTML = '<div class="ee-prov">'
    + (spec.end ? 'ends <b>' + spec.end + '</b> · ' : '')
    + [spec.res, spec.cover].filter(Boolean).map(esc).join(' · ') + '</div>'
    + spec.legend()
    + (spec.end && spec.end < SCHEME.last.year
       ? '<div class="ee-stale">This stops before ' + esc(SCHEME.last.label)
         + '. Absence here is not evidence of stability after '
         + spec.end + '.</div>'
       : '');
  syncLegendBox();
}

/** Bottom-align the legend box with the controls stack, which is top-anchored
 *  and changes height when its cards open or collapse. */
function syncLegendBox() {
  const box = $('ee-legend-box'), ctrl = $('ctrl-right'), m = $('map');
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
  if (spec && spec.source) {          // not Earth Engine: no roles to advise on
    eeLayerNote('<b>' + esc(spec.label) + '</b>: some of this layer did not load'
      + (err.status ? ' (HTTP ' + esc(String(err.status)) + ')' : '')
      + (err.message ? '<br><i>' + esc(err.message) + '</i>' : '')
      + '<br>If it stays empty, check the address, and that its server allows other '
      + 'websites to read it (CORS). Do not read a gap as "nothing here".');
    return;
  }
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
}

/** Called from goTo: the overlay follows the point rather than being minted
 *  once over the globe. */
function eeOnPointChange(p) {
  if (!EE.ready || !eeActive.key) return;
  eeShowLayer(p);
}
