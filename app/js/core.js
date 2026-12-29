// Settings, saved state, the queue of unsent labels, and small helpers.
// Everything after this file uses it.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ════════════════════════════════════════════════════════════════════════════
// The labelling app
//
// WHAT THIS IS FOR
// ----------------
// An ecologist opens a batch of candidate samples and classifies the majority
// land cover in each yellow 10 m Sentinel-2 square for 2018 and 2024. The pair
// is the transition label the model trains on. Wayback supplies the two dates:
// the 2018-vs-2024 swipe is the instrument, not a decoration.
//
// THREE THINGS IN HERE ARE DESIGN, NOT TASTE:
//
//  1. BATCHES ARE SMALL AND SEQUENTIAL. AL4 measured the same 2,000
//     acquisitions at -0.003 change-F1 delivered as one batch and +0.031 as
//     twenty. A one-shot campaign throws the model-in-the-loop half away. So
//     the app is built around a batch of ~100 that gets finished and synced,
//     not an infinite queue.
//  2. THE MODEL'S OPINION IS HIDDEN BY DEFAULT. The two map errors the user can
//     see are ones where the model is *confident and wrong* (bare ground read as
//     built-up, AL-T). Showing a posterior next to the buttons would launder
//     that error into the label set.
//  3. THREE SPATIAL UNITS HAVE DIFFERENT JOBS. The yellow 10 m Sentinel-2
//     square is the unit being labelled by majority cover. The white 100 m
//     square is a scale guide only, and the dashed 5 km sampling square from
//     PATCH_SAMPLING.md provides selection and landscape context only.
// ════════════════════════════════════════════════════════════════════════════

const CFG = Object.assign({
  // Google Apps Script Web App URL ("Deploy > New deployment > Web app").
  // Empty => the app stays fully local and you export files by hand.
  sheetUrl: '',
  // Earth Engine sign-in (optional). Defaults only: the panel takes both, keeps
  // them per browser, and needs the project from whoever signs in. The client id
  // is a deployment-wide OAuth *Web application* id -- see the EE section below.
  eeClientId: '',
  eeProject: '',
  // How this page gets its Earth Engine token. 'auto' takes one from the
  // deployment's service account when there is one and falls back to the
  // sign-in button when there is not; 'service' and 'oauth' pin one of the two;
  // 'off' drops the connection entirely. See the service-account note below.
  eeAuthMode: 'auto',
  // Where a service-account token comes from. Empty => the Apps Script web app
  // already in `sheetUrl`, which is where Code.gs serves it from.
  eeTokenUrl: '',
  // Shared secret matching SUBMIT_TOKEN in Code.gs. Not a secret -- it ships in
  // this page -- but it stops anyone who merely finds the /exec URL from writing
  // to the sheet. Empty on both sides disables the check.
  submitToken: '',
  // Where the batch manifest lives, relative to this file.
  manifest: 'batches/index.json',
  // Zoom the map jumps to for each new point.
  pointZoom: 15,
  campaign: 'recover-habloss',
  // [{ id, name }] -- the expert roster. See config.js. Empty is allowed and
  // falls back to free text, but then nothing stops four spellings of one name.
  experts: []
}, window.LABEL_APP_CONFIG || {});

// What a link may override (`?campaign=`, `?zoom=`...) is already in there:
// js/settings.js `fromLink`.

// ── the legend ──────────────────────────────────────────────────────────────
// The only legend common to habloss_main, habloss_landwater and recover
// (model_zoo.COARSE). Do not add a fourth class here without changing that map:
// a label the training frame cannot coarsen is a label that gets dropped.
//: These follow the LUCAS typology as the campaign cribsheet states it, and
//: `CRIBSHEET_URL` is linked from the legend so the full text is one click from
//: the call. Three of them were under-specified against it and one contradicted
//: it; what changed, and why each change is load-bearing:
//:
//:  * Nature gains **sand, ice and snow** and, more importantly, the carve-out
//:    that sand and rock **at a mine or a development are Artificial**. That is
//:    the §AL-T error in one sentence: bare ground is the largest map error and
//:    the model is more confident when it is wrong, so the one rule that tells
//:    an interpreter which side of it a bare pixel is on belongs on screen.
//:  * Cropland gains the exclusion that carries the whole class: **permanent
//:    pasture and grazing that is not ploughed in rotation is Nature.** Only
//:    temporary grassland inside a 1-5 year rotation is Cropland. This is the
//:    boundary the ledger says caps change-F1, and the app was silent on it.
//:  * Cropland names WHICH plantations, because "plantations" alone is the
//:    other half of the same question: B84 makes oil palm, rubber, coffee, tea,
//:    cocoa and coconut Cropland, while a stand grown for timber is in no B
//:    class and falls to Nature. A felling is therefore Nature -> Nature or
//:    Cropland -> Cropland depending on the stand, and forest cleared *to* a
//:    crop plantation is the Nature -> Cropland this campaign counts.
//:  * Artificial loses **"urban green inside the built fabric"**, which the
//:    cribsheet does not support -- LUCAS codes a park by its cover. What it
//:    does say is the opposite-looking rule that is easy to misremember as the
//:    same one: a car park or a road is Artificial *even where the cover is
//:    grass*, because the class is what the feature IS. It gains greenhouses,
//:    solar farms and dumps, which are in the typology and were nowhere here.
//:
//: `key` is the value written to the sheet; `name` is what the buttons say.
//: A plotcall.yaml `classes:` list replaces this one wholesale (js/settings.js
//: has already checked it and assigned the keys); the built-in list is the
//: protocol below and what runs with no YAML at all.
const BUILTIN_CLASSES = [
  { key: 'Nature',     name: 'Nature',     k: 'A', k2: 'Z', css: 'nature',
    hint: 'anything that is neither farmed nor built: natural forest and timber plantation, shrub, grass, permanent pasture, wetland, water, bare rock, sand, ice and snow' },
  { key: 'Cropland',   name: 'Cropland',   k: 'S', k2: 'X', css: 'cropland',
    hint: 'planted and cultivated — arable, orchards, vineyards, olive groves, crop plantations (oil palm, rubber, coffee, tea, coconut), and grassland ploughed inside a rotation' },
  { key: 'Artificial', name: 'Artificial', k: 'D', k2: 'C', css: 'artificial',
    hint: 'man-made cover: buildings, greenhouses, roads and railways over 3 m, yards and car parks, quarries and mines, dams, solar farms, dumps' }
];
const CLASSES = Array.isArray(CFG.classes) && CFG.classes.length >= 2
  ? CFG.classes : BUILTIN_CLASSES;
//: The interpretation rules under the class list, from plotcall.yaml.
const LEGEND_RULES = Array.isArray(CFG.rules) ? CFG.rules : [];

//: The dates being labelled. See js/scheme.js.
const SCHEME = makeScheme(CFG.dates || PlotCallConfig.DEFAULT_DATES);
//: Which evidence this campaign shows. No `evidence:` block means all of it.
const EVIDENCE = CFG.evidence || PlotCallConfig.ALL_EVIDENCE;
//: Years on the charts and the filmstrip when the batch was not baked.
const LIVE_YEARS = CFG.evidenceYears
  || Array.from({ length: Math.max(1, new Date().getFullYear() - 2017) }, (_, i) => 2017 + i);
/** "2018 and 2024", or "2024". */
const DATE_WORDS = SCHEME.dates.map(d => d.label).join(' and ');

//: The campaign's full class definitions, linked from the legend. Empty means
//: no link: another campaign's definitions behind this one's classes is worse.
const CRIBSHEET_URL = CFG.cribsheetUrl || '';

const ALL_FLAGS = [
  { key: 'unsure',        label: 'unsure',            k: 'U', tone: 'caution',
    tip: 'Use when you can make a best interpretation but the evidence is weak or ambiguous.' },
  { key: 'uninterpretable', label: 'cannot interpret', k: 'K', tone: 'caution',
    tip: 'No defensible class can be assigned for one or both dates. This sample will be excluded from training.' },
  { key: 'mixed',         label: 'mixed 10 m square', k: 'M', tone: 'caution',
    tip: 'The 10 m label square contains more than one class and the majority is uncertain.' },
  { key: 'imagery_gap',   label: 'imagery date gap',  k: 'G', tone: 'caution',
    tip: 'The nearest captures are far from ' + SCHEME.dates.map(d => d.label).join(' or ') + ', so what you see may reflect the date gap.' },
  { key: 'transient_change', label: 'change seen, endpoints match', k: 'T',
    tip: 'A temporary change occurred between ' + DATE_WORDS + ', but the land-cover class is the same at both endpoints.' },
  //: `where: 'call'` used to pin these two beside the Save button, on the
  //: argument that they qualify the transition read-out and are read with it.
  //: They are back with the other flags (2026-08-31, user): six flags in two
  //: places is two lists to learn, and the split put half of them below the
  //: fold. `flags-call` and its `:empty` rule stay -- the mechanism is fine, it
  //: is the assignment that was wrong.
  { key: 'interesting',   label: 'flag for review',   k: 'R',
    tip: 'Mark an unusual or difficult sample for later discussion.' }
];
//: plotcall.yaml `flags:` picks a subset by id, in the built-in order.
const FLAGS = Array.isArray(CFG.flags)
  ? ALL_FLAGS.filter(f => CFG.flags.includes(f.key)) : ALL_FLAGS;

// ── who is labelling ────────────────────────────────────────────────────────
// The identity is a *roster entry*, not a typed name, and it is part of the
// annotation key end to end: localStorage namespace, outbox key, POST group,
// sheet row. See the header comment in apps_script/Code.gs.
//
// Free text remains reachable ("someone else…") because a roster that has not
// caught up with reality must not stop an afternoon of labelling -- but it is an
// explicit choice, it is remembered, and it gets a synthesised stable id rather
// than being keyed on whatever was typed.
const ROSTER = (Array.isArray(CFG.experts) ? CFG.experts : [])
  .filter(e => e && e.id)
  .map(e => ({ id: String(e.id), name: String(e.name || e.id) }));

// Per campaign: `e1` in one roster is not `e1` in the next.
const SPACE = PlotCallConfig.space(CFG.campaign, CFG.fileId);
const EXPERT_STORE = 'recover-labels:expert:' + SPACE;

//: Letters NFKD does NOT decompose, because they are letters in their own right
//: rather than a base plus a combining mark. Without this table a name carrying
//: one slugs to the same id as the same name without it -- which is the exact
//: silent collision the roster exists to prevent, reintroduced by the fallback
//: that exists for when the roster has not caught up.
const SLUG_LETTERS = { '\u00f8': 'o', '\u00e6': 'ae', '\u00e5': 'a',
                       '\u00df': 'ss', '\u0111': 'd', '\u00f0': 'd',
                       '\u00fe': 'th', '\u0142': 'l', '\u0131': 'i',
                       '\u0153': 'oe' };

/** A stable id for an off-roster name: lower-cased, transliterated,
 *  punctuation-stripped, so one person typing their name four ways is one
 *  expert rather than four -- and is not merged with a different one.
 *
 *  It is still only a fallback. Two different people with the same name slug to
 *  one id and nothing here can tell: the roster in config.js is the answer to
 *  that, and this is the answer to somebody who is not on it yet. */
function slugExpert(name) {
  const s = String(name).toLowerCase()
    .replace(/[^\u0000-\u007f]/g,
             ch => (ch in SLUG_LETTERS ? SLUG_LETTERS[ch] : ch))
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return 'x-' + (s || 'anon');
}

const Expert = {
  cur: null,                       // { id, name } or null
  id() { return Expert.cur ? Expert.cur.id : ''; },
  name() { return Expert.cur ? Expert.cur.name : ''; },
  /** Roster display name for an id, falling back to the id itself. A second
   *  reader is told *who* holds a point, and `labelled` only returns the id. */
  nameOf(id) {
    const hit = ROSTER.find(e => e.id === id);
    return hit ? hit.name : (id || 'someone');
  },
  set(id, name) {
    if (!id) { Expert.cur = null; return null; }
    const known = ROSTER.find(e => e.id === id);
    Expert.cur = { id, name: (known ? known.name : (name || id)) };
    try { localStorage.setItem(EXPERT_STORE, JSON.stringify(Expert.cur)); }
    catch (e) { /* private mode */ }
    return Expert.cur;
  },
  /** URL parameter wins (that is what a per-person bookmark is for), then what
   *  this browser was last told, then nothing -- and nothing blocks the batch. */
  restore() {
    const q = new URLSearchParams(location.search);
    const want = q.get('expert') || q.get('expert_id');
    if (want) {
      const known = ROSTER.find(e => e.id === want);
      return Expert.set(want, known ? known.name : want);
    }
    try {
      const s = JSON.parse(localStorage.getItem(EXPERT_STORE) || 'null');
      // Off the roster and not a typed-in name (`x-`): this person has been
      // removed, or the ids changed. Ask, rather than file under a stranger.
      if (s && s.id && (!ROSTER.length || ROSTER.some(e => e.id === s.id)
                        || String(s.id).startsWith('x-')))
        return Expert.set(s.id, s.name);
    } catch (e) { /* private mode, or an older build's plain string */ }
    // One name is no question, and nobody trying a demo has one to give.
    // Never on a shared site: a visitor's labels would be filed under that name.
    if ((CFG.localServer && ROSTER.length === 1) || (CFG.demo && ROSTER.length))
      return Expert.set(ROSTER[0].id);
    return null;
  }
};

// ── state ───────────────────────────────────────────────────────────────────
//: Whether this batch's own saved calls have come back from the sheet yet.
//: 'pending' and 'failed' are what let the export tell "not fetched yet" apart
//: from "nothing labelled", which read identically before.
const LabelPull = { batch: null, state: 'idle', err: '' };

const S = {
  batch: null,        // { batch_id, campaign, channel, points:[...] }
  batchUrl: '',       // where it was fetched from; baked chip paths are
                      // relative to it, and a dropped file has none
  points: [],
  i: 0,
  labels: {},         // point id -> label record
  drafts: {},         // point id -> a partial call, so Defer never loses one
  manifest: [],
  others: {},         // point id -> [expert ids who hold it in the sheet]
  queue: 'mine',      // which queue Enter walks: 'mine' | 'second' | 'all'
  fullOverlap: false, // every point read by every expert -> one queue, not two
  syncing: false,
  tStart: 0,          // when the current point was first shown
  awayMs: 0,          // time this point spent with the tab hidden
  hiddenAt: 0,
  history: []         // visit order, so a mis-keyed save can be walked back
};

// `seconds_on_point` prices the campaign in interpreter-days, so it has to be
// time on the point rather than time on the clock: a lunch break with the tab
// open used to land in the median.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) S.hiddenAt = Date.now();
  else if (S.hiddenAt) { S.awayMs += Date.now() - S.hiddenAt; S.hiddenAt = 0; }
});
function secondsOnPoint() {
  const away = S.awayMs + (S.hiddenAt ? Date.now() - S.hiddenAt : 0);
  return Math.max(0, Math.round((Date.now() - S.tStart - away) / 1000));
}

// ── storage ─────────────────────────────────────────────────────────────────
// Everything is kept in localStorage as well as pushed to the sheet, so a
// dropped connection or a closed tab never costs an afternoon of interpretation.
//
// Namespaced by expert, so switching identity opens a separate workspace rather
// than blending two people's calls into one local record. A shared namespace
// would let expert B open a batch, see A's answers pre-filled, and re-save them
// as their own -- which is a confirmation measurement wearing an agreement
// measurement's clothes.
const LS = {
  key: b => 'recover-labels:' + SPACE + ':' + Expert.id() + ':' + b,
  load(b) { try { return JSON.parse(localStorage.getItem(LS.key(b)) || '{}'); }
            catch (e) { return {}; } },
  save(b, obj) { try { localStorage.setItem(LS.key(b), JSON.stringify(obj)); }
                 catch (e) { console.warn('localStorage full', e); } },
  //: Partial calls, kept apart from finished labels so a draft can never be
  //: mistaken for a saved row by anything that counts progress.
  draftKey: b => 'recover-labels:draft:' + SPACE + ':' + Expert.id() + ':' + b,
  loadDrafts(b) { try { return JSON.parse(localStorage.getItem(LS.draftKey(b)) || '{}'); }
                  catch (e) { return {}; } },
  saveDrafts(b, obj) { try { localStorage.setItem(LS.draftKey(b), JSON.stringify(obj)); }
                       catch (e) { /* private mode, or full */ } }
};

// ── the outbox ──────────────────────────────────────────────────────────────
// Unsent rows live HERE, not in the current batch's state, because a labeller
// who does half of batch A, switches to B and closes the tab must not have
// silently failed to deliver those rows. The earlier per-batch dirty set was
// rebuilt on every adoptBatch(), so A's unsent rows became unreachable until
// somebody happened to reopen A.
//
// Keyed by campaign + batch + point, and holding the whole record, so a flush
// needs nothing from the current batch and can span several of them.
const Outbox = {
  // Campaigns opened from files may each have their own Sheet, so their unsent
  // labels wait apart: one queue would post one study's labels to another's.
  KEY: 'recover-labels:outbox' + (CFG.fileId ? ':' + CFG.fileId : ''),
  _cache: null,
  //: Keys this browser refused to store, held in this tab's memory only.
  _unsaved: new Set(),
  all() { return Outbox._cache || Outbox.refresh(); },
  /** Read the queue again. EVERY TAB SHARES IT: a tab that wrote back its own
   *  copy would erase what another tab had queued since. A row that has not
   *  changed stays the same object, because sendGroup compares by identity. */
  refresh() {
    const mine = Outbox._cache || {};
    let stored;
    try { stored = JSON.parse(localStorage.getItem(Outbox.KEY) || '{}'); }
    catch (e) { return (Outbox._cache = mine); }
    for (const [k, rec] of Object.entries(stored))
      if (mine[k] && mine[k].labelled_at === rec.labelled_at) stored[k] = mine[k];
    for (const k of Outbox._unsaved) if (mine[k]) stored[k] = mine[k];
    return (Outbox._cache = stored);
  },
  /** False when the browser would not store it (full, or private mode). */
  _flush() {
    try {
      localStorage.setItem(Outbox.KEY, JSON.stringify(Outbox._cache));
      Outbox._unsaved.clear();
      return true;
    } catch (e) { console.warn('localStorage full', e); return false; }
  },
  //: The sheet's key, exactly. Two experts holding the same point in the same
  //: batch are two rows there and must be two entries here, or one of them is
  //: dropped before it is ever sent.
  key: r => [r.campaign, r.batch_id, r.point_id, r.expert_id || ''].join('\u0000'),
  // A demo label must never wait here: the queue is shared by every campaign on
  // this address, and the next one with a backend would send it.
  /** True once the label is safely stored. */
  add(rec) {
    if (CFG.demo) return true;
    const k = Outbox.key(rec);
    Outbox.refresh()[k] = rec;
    Outbox._unsaved.add(k);
    return Outbox._flush();
  },
  drop(keys) {
    const all = Outbox.refresh();
    for (const k of keys) { delete all[k]; Outbox._unsaved.delete(k); }
    Outbox._flush();
  },
  size() { return Object.keys(Outbox.all()).length; },
  /** Unsent rows grouped by (campaign, batch, expert), one POST each.
   *
   *  The expert is in the grouping, not merely in the rows: the POST carries one
   *  `expert_id` for the activity log, and the acknowledgement comes back as a
   *  list of `point_id`s. Grouping two identities into one POST would attribute
   *  the write to whichever happened to be current, and a point held by both
   *  would be acknowledged once and dropped twice.
   */
  groups() {
    const by = {};
    for (const [k, rec] of Object.entries(Outbox.all())) {
      const who = rec.expert_id || '';
      const g = rec.campaign + '\u0000' + rec.batch_id + '\u0000' + who;
      (by[g] = by[g] || { campaign: rec.campaign, batch_id: rec.batch_id,
                          expert_id: who, labeller: rec.labeller || '',
                          keys: [], rows: [] });
      by[g].keys.push(k);
      by[g].rows.push(rec);
    }
    return Object.values(by);
  }
};

// ── instrumentation, behind ?debug=1 ────────────────────────────────────────
// The budgets Phase 3 was written against: keystroke and click feedback under
// 100 ms, local Save & Next under 150 ms, cached next-point evidence under
// 500 ms, and uncached Earth Engine work never blocking labelling.
//
// Console only, and off unless asked for. There is no telemetry service and
// there is not going to be one: this is a labelling app for two people, and the
// question it has to answer is "is it slow for me, right now", which a console
// summary answers and a dashboard does not.
const DEBUG = new URLSearchParams(location.search).get('debug') === '1';
const PERF = { pointReady: [], saveAck: [], evHit: 0, evMiss: 0, stale: 0 };

function perfMark(bucket, ms) {
  if (!DEBUG) return;
  PERF[bucket].push(ms);
  if (PERF[bucket].length > 500) PERF[bucket].shift();
}
function perfCount(key) { if (DEBUG) PERF[key]++; }

function pct(values, q) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1,
    Math.floor(q * sorted.length))]);
}

function perfReport() {
  const hit = PERF.evHit + PERF.evMiss;
  console.table({
    'point ready (ms)': { p50: pct(PERF.pointReady, 0.5),
                          p95: pct(PERF.pointReady, 0.95),
                          n: PERF.pointReady.length },
    'save acknowledged (ms)': { p50: pct(PERF.saveAck, 0.5),
                                p95: pct(PERF.saveAck, 0.95),
                                n: PERF.saveAck.length },
    'evidence cache': { p50: hit ? Math.round(100 * PERF.evHit / hit) + '%' : '—',
                        p95: '', n: hit },
    'stale requests dropped': { p50: PERF.stale, p95: '', n: PERF.stale }
  });
}
if (DEBUG) {
  window.perfReport = perfReport;
  setInterval(perfReport, 60000);
  console.info('debug=1: perfReport() for p50/p95 point-ready, save '
    + 'acknowledgement, evidence cache-hit rate and dropped stale requests.');
}

// ── small helpers ───────────────────────────────────────────────────────────
function esc(s) {
  return String(s).replace(/[&<>"]/g, c =>
    ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
}
function $(id) { return document.getElementById(id); }

/** `**bold**`, `*italic*` and `[text](https://…)` from plotcall.yaml `rules:`,
 *  escaped first so a rule can never inject markup. Links are https only. */
function inlineMarkdown(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,
             '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

// ── class colours from plotcall.yaml ────────────────────────────────────────
// app.css writes --<css>, --<css>-ink and --<css>-bg by hand for the three
// built-in classes, in both themes. A YAML class gets the same three derived
// from its one `colour`: the ink darkened (light theme) or lightened (dark)
// until it reaches 4.5:1 against the panel, the background a faint tint. A
// class with no colour and no hand-written rules takes the next palette slot.
const CLASS_PALETTE = ['#2f9e44', '#f0a30a', '#d6336c', '#1c7ed6', '#7048e8',
                       '#0ca678', '#e8590c', '#868e96', '#ae3ec9'];

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbHex(rgb) {
  return '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v)))
    .toString(16).padStart(2, '0')).join('');
}
function mixRgb(a, b, t) { return a.map((v, i) => v + (b[i] - v) * t); }
function luminance(rgb) {
  const [r, g, b] = rgb.map(v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** Step `rgb` toward `toward` until it reads at 4.5:1 on `bg`. */
function readableInk(rgb, bg, toward) {
  for (let t = 0; t <= 1; t += 0.05) {
    const c = mixRgb(rgb, toward, t);
    if (contrast(c, bg) >= 4.5) return c;
  }
  return toward;
}

function classColourCSS(classes) {
  const white = [255, 255, 255], black = [0, 0, 0], night = [35, 35, 32];  // --surface, dark
  let slot = 0, light = '', dark = '', on = '';
  for (const c of classes) {
    const handWritten = !c.colour && ['nature', 'cropland', 'artificial'].includes(c.css);
    if (handWritten) continue;
    const base = hexRgb(c.colour || CLASS_PALETTE[slot++ % CLASS_PALETTE.length]);
    const v = '--' + c.css;
    light += v + ':' + rgbHex(base) + ';'
      + v + '-ink:' + rgbHex(readableInk(base, white, black)) + ';'
      + v + '-bg:' + rgbHex(mixRgb(base, white, 0.88)) + ';';
    dark += v + '-ink:' + rgbHex(readableInk(base, night, white)) + ';'
      + v + '-bg:rgba(' + base.join(',') + ',.16);';
    on += '.choice.on.' + c.css + '{color:var(' + v + '-ink);background:var(' + v + '-bg)}';
  }
  return light ? ':root{' + light + '}html[data-theme="dark"]{' + dark + '}' + on : '';
}

function applyClassColours() {
  const css = classColourCSS(CLASSES);
  if (!css) return;
  const style = document.createElement('style');
  style.id = 'class-colours';
  style.textContent = css;
  document.head.appendChild(style);
}
/** Roster ids -> display names ("e1" -> "Interpreter 1"); an id not on the roster shows
 *  as itself. */
function expertNames(ids) {
  return (ids || []).map(i => {
    const r = ROSTER.find(e => e.id === String(i));
    return r ? r.name : String(i);
  });
}
function joinNames(names) {
  return names.length > 2 ? names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1]
                          : names.join(' & ');
}
/** Who a manifest batch is for. `ids` comes from `assigned` (keys) or the older
 *  `assigned_to` string ("e1, e2"); `mine` is this expert's count. A batch that
 *  names nobody is for everybody: that is what the setup page makes unless told
 *  to share the points out. */
function batchWho(b, me = Expert.id()) {
  const a = b.assigned || {};
  const everyone = !Object.keys(a).length && !b.assigned_to;
  let ids = Object.keys(a).filter(k => a[k] > 0);
  if (!ids.length && b.assigned_to)
    ids = String(b.assigned_to).split(/[,|&]/).map(x => x.trim()).filter(Boolean);
  const isMine = everyone || ids.includes(me);
  return { ids, everyone, isMine, mine: isMine ? (a[me] || b.n || 0) : 0,
           names: joinNames(expertNames(ids)),
           others: joinNames(expertNames(ids.filter(i => i !== me))) };
}
/** The channel as a person should read it: audit batches are "label audit". */
function channelLabel(b) {
  return (b.audit || b.channel === 'audit') ? 'label audit' : (b.channel || '');
}
// `#loading` is two different things wearing one overlay: five dismissible
// dialogs (batch complete, deferred points, the sync read-out, the help brief)
// and two GATES that must not be dismissed -- the first-run brief and the
// identity gate, which exist so a batch cannot be opened by nobody. Esc used to
// close all seven.
let loadingBlocking = false;
function loadingBlocks() {
  return loadingBlocking && $('loading').style.display !== 'none';
}
//: One spinner, one definition. `aria-hidden` because the state it marks is
//: already announced by the text beside it; a screen reader does not need
//: "image" read out between the two.
const SPIN = '<span class="spin" aria-hidden="true"></span>';

function setLoading(msg, sub, opts) {
  loadingBlocking = !!(opts && opts.blocking);
  $('loading').style.display = 'flex';
  // `busy` marks the overlays that are WAITING on something rather than asking
  // a question. Those are the ones where a still dialog reads as a hang.
  if (opts && opts.busy) {
    $('loading-msg').innerHTML = '<span class="spin lg" aria-hidden="true"></span> '
      + esc(msg);
  } else $('loading-msg').textContent = msg;
  $('loading-sub').innerHTML = sub || '';
  // Screen readers announce a dialog when focus lands in it, and a keyboard user
  // who has just been handed one should not have to Tab from the top of the page
  // to reach its button.
  requestAnimationFrame(() => {
    if ($('loading').style.display === 'none') return;
    if ($('loading').contains(document.activeElement)) return;
    const first = $('loading').querySelector(
      'select, input, button, [tabindex]:not([tabindex="-1"])');
    if (first) first.focus();
  });
}
function hideLoading() { loadingBlocking = false; $('loading').style.display = 'none'; }

/** What a dialog button can ask for.
 *
 *  These were eleven inline handler attributes. Inline
 *  handlers need every function they name to be a *global* (so the module
 *  boundary is a lie), they are invisible to a linter, they cannot be tested
 *  except through the DOM, and they are the one thing that makes a `script-src`
 *  CSP impossible on this page. One delegated listener replaces all of them.
 *
 *  It also closes a real hole: the batch-picker row interpolated a filename
 *  into a single-quoted JS string inside a double-quoted attribute, so a batch
 *  file with an apostrophe in its name produced a broken button. `data-arg`
 *  goes through `esc()` like any other attribute and has no second grammar to
 *  get wrong.
 */
const LOADING_ACTIONS = {
  close:  () => hideLoading(),
  goto:   arg => { hideLoading(); goTo(Number(arg)); },
  queue:  arg => { hideLoading(); setQueue(arg); },
  resync: () => { hideLoading(); syncBackoff = 2000; syncNow(); },
  batch:  arg => { hideLoading(); openBatchFile(arg); },
  calcsv: () => downloadCalibration()
};

function initLoadingActions() {
  $('loading').addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = LOADING_ACTIONS[btn.dataset.act];
    if (act) { e.preventDefault(); act(btn.dataset.arg); }
  });
}
function isLoadingVisible() {
  const el = $('loading');
  return !!el && el.style.display !== 'none';
}
