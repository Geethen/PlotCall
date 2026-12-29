// The RECOVER transition-labelling app.
//
// Moved verbatim out of the single <script> block in label_app.html, where it
// was 7,923 lines wedged between the markup and the stylesheet -- unreachable
// by eslint, unhighlighted by editors, and readable by the test suite only
// through regular expressions that matched on indentation.
//
// STILL A CLASSIC SCRIPT, NOT A MODULE, and that is a deliberate stopping
// point rather than an oversight. The Playwright suite drives this app through
// its globals -- `S`, `CFG`, `Outbox`, `map`, `goTo()`, `next()` and the rest,
// across 385 `page.evaluate` call sites. `type="module"` puts every one of
// those names in module scope, out of reach of `window`, so the switch is not
// an edit to this file: it is that plus an explicit tested surface plus a
// rewrite of the suite that guards it. Worth doing, on its own, deliberately.
// Until then this file loads exactly as the inline block did and the same
// tests hold it.
//
// NO `// @ts-check` HERE YET, unlike js/boot.js, js/cell.js and js/chips.js,
// which are clean under it. Turning it on here reports 159 things, and none
// of the ones sampled were bugs: they are `Property 'value' does not exist on
// type 'HTMLElement'` at every `$('id').value`, which wants a JSDoc cast per
// call site. That is worth doing incrementally and is not worth a red file in
// everybody's editor today. js/globals.d.ts is already in place for it.

// ════════════════════════════════════════════════════════════════════════════
// RECOVER transition-labelling app
//
// WHAT THIS IS FOR
// ----------------
// An ecologist opens a batch of candidate samples and classifies the majority
// land cover in each yellow 10 m Sentinel-2 square for 2018 and 2024. The pair
// is the transition label the model trains on. Wayback supplies the two dates:
// the 2018-vs-2024 swipe is the instrument, not a decoration.
//
// THREE THINGS IN HERE ARE DESIGN, NOT TASTE, AND ARE ANSWERED IN
// docs/research/ACTIVE_LEARNING.md:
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

// ── who is labelling, and the first run ─────────────────────────────────────
// The batch's own `instructions` say what this batch is; they say nothing about
// how to do the job. A new interpreter used to arrive at a keyboard-driven app
// with the shortcut list collapsed behind a card they had no reason to open.
//
// The identity gate is the same overlay, minus the brief: a batch does not open
// until somebody has said who they are. It used to be an after-the-fact nag on
// the first save, which meant a person could work a point, press Enter, and be
// asked a question they had no reason to expect -- and every earlier keystroke
// had gone into an app that did not yet know whose workspace it was.
const INTRO_KEY = 'recover-labels:seen-intro';

/** A gate, not a dialog: Esc does not close it. */
function setLoadingGate(msg, sub) { setLoading(msg, sub, { blocking: true }); }

/** The roster picker, shared by the first-run brief and the identity gate. */
function identityPickerHTML() {
  const opts = ROSTER.map(e =>
    '<option value="' + esc(e.id) + '">' + esc(e.name) + '</option>').join('');
  return '<div style="text-align:center">'
    + '<select class="name" id="intro-who">'
    + '<option value="">— select your name —</option>' + opts
    + '<option value="__other">Name not listed…</option></select>'
    + '<br><input class="name" id="intro-other" placeholder="Your name" '
    + 'autocomplete="off" style="display:none">'
    + '<div id="intro-err" style="color:var(--err);font-size:12px;margin-top:6px;'
    + 'min-height:15px"></div>'
    + '<button class="go" id="intro-go" style="margin-top:4px">Start interpreting</button>'
    + '</div>';
}

/** Wire the picker. `onPicked` runs once an identity is settled. */
function wireIdentityPicker(onPicked) {
  const sel = $('intro-who'), other = $('intro-other'), err = $('intro-err');
  if (Expert.cur) {
    if (ROSTER.some(e => e.id === Expert.cur.id)) sel.value = Expert.cur.id;
    else { sel.value = '__other'; other.style.display = ''; other.value = Expert.name(); }
  } else if (!ROSTER.length) {
    // No roster configured: free text is the only route, so do not make anyone
    // find it behind a dropdown entry.
    sel.value = '__other'; other.style.display = '';
  }
  // THE FOCUS IS ON A TIMER, AND THE TIMER OUTLIVES THE GATE.
  //
  // Both of these used to be bare `setTimeout(... .focus())`. A pick made
  // inside the 30-50 ms window left the timer pending, so it fired AFTER the
  // gate had closed and put the cursor back into a now-hidden text box --
  // where `inField()` correctly swallows every keystroke. The interpreter
  // types their first `a` and the app does nothing, and it depends on how fast
  // they clicked, which is why it looked like nothing at all.
  const focusSoon = (el, ms) => {
    clearTimeout(introFocus);
    introFocus = setTimeout(() => el.focus(), ms);
  };
  const sync = () => {
    other.style.display = sel.value === '__other' ? '' : 'none';
    if (sel.value === '__other') focusSoon(other, 30);
  };
  sel.addEventListener('change', sync);
  sync();
  focusSoon(sel.value === '__other' ? other : sel, 50);

  const go = () => {
    let id = sel.value, name = '';
    if (id === '__other') {
      name = other.value.trim();
      if (!name) {
        err.textContent = 'Enter your name or select it from the list.';
        other.focus(); return;
      }
      id = slugExpert(name);
    }
    if (!id) { err.textContent = 'Select your name before continuing.'; return; }
    // Cancel the pending focus and let go of the controls, in that order. The
    // app is keyboard-first and the very next thing the interpreter does is
    // press a class key; leaving focus inside the gate's own input is the same
    // as ignoring them.
    clearTimeout(introFocus);
    other.blur();
    sel.blur();
    switchExpert(id, name);
    try { localStorage.setItem(INTRO_KEY, '1'); } catch (e) { /* private mode */ }
    hideLoading();
    if (onPicked) onPicked();
  };
  $('intro-go').addEventListener('click', go);
  other.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  sel.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}

/** The class shortcuts for one date, as key caps. */
function classKeysHTML(dateIndex) {
  return CLASSES.map(c => dateIndex ? c.k2 : c.k).filter(Boolean)
    .map(k => '<kbd>' + esc(k) + '</kbd>').join('') || 'the buttons';
}

function showIntro(onDone) {
  const classes = CLASSES.map(c =>
    '<b style="color:var(--' + c.css + ')">' + esc(c.name) + '</b> — ' + esc(c.hint))
    .join('<br>');
  setLoadingGate('Interpret land cover in ' + esc(DATE_WORDS),
    '<div class="sub left">'
    + '<p>For each sample, classify the land cover in the <b>yellow 10 m label '
    + 'square</b> for <b>' + SCHEME.dates.map(d => esc(d.label)).join('</b> and <b>')
    + '</b>.' + (SCHEME.two ? ' The two classes form the transition label.' : '') + '</p>'
    // The rule the ORIGINAL sampling used. It is not a preference: the targets
    // this trains on were defined as majority cover of the 10 m cell, so an
    // interpreter judging the centre point instead is generating labels for a
    // different question -- and does it invisibly, on the Cropland / Nature
    // boundary the ledger says already caps change-F1.
    + '<p style="margin-top:8px">Use <b>majority cover within the square</b>. '
    + 'Do not classify the centre coordinate or the wider landscape. The square '
    + 'is one <b>' + LABEL_CELL_M + ' m Sentinel-2 pixel</b> on the satellite '
    + 'grid, so it may not be centred on the red locator ring. A square that is '
    + 'mostly grass with a roof in one corner is judged on the grass. Zoom in '
    + 'until the yellow square is easy to inspect.</p>'
    + '<p style="margin-top:8px">The <b>white 100 m square</b> is a scale guide '
    + 'only. The <b>dashed 5 km sampling square</b> provides landscape context; '
    + 'neither is the area you classify.</p>'
    + '<p style="margin-top:8px">' + classes + '</p>'
    + '<ol>'
    + '<li>Select your name. Some samples are interpreted independently by two '
    + 'ecologists so agreement can be measured.</li>'
    + (!EVIDENCE.wayback ? '' : SCHEME.two
        ? '<li>Turn on <b>Esri Wayback imagery</b> to see ' + esc(DATE_WORDS)
          + ' side by side with a draggable divider.</li>'
          + '<li>Hold <kbd>Space</kbd> to flicker between dates; new buildings and '
          + 'vegetation clearance often become easier to see.</li>'
        : '<li>Turn on <b>Esri Wayback imagery</b> to see the high-resolution '
          + 'capture nearest to ' + esc(DATE_WORDS) + '.</li>')
    + '<li>' + SCHEME.dates.map((d, i) => classKeysHTML(i)
        + ' choose the class for ' + esc(d.label)).join(', ') + ', then '
    + '<kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> for how sure you are — '
    + '<b>' + (SCHEME.two ? 'all three' : 'both') + ' are required</b>. <kbd>Enter</kbd> saves and moves on, '
    + '<kbd>Backspace</kbd> goes back.</li>'
    + '<li>Use <kbd>1</kbd> when the imagery only weakly supports the '
    + 'interpretation. Low confidence is more useful than an overconfident '
    + 'guess.</li>'
    + '<li>No usable imagery' + (SCHEME.two ? ' at one of the dates' : '') + '? Press <kbd>K</kbd> for '
    + '<b>cannot interpret</b>. Do not guess — a guessed label is worse than no '
    + 'label.</li>'
    + '</ol>'
    + identityPickerHTML()
    + '</div>');
  wireIdentityPicker(onDone);
}

/** The gate a returning interpreter sees when there is no identity to restore.
 *  Same picker, no brief -- they have read it. */
function showIdentityGate(onDone) {
  // RE-ENTRANT, and it used to rebuild the gate on top of itself. A class key
  // pressed before the gate has taken focus reaches the document, `pick()`
  // calls `requireIdentity()`, and that arrives here with a gate already up.
  // Rebuilding replaces the DOM under the picker: the old listeners go with it,
  // a second `focusSoon` timer is armed, and the `onDone` the first gate was
  // given is silently dropped -- so the interpreter picks their name and the
  // call they had already made is not restored. It is one gate.
  if ($('intro-go') && isLoadingVisible()) return;
  setLoadingGate('Who is interpreting?',
    '<div class="sub left"><p>Select your name so labels are saved in your '
    + 'workspace. Some samples are assigned independently to two ecologists; '
    + 'keeping identities separate allows agreement to be measured without '
    + 'showing either person the other interpretation.</p></div>'
    + identityPickerHTML());
  wireIdentityPicker(onDone);
}

/** Adopt an identity and re-point every per-expert store at it.
 *
 *  A switch is a workspace switch, not a rename: the localStorage namespace, the
 *  restored labels, the drafts and the sheet pull all move. The outbox does not
 *  -- unsent rows carry their own `expert_id` and are still owed to the sheet
 *  under the identity that made them.
 */
function switchExpert(id, name) {
  const before = Expert.id();
  // Flush FIRST. Every per-expert store is keyed on Expert.id(), so a pending
  // draft written after the switch would land in the other expert's workspace --
  // which is the one thing a separate workspace exists to prevent.
  flushLabels();
  flushDraft();
  Expert.set(id, name);
  renderIdentity();
  if (before === Expert.id() || !S.batch) { updateSyncPill(); return; }
  S.labels = LS.load(S.batch.batch_id);
  S.drafts = LS.loadDrafts(S.batch.batch_id);
  S.others = {};
  // The walk order is per expert, so it moves with the identity -- from the
  // FILE's order, never from the outgoing expert's permutation of it.
  S.points = S.fullOverlap
    ? orderedForExpert(S.batch.points, S.batch.batch_id)
    : S.batch.points.slice();
  buildStrip();
  updateProgress();
  goTo(firstOutstanding());
  pullSheetState(S.batch);
  updateSyncPill();
}

/** The header control, and whether it is locked. */
let identityWasLocked = false;

function renderIdentity() {
  const sel = $('who'), other = $('who-other'), sw = $('who-switch');
  identityWasLocked = identityIsLocked();
  if (!sel) return;
  const cur = Expert.cur;
  const offRoster = cur && !ROSTER.some(e => e.id === cur.id);
  sel.innerHTML = '<option value="">— select your name —</option>'
    + ROSTER.map(e => '<option value="' + esc(e.id) + '">' + esc(e.name)
                    + '</option>').join('')
    + (offRoster ? '<option value="' + esc(cur.id) + '">' + esc(cur.name)
                 + '</option>' : '')
    + '<option value="__other">Name not listed…</option>';
  sel.value = cur ? cur.id : '';
  other.style.display = 'none';
  sel.disabled = identityWasLocked;
  sw.style.display = identityWasLocked ? '' : 'none';
}

//: MODULE-LEVEL, not closure-local, and that is the whole point of it.
//:
//: The gate can be opened while a gate is already up -- a class key pressed in
//: the ~50 ms before the first one takes focus reaches the document, `pick()`
//: calls `requireIdentity()`, and that shows the gate again. With the handle
//: living in the closure, the second gate got its own timer and the first
//: gate's `go()` could only ever cancel its own, so the survivor fired into the
//: closed gate and put the cursor back in a hidden input -- where `inField()`
//: swallows every key the interpreter presses next. One handle, so whoever
//: closes cancels whatever is pending.
let introFocus = null;

/** True once this expert has saved a row in the open batch.
 *
 *  Not "once anything is saved": the lock exists so a mis-click on the dropdown
 *  cannot re-attribute work already done, and before the first save there is
 *  nothing to re-attribute. */
function identityIsLocked() {
  if (!S.batch || !Expert.cur) return false;
  return Object.values(S.labels).some(r => r && r.expert_id === Expert.id());
}

/** Called wherever a save needs an identity. Opens the gate rather than
 *  nagging: by this point the interpreter has already made a call. */
function requireIdentity() {
  if (Expert.cur) return Expert.cur;
  const el = $('who');
  el.classList.add('needed');
  setTimeout(() => el.classList.remove('needed'), 2000);
  showIdentityGate(() => { /* the call is still in the form */ });
  return null;
}

// ── batch loading ───────────────────────────────────────────────────────────
// Three routes in, because the campaign will outlive whatever hosting it starts
// on: a manifest next to the app, an explicit ?batch= URL, or a file dropped on
// the window. The parsers are shared so all three produce the same object.
function normalisePoints(raw, batchId) {
  return raw.map((p, idx) => {
    const lon = Number(p.lon ?? p.longitude ?? p.x ??
                       (p.geometry && p.geometry.coordinates[0]));
    const lat = Number(p.lat ?? p.latitude ?? p.y ??
                       (p.geometry && p.geometry.coordinates[1]));
    const props = p.properties || p;
    return {
      id: String(props.id ?? props.point_id ?? props.plot_id ?? props.cell_id ??
                 (batchId + '_' + String(idx).padStart(4, '0'))),
      lon, lat,
      channel: props.channel || null,
      rank: numOr(props.rank, idx + 1),
      score: numOr(props.score, null),
      cell_km: numOr(props.cell_km, 5),
      prior: fromText(props.prior),
      conformal_set: fromText(props.conformal_set),
      // Who owes this point a reading. Baked into the batch by
      // build_label_batches.py so the queues are right with no network at all --
      // two experts opening a batch offline used to both see every point as
      // available, and the ~5% deliberate overlap AL asks for depended on
      // somebody remembering a checkbox in the right direction.
      primary_expert: props.primary_expert || null,
      required_readers: Array.isArray(props.required_readers)
        ? props.required_readers.map(String)
        : (typeof props.required_readers === 'string' && props.required_readers
           ? props.required_readers.split(/[|,]/).map(s => s.trim()).filter(Boolean)
           : null),
      // Point values and the annual timeline, baked at build time. The whole
      // labelling loop has to work with Earth Engine never signed in, so the
      // evidence that is not imagery does not come from a live EE call.
      evidence: props.evidence || null,
      // The Sentinel-2 pixel this point addresses, baked by
      // build_label_batches.py. Absent on a file dropped on the window, and on
      // every batch built before 2026-08-31 -- `pointCell` computes it there.
      // This object is an ALLOW-LIST: a key not named here is dropped without
      // a word.
      cell: props.cell || null,
      // Esri Wayback capture dates, baked by build_batch_wayback.py for each
      // expert's first few points (`wbSeedBaked`). Absent elsewhere, which is
      // the live path.
      wayback: (props.wayback && typeof props.wayback === 'object')
        ? props.wayback : null,
      // Calibration only. Pulled out explicitly so it can never fall through
      // into `meta`, which is rendered next to the buttons.
      reference: props.reference || null,
      // Audit only (build_label_batches.py --audit): the label(s) already on file --
      // two where earlier readers disagreed. Shown only after this reader has
      // saved a call of their own; explicit for the same reason as `reference`,
      // and named in KNOWN so a dropped-in file cannot leak it into `meta`.
      assigned: Array.isArray(props.assigned) ? props.assigned.map(String)
        : (typeof props.assigned === 'string' && props.assigned
           ? props.assigned.split('|').map(s => s.trim()).filter(Boolean) : null),
      assigned_note: props.assigned_note || null,
      // Shown from the start: only what the person who built the batch marked as
      // context. Every other column waits for the save, because nothing here can
      // tell `slope` from `model_class`.
      meta: props.meta || otherColumns(props, true),
      meta_after: props.meta_after || (props.meta ? {} : otherColumns(props, false))
    };
  }).filter(p => isFinite(p.lon) && isFinite(p.lat));
}
// '' and a non-numeric string both mean "not given" -- Number('') is 0, which
// would silently make every blank score a real zero.
function numOr(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return isFinite(n) ? n : fallback;
}

const KNOWN = new Set(['id','point_id','plot_id','cell_id','lon','lat','longitude',
  'latitude','x','y','channel','rank','score','cell_km','prior','conformal_set',
  'reference','meta','meta_after','geometry','type','primary_expert','required_readers',
  'evidence','cell','assigned','assigned_note','wayback']);
/** The columns the app does not know: those named `show_…`, or all the others.
 *  SHOW_PREFIX in src/plotcall/build_label_batches.py is the same rule. */
function otherColumns(props, shown) {
  const out = {};
  for (const k of Object.keys(props)) {
    if (KNOWN.has(k) || k.startsWith('show_') !== shown) continue;
    out[shown ? k.slice(5) : k] = props[k];
  }
  return out;
}
/** A model output that came through a CSV is JSON in a text cell. */
function fromText(v) {
  if (typeof v !== 'string') return v || null;
  try { const got = JSON.parse(v); return got && typeof got === 'object' ? got : null; }
  catch (e) { return null; }
}

function parseBatch(text, name) {
  let obj;
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    obj = JSON.parse(trimmed);
    if (Array.isArray(obj)) obj = { points: obj };
    if (obj.type === 'FeatureCollection') obj = { points: obj.features };
  } else {
    obj = { points: parseCSV(trimmed) };
  }
  const batchId = obj.batch_id || name.replace(/\.[^.]+$/, '');
  return {
    batch_id: batchId,
    campaign: obj.campaign || CFG.campaign,
    channel: obj.channel || null,
    instructions: obj.instructions || null,
    // A calibration batch carries known answers. `immediate` teaches (you are
    // told after each call); `end` assesses (you are told once, at the end).
    // `stage` names which of the two this batch is for, so the app can say so
    // rather than leaving a qualification set looking like a teaching one.
    calibration: !!obj.calibration,
    feedback: obj.feedback || 'immediate',
    stage: obj.stage || null,
    // A label-audit batch: every point carries `assigned`, revealed after the
    // call. See the label audit section.
    audit: !!obj.audit,
    // Which recipe built the baked evidence. A silently changed recipe is the
    // one way a point-values table can be wrong and look right.
    evidence_version: obj.evidence_version || null,
    // Written once per batch by build_batch_evidence.py: dataset names, end
    // years, resolutions, the year axis and the season used. Kept out of the
    // per-point payload, which is what holds a 100-point batch near 1 MB.
    evidence_schema: obj.evidence_schema || null,
    // Where build_batch_chips.py put the baked filmstrips, and which schemes
    // and footprint they are of. Absent on every batch baked before that
    // existed, which is exactly the live-Earth-Engine path.
    chips: obj.chips || null,
    // Where build_batch_dense.py put the baked per-scene series. Same shape of
    // contract as `chips`, and the same trap: this object is an ALLOW-LIST, so
    // a batch-level key that is not named here is dropped without a word and
    // the feature it carries silently reverts to its fallback.
    dense: obj.dense || null,
    experts: Array.isArray(obj.experts) ? obj.experts.map(String) : null,
    points: normalisePoints(obj.points || [], batchId)
  };
}

// Minimal RFC4180-ish CSV reader: quoted fields, embedded commas and newlines.
function parseCSV(text) {
  const rows = []; let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim());
  // Every field stays a STRING. Coercing "looks numeric" to a number turned a
  // point_id of 0012 into 12, which silently breaks the join back to the
  // candidate table -- and the breakage only shows up a round later, when
  // --exclude-labelled excludes nothing. normalisePoints() casts the handful of
  // fields that genuinely need to be numbers (lon, lat, score, rank, cell_km)
  // and leaves the rest alone.
  return rows.filter(r => r.some(v => v !== '')).map(r => {
    const o = {};
    head.forEach((h, j) => { o[h] = (r[j] ?? '').trim(); });
    return o;
  });
}

async function loadManifest() {
  try {
    let j = CFG.fileBatches;
    if (!j) {
      const r = await fetch(CFG.manifest, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      j = await r.json();
    }
    // One folder may hold several campaigns' batches. Showing them all would
    // file this campaign's classes under another one's name.
    S.manifest = (j.batches || j).filter(b => !b.campaign || b.campaign === CFG.campaign);
  } catch (e) {
    S.manifest = [];
  }
  const sel = $('batch-select');
  if (!S.manifest.length) {
    sel.innerHTML = '<option value="">No batch list available</option>';
    return;
  }
  // "12 for you" rather than "100 points": the number an expert acts on is the
  // number assigned to them, and the manifest carries it per expert so this
  // needs no batch file downloaded.
  renderBatchSelect();
}

/** The dropdown's options. A function, not inline in loadManifest, because a
 *  batch finished in this session must gain its "completed" mark without a
 *  manifest reload. Keeps whatever is selected. */
function renderBatchSelect() {
  const sel = $('batch-select');
  if (!S.manifest.length) return;
  const keep = sel.value;
  sel.innerHTML = S.manifest.map(b => {
    const w = batchWho(b);
    const num = w.mine || b.n || '';
    const who = w.isMine && !w.everyone
      ? ' · ' + num + ' for you' + (w.others ? ' (with ' + w.others + ')' : '')
      : (num ? ' · ' + num : '') + (w.names ? ' · ' + w.names : '');
    const kind = channelLabel(b) === 'label audit' ? ' · label audit' : '';
    const done = batchClosed(b) || (w.isMine && batchIsDone(b))
      ? ' · \u2713 completed' : '';
    return '<option value="' + esc(b.file) + '">' + esc(b.batch_id || b.file)
         + esc(who + kind + done) + '</option>';
  }).join('');
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
}

async function loadBatchFromUrl(url) {
  setLoading('Loading batch', 'Preparing samples and imagery…', { busy: true });
  const name = url.split('/').pop();
  let text;
  if (CFG.fileId) text = await CampaignFile.batch(CFG.fileId, name);
  else {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
    text = await r.text();
  }
  S.batchUrl = url;
  adoptBatch(parseBatch(text, name));
}

function adoptBatch(batch) {
  if (!batch.points.length) throw new Error('This batch has no usable samples.');
  S.batch = batch;
  // `batch.points` stays the file's order and is the canonical list; `S.points`
  // is this expert's walk of it. Re-derived on every switchExpert.
  S.fullOverlap = isFullOverlap(batch, batch.points);
  S.points = S.fullOverlap
    ? orderedForExpert(batch.points, batch.batch_id)
    : batch.points.slice();
  snapChipWidthToBake();
  // Capture dates baked into the batch go straight into the live caches, and
  // the look-ahead from any previous batch is dropped.
  wbPrefetchReset();
  wbSeedBaked(batch.points);
  S.labels = LS.load(batch.batch_id);
  S.drafts = LS.loadDrafts(batch.batch_id);
  S.others = {};
  S.queue = 'mine';
  // Labels saved before this batch was last closed -- or by a build of the app
  // that predates the outbox -- are re-queued here. Adding is keyed, so a row
  // already in the outbox is not duplicated.
  for (const rec of Object.values(S.labels))
    if (rec && !rec._synced) Outbox.add(rec);
  $('batch-line').innerHTML = esc(batch.batch_id) + ' · '
    + batch.points.length + ' samples'
    // Never the channel: it says why these samples were chosen (`renderMeta`).
    + (batch.audit || batch.channel === 'audit' ? ' · <b>label audit</b>' : '')
    + (batch.calibration
       ? ' · <b style="color:var(--violet)">calibration'
         + (batch.stage ? ' · ' + esc(batch.stage) : '') + '</b>' : '');
  renderIdentity();
  renderQueues();
  buildStrip();
  // A link that names a point wins over the resume, and only the first time:
  // after that the interpreter is working and `goTo` has rewritten the URL to
  // wherever they are. A named point that is not in this batch is not an
  // error worth stopping for -- it resumes, and the URL corrects itself.
  const linked = deepLinkPoint();
  // Resume where the last session stopped rather than at the top.
  goTo(linked >= 0 ? linked : firstOutstanding());
  hideLoading();
  pullSheetState(batch);        // never awaited: the app must not wait on it

  const showBatchNote = () => {
    const note = batchOpeningNote(batch);
    if (!note) return;
    setLoading(note.title, note.body
      + '<br><br><button class="go" data-act="close">Start</button>');
  };
  // The identity comes first, and it is a gate rather than a nag: the
  // localStorage namespace, the queues and the sheet pull are all per expert, so
  // a batch opened by nobody is a batch opened in the wrong workspace.
  if (!localStorage.getItem(INTRO_KEY)) showIntro(showBatchNote);
  else if (!Expert.cur) showIdentityGate(showBatchNote);
  else showBatchNote();
}

/** What to say when a batch opens: its own instructions, plus what the
 *  calibration stage means, because "you will be told at the end" is not a
 *  thing to discover at the end. */
function batchOpeningNote(batch) {
  const bits = [];
  if (batch.calibration && batch.stage === 'qualify')
    bits.push('<b>Qualification set.</b> These samples have an agreed answer and '
      + 'you will not be shown it until the end. Work them exactly as a real '
      + 'batch. The number that matters is not the percentage — it is which '
      + '<i>pairs</i> you and the reference disagree on.');
  else if (batch.calibration && batch.stage === 'teach')
    bits.push('<b>Teaching set.</b> You are told the agreed answer after every '
      + 'interpretation, so the legend is learned here rather than argued about later. '
      + 'Do the qualification set afterwards.');
  else if (batch.audit)
    bits.push('<b>Label audit.</b> Every sample already has a label on file. '
      + 'It stays hidden until you save your own call; then it is shown, and if '
      + 'the two differ you say why, or revise. Your first call is kept as the '
      + 'blind reading either way.');
  if (batch.instructions) bits.push(esc(batch.instructions));
  if (!bits.length) return null;
  return { title: batch.calibration ? 'Calibration'
             : batch.audit ? 'Label audit' : 'About this batch',
           body: '<div class="sub left">' + bits.map(b => '<p style="margin-top:8px">'
             + b + '</p>').join('') + '</div>' };
}

// ════════════════════════════════════════════════════════════════════════════
// The labelling form
// ════════════════════════════════════════════════════════════════════════════
//: Offered when the call is a change, or when `transient_change` says something
//: happened that the two endpoints cannot express. Strings, not numbers, because
//: "before the first date" and "unclear" are answers too.
const CHANGE_YEARS = SCHEME.changeYears();

//: Why a point could not be interpreted. A structured answer rather than free
//: text because the useful read is a *count per cause*: cloud says draw
//: elsewhere, "no imagery at one date" says the Wayback archive is thin here,
//: and "capture dates too far from targets" says the label window is the
//: problem rather than the point. Free text alone cannot be counted.
const UNINTERP_REASONS = [
  { key: 'cloud',      label: 'cloud or shadow' },
  { key: 'no_imagery', label: SCHEME.two ? 'no imagery at one date' : 'no imagery near the date' },
  { key: 'resolution', label: 'resolution too coarse' },
  { key: 'date_gap',   label: SCHEME.two ? 'capture dates too far from targets' : 'capture date too far from target' },
  { key: 'artefact',   label: 'image artefact or loading failure' },
  { key: 'other',      label: 'other' }
];

//: The date slots come from SCHEME (`c2018`, `c2024`, …), one per labelled date.
let cur = Object.assign(SCHEME.blank(), { flags: new Set(), conf: null,
  year: null, reason: null, reasonText: '' });

//: The class pair that `cannot interpret` cleared, so untoggling gives it back.
//: `K` sits between `M` and `G` on the keyboard and a mis-key used to wipe a
//: finished call with no way back short of making it again.
let stashedCall = null;

//: Node lists cached once. renderForm runs on every keystroke and used to do
//: four full-document querySelectorAll passes each time; at 1,250 points a
//: round that stops being a rounding error.
const FORM = { choices: [], flags: [], conf: [], years: [], reasons: [] };

function buildChoices() {
  $('date-calls').innerHTML = SCHEME.dates.map((d, i) =>
    '<div class="sec"><div class="lab" role="heading" aria-level="2">Land cover in '
    + esc(d.label) + ' <span class="kbd-hint">'
    + (classKeysHTML(i) === 'the buttons' ? '' : classKeysHTML(i)) + '</span></div>'
    + (d.hint ? '<div class="note-small">' + esc(d.hint) + '</div>' : '')
    + '<div class="choices" id="ch-' + d.slug + '"></div></div>').join('');
  SCHEME.dates.forEach((d, i) => {
    $('ch-' + d.slug).innerHTML = CLASSES.map(c =>
      '<button class="choice ' + c.css + '" data-year="' + d.slug + '" '
      + 'aria-pressed="false" data-class="' + esc(c.key) + '" title="'
      + esc(c.hint) + '">'
      + '<span class="sw" style="background:var(--' + c.css + ')"></span>'
      + esc(c.name) + '<span class="k">' + esc(i ? c.k2 : c.k) + '</span>'
      + '</button>').join('');
  });
  // The shortcut card said A S D = Nature / Cropland / Artificial whatever the
  // legend was.
  $('key-classes').innerHTML = SCHEME.dates.map((d, i) => classKeysHTML(i)
    + ' ' + esc(d.label) + ' = ' + CLASSES.map(c => esc(c.name)).join(' / ')
    + '<br>').join('');
  $('key-flicker').style.display = SCHEME.two && EVIDENCE.wayback ? '' : 'none';
  $('key-flags').innerHTML = FLAGS.map(f => '<kbd>' + f.k + '</kbd> '
    + esc(f.label)).join(' · ');
  document.querySelectorAll('.choice').forEach(b => {
    b.addEventListener('click', () => pick(b.dataset.year, b.dataset.class));
  });
  // Built from CLASSES, not written out again: a legend that can drift from the
  // buttons is worse than no legend. The boundary note is the one the ledger
  // says caps change-F1 -- several readers disagreeing about it silently is the
  // failure this block exists to prevent.
  const crib = $('legend-crib');
  if (crib) {
    crib.href = CRIBSHEET_URL || '#';
    crib.style.display = CRIBSHEET_URL ? '' : 'none';
  }
  $('legend-body').innerHTML = CLASSES.map(c =>
    '<div class="cls"><span class="nm"><i style="background:var(--' + c.css
    + ')"></i><span style="color:var(--' + c.css + '-ink)">' + esc(c.name)
    + '</span></span><span class="hint">' + esc(c.hint) + '</span></div>').join('')
    + LEGEND_RULES.map(r =>
        '<div class="rule"><span class="ic">•</span><div>' + inlineMarkdown(r)
        + '</div></div>').join('');

  // `tone` drives the colour, so the "amber means the label is caveated" rule
  // is a property of the flag rather than of a stylesheet that can drift from
  // it. `transient_change` and `interesting` record an observation and are
  // selected-blue like every other on-state in the app.
  // Two containers, one list. Both are in the head now -- `where: 'call'`
  // decides only whether a flag sits below the head's own scroller, next to the
  // transition read-out it qualifies, or above it with the rest of the form.
  // Splitting the LIST instead would let a flag land in neither.
  const flagHTML = f =>
    '<button class="flag' + (f.tone === 'caution' ? ' caution' : '')
    + '" data-flag="' + f.key + '" aria-pressed="false" title="'
    + esc(f.tip) + '">'
    + esc(f.label) + ' <kbd>' + f.k + '</kbd></button>';
  $('flags-call').innerHTML =
    FLAGS.filter(f => f.where === 'call').map(flagHTML).join('');
  $('flags').innerHTML =
    FLAGS.filter(f => f.where !== 'call').map(flagHTML).join('');
  document.querySelectorAll('.flag[data-flag]').forEach(b => {
    b.addEventListener('click', () => toggleFlag(b.dataset.flag));
  });
  $('uninterp-reasons').innerHTML = UNINTERP_REASONS.map(r =>
    '<button class="flag" data-reason="' + r.key + '" aria-pressed="false">'
    + esc(r.label) + '</button>').join('');
  document.querySelectorAll('#uninterp-reasons button').forEach(b => {
    b.addEventListener('click', () => setReason(b.dataset.reason));
  });
  $('uninterp-other').addEventListener('input', e => {
    cur.reasonText = e.target.value;
    $('btn-save').disabled = !saveable();
    markDraftDirty();
  });
  $('years').innerHTML = CHANGE_YEARS.map(y =>
    '<button data-year="' + y + '" aria-pressed="false">' + esc(y)
    + '</button>').join('');
  document.querySelectorAll('#years button').forEach(b =>
    b.addEventListener('click', () => setYear(b.dataset.year)));

  $('conf').innerHTML = [
    ['1', 'low',    'The imagery barely supports the interpretation.'],
    ['2', 'medium', 'A reasonable reading; another interpreter might differ.'],
    ['3', 'high',   SCHEME.two ? 'Unambiguous at both dates.' : 'Unambiguous.']
  ].map(([v, l, t]) =>
    '<button data-conf="' + v + '" aria-pressed="false" title="' + esc(t) + '">'
    + v + ' · ' + l + '</button>').join('');
  document.querySelectorAll('#conf button').forEach(b => {
    b.addEventListener('click', () => setConf(Number(b.dataset.conf)));
  });

  FORM.choices = [...document.querySelectorAll('.choice')];
  FORM.flags = [...document.querySelectorAll('#flags .flag, #flags-call .flag')];
  FORM.conf = [...document.querySelectorAll('#conf button')];
  FORM.years = [...document.querySelectorAll('#years button')];
  FORM.reasons = [...document.querySelectorAll('#uninterp-reasons button')];
  $('notes').addEventListener('input', markDraftDirty);

  // The head's own fold. See `#panel-head-scroll.more`.
  const hs = $('panel-head-scroll');
  if (hs) {
    hs.addEventListener('scroll', updateHeadOverflow, { passive: true });
    // The box, for a window resize; `renderForm` for the content, because
    // revealing `sec-uninterp` grows scrollHeight without moving the box at
    // all once the head is already at its cap.
    if (window.ResizeObserver) new ResizeObserver(updateHeadOverflow).observe(hs);
    window.addEventListener('resize', updateHeadOverflow);
    updateHeadOverflow();
  }
}

/** Does the pinned form have more of itself below the fold? A faded edge and a
 *  thin scrollbar say so; a button row sliced through the middle does not. */
function updateHeadOverflow() {
  const el = $('panel-head-scroll');
  if (!el) return;
  el.classList.toggle('more',
    el.scrollHeight - el.clientHeight - el.scrollTop > 2);
}

function pick(year, cls) {
  cur['c' + year] = (cur['c' + year] === cls) ? null : cls;
  renderForm();
}
function toggleFlag(key) {
  const was = cur.flags.has(key);
  if (was) cur.flags.delete(key); else cur.flags.add(key);
  // "cannot interpret" is not a class call — it clears the two dates so an
  // uninterpretable point cannot be saved with a label attached to it. It is
  // also reversible: the pair is stashed and comes back on untoggle.
  if (key === 'uninterpretable') {
    if (!was) {
      if (SCHEME.any(cur)) stashedCall = SCHEME.pick(cur);
      Object.assign(cur, SCHEME.blank());
      // Both are meaningless on a row that never reaches the training set.
      cur.conf = null;
      cur.year = null;
    } else if (stashedCall) {
      Object.assign(cur, stashedCall);
      stashedCall = null;
      cur.reason = null; cur.reasonText = '';
    }
  }
  renderForm();
}
function setReason(key) {
  cur.reason = (cur.reason === key) ? null : key;
  if (cur.reason !== 'other') cur.reasonText = '';
  renderForm();
}
function setConf(v) { cur.conf = (cur.conf === v) ? null : v; renderForm(); }
function setYear(v) { cur.year = (cur.year === v) ? null : v; renderForm(); }

/** Is the form in a state that can be written to the sheet?
 *
 *  CONFIDENCE IS REQUIRED on a real call. It was optional until 2026-08-31 and
 *  therefore mostly absent, which cost more than it looks: an unresolved
 *  disagreement between two experts is a different object depending on whether
 *  both were sure, and without the number there is no way to tell "the legend is
 *  ambiguous here" from "the imagery is". It costs one keystroke -- 1/2/3 have
 *  been bound all along, they were simply never taught (they are in the brief
 *  now).
 *
 *  NOT required on the `uninterpretable` path: that row carries no call, and
 *  `saveCurrent` blanks the field on the way out. Asking "how sure are you that
 *  you cannot tell" is a question with no use for it. */
function saveable() {
  if (cur.flags.has('uninterpretable'))
    return !!cur.reason && (cur.reason !== 'other' || !!cur.reasonText.trim());
  return SCHEME.complete(cur) && !!cur.conf;
}

function renderForm() {
  const uninterpretable = cur.flags.has('uninterpretable');
  // `aria-pressed` alongside every `.on`. Without it a screen reader reads
  // "Nature, button" whether or not it is the call that has been made, which is
  // the one thing the panel is for.
  const press = (b, on) => { b.classList.toggle('on', on);
                             b.setAttribute('aria-pressed', on ? 'true' : 'false'); };
  for (const b of FORM.choices) {
    press(b, cur['c' + b.dataset.year] === b.dataset.class);
    b.classList.toggle('dim', uninterpretable);
    b.disabled = uninterpretable;
  }
  for (const b of FORM.flags) press(b, cur.flags.has(b.dataset.flag));
  for (const b of FORM.reasons) press(b, cur.reason === b.dataset.reason);
  for (const b of FORM.conf) {
    press(b, cur.conf === Number(b.dataset.conf));
    b.disabled = uninterpretable;
  }
  for (const b of FORM.years) press(b, cur.year === b.dataset.year);

  $('sec-uninterp').style.display = uninterpretable ? '' : 'none';
  $('uninterp-other').style.display =
    (uninterpretable && cur.reason === 'other') ? '' : 'none';
  if ($('uninterp-other').value !== cur.reasonText)
    $('uninterp-other').value = cur.reasonText;
  // Confidence in what? The row carries no call. Greyed rather than hidden so
  // the disabling is visibly deliberate.
  $('sec-conf').style.opacity = uninterpretable ? '.45' : '';

  // Only ask about timing where there is a change to time. Asking on a stable
  // point is noise, and an answer given there would be meaningless.
  const timed = SCHEME.two && CFG.askChangeYear !== false && !uninterpretable
    && (SCHEME.changed(cur) || cur.flags.has('transient_change'));
  $('sec-year').style.display = timed ? '' : 'none';
  if (!timed && cur.year) cur.year = null;

  const out = $('transition-out');
  if (uninterpretable) {
    out.className = '';
    out.innerHTML = 'Cannot interpret<span class="sub">'
      + (cur.reason ? 'Excluded from model training — reason recorded'
                    : 'Select a reason below, then save')
      + '</span>';
  } else if (SCHEME.complete(cur)) {
    const chg = SCHEME.changed(cur);
    out.className = chg ? 'change' : 'stable';
    out.innerHTML = esc(SCHEME.describe(cur)) + '<span class="sub">'
      + [SCHEME.two ? (chg ? 'Change' : 'Stable') : '',
         cur.conf ? '' : 'now select confidence 1, 2 or 3'].filter(Boolean).join(' — ')
      + '</span>';
  } else {
    out.className = '';
    out.textContent = SCHEME.any(cur) ? 'Now classify ' + SCHEME.missing(cur).label
                    : (SCHEME.two ? 'Select both dates' : 'Select a class');
  }
  // The reason Save is disabled was `#transition-out`'s to give, and that sits
  // at the top of the panel head while the button is in the foot -- a scroll
  // apart on a short window. The button says it itself now.
  const save = $('btn-save');
  const ok = saveable();
  save.disabled = !ok;
  save.textContent = ok ? 'Save & next \u23CE'
    : (uninterpretable ? 'Select a reason to save'
       : SCHEME.complete(cur) ? 'Set confidence (1/2/3) to save'
       : SCHEME.any(cur) ? 'Select ' + SCHEME.missing(cur).label + ' to save'
       : SCHEME.two ? 'Select both dates to save' : 'Select a class to save');
  markDraftDirty();
  updateHeadOverflow();   // sec-uninterp changes the form's height
}

function clearForm() {
  cur = Object.assign(SCHEME.blank(), { flags: new Set(), conf: null,
    year: null, reason: null, reasonText: '' });
  stashedCall = null;
  $('notes').value = '';
  renderForm();
}

function loadForm(rec) {
  cur = {
    ...SCHEME.fromRecord(rec),
    flags: new Set(rec.flags || []),
    conf: rec.confidence || null,
    year: rec.change_year || null,
    reason: rec.uninterpretable_reason
      ? String(rec.uninterpretable_reason).split(':')[0] : null,
    reasonText: rec.uninterpretable_reason
      ? String(rec.uninterpretable_reason).split(':').slice(1).join(':').trim() : ''
  };
  if (cur.reason && !UNINTERP_REASONS.some(r => r.key === cur.reason)) {
    cur.reasonText = String(rec.uninterpretable_reason);
    cur.reason = 'other';
  }
  stashedCall = null;
  $('notes').value = rec.notes || '';
  renderForm();
}

// ── drafts ──────────────────────────────────────────────────────────────────
// Defer and the arrow keys move without saving. They used to discard whatever
// was in the form, so a half-made call plus a typed note vanished on a keypress
// that reads as navigation. The draft is written on idle rather than on the
// keystroke -- Save & Next has a 150 ms budget and localStorage.setItem is
// synchronous -- and flushed on pagehide so a closed tab does not lose it.
let draftDirty = false;
const idle = window.requestIdleCallback
  ? cb => window.requestIdleCallback(cb, { timeout: 2000 })
  : cb => setTimeout(cb, 200);

function currentDraft() {
  return {
    ...SCHEME.pick(cur), flags: [...cur.flags],
    conf: cur.conf, year: cur.year, reason: cur.reason,
    reasonText: cur.reasonText, notes: $('notes').value
  };
}

function draftIsEmpty(d) {
  return !SCHEME.any(d) && !d.flags.length && !d.conf && !d.year
      && !d.reason && !(d.notes || '').trim();
}

function markDraftDirty() {
  if (!S.batch || draftDirty) return;
  draftDirty = true;
  idle(flushDraft);
}

function flushDraft() {
  draftDirty = false;
  if (!S.batch) return;
  const p = S.points[S.i];
  if (!p) return;
  // A point that already has a saved label does not need a draft; the record is
  // the draft, and keeping both invites them to disagree.
  const d = currentDraft();
  if (S.labels[p.id] || draftIsEmpty(d)) delete S.drafts[p.id];
  else S.drafts[p.id] = d;
  LS.saveDrafts(S.batch.batch_id, S.drafts);
}

function loadDraft(d) {
  cur = {
    ...SCHEME.pick(d),
    flags: new Set(d.flags || []), conf: d.conf || null, year: d.year || null,
    reason: d.reason || null, reasonText: d.reasonText || ''
  };
  stashedCall = null;
  $('notes').value = d.notes || '';
  renderForm();
}

// ── save ────────────────────────────────────────────────────────────────────
function saveCurrent(advance) {
  const t0 = Date.now();
  const p = S.points[S.i];
  if (!p) return;
  if (!requireIdentity()) return;
  if (!saveable()) return;
  const uninterpretable = cur.flags.has('uninterpretable');
  const rec = {
    campaign: S.batch.campaign,
    batch_id: S.batch.batch_id,
    point_id: p.id,
    lon: p.lon, lat: p.lat,
    ...SCHEME.toRecord(cur, !uninterpretable),
    flags: [...cur.flags],
    confidence: uninterpretable ? '' : (cur.conf || ''),
    change_year: uninterpretable ? '' : (cur.year || ''),
    // `<key>` or `other: <what they typed>`. Parsed back apart by loadForm, and
    // countable per cause by label_rounds.py, which is the point of asking.
    uninterpretable_reason: uninterpretable
      ? (cur.reason === 'other'
         ? 'other: ' + cur.reasonText.trim() : (cur.reason || ''))
      : '',
    notes: $('notes').value.trim(),
    calibration: S.batch.calibration ? 1 : '',
    reference: S.batch.calibration ? (p.reference || '') : '',
    // `teach` or `qualify`: label_rounds.py scores them apart.
    ...(S.batch.calibration && S.batch.stage ? { stage: S.batch.stage } : {}),
    channel: p.channel || '',
    rank: p.rank ?? '',
    score: p.score ?? '',
    // Provenance the campaign needs and cannot reconstruct later. `expert_id` is
    // part of the sheet's key; `labeller` is the display name beside it and is
    // never keyed on -- see apps_script/Code.gs.
    expert_id: Expert.id(),
    labeller: Expert.name(),
    labelled_at: new Date().toISOString(),
    seconds_on_point: secondsOnPoint(),
    // The imagery the call was actually made on, AT THE POINT. Without this a
    // disagreement between two interpreters is unresolvable — most of them will
    // turn out to be two different capture dates, not two different readings.
    imagery_a: wbCaptureNote('a'),
    imagery_b: wbCaptureNote('b'),
    // Which campaign file it was made on, since a newer one may differ.
    app_version: APP_VERSION + (CFG.fileVersion ? '+' + CFG.fileVersion : ''),
    _synced: false
  };
  // Only on an audit batch, so every other batch's rows are byte-for-byte what
  // they were (and the sync guard can tell an audit row by its keys).
  if (S.batch.audit) Object.assign(rec, auditFields(p, rec, S.labels[p.id]));
  S.labels[p.id] = rec;
  // The outbox write is the durability guarantee and stays synchronous. The
  // full-batch LS.save is not: it is a JSON.stringify of every label in the
  // batch, on the Enter path, for a copy the outbox already holds. Deferred to
  // idle, with a pagehide flush.
  const stored = Outbox.add(rec);
  delete S.drafts[p.id];
  markLabelsDirty();
  noteCalibration(p, rec);
  patchStrip(S.i);
  updateProgress();
  // Only on the save that actually locks it. Rebuilding a <select> on every
  // Enter is work on the path with the tightest budget in the app.
  if (!identityWasLocked) { identityWasLocked = true; renderIdentity(); }
  queueSync();
  toastSaved(rec, stored);
  perfMark('saveAck', Date.now() - t0);
  // An audit call that matches nothing on file stays put until it has a reason
  // or a revision: the reveal is on this point, and moving on hides it.
  if (auditOwesReason(p, rec)) { renderAudit(p); return; }
  if (advance !== false) next();
}

// ── deferred writes ─────────────────────────────────────────────────────────
// Save & Next had a budget of 150 ms and spent two synchronous full
// JSON.stringify + localStorage.setItem passes of it. Only one of the two is a
// durability guarantee (the outbox); this one is a convenience copy, so it goes
// to idle time with a pagehide flush behind it.
let labelsDirty = false;
function markLabelsDirty() {
  if (labelsDirty) return;
  labelsDirty = true;
  idle(flushLabels);
}
function flushLabels() {
  if (!labelsDirty || !S.batch) return;
  labelsDirty = false;
  // The same batch may be open in another tab: keep the newer call per sample
  // rather than writing this tab's copy over it.
  for (const [id, rec] of Object.entries(LS.load(S.batch.batch_id))) {
    const here = S.labels[id];
    if (!here || String(rec.labelled_at || '') > String(here.labelled_at || ''))
      S.labels[id] = rec;
  }
  LS.save(S.batch.batch_id, S.labels);
  LS.saveDrafts(S.batch.batch_id, S.drafts);
}
window.addEventListener('pagehide', () => { flushLabels(); flushDraft(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { flushLabels(); flushDraft(); }
});

// ── the save toast, and the undo it advertises ──────────────────────────────
// `goBack` has always restored the previous point with its answer reloaded,
// which is exactly right and was advertised nowhere. It also makes a stuck key
// visible: three identical toasts in a row is a thing you notice.
let toastTimer = null;
// 1.5 s was not enough to read "saved · Nature → Artificial", decide it was
// wrong, and reach the button the toast itself advertises. Backspace still
// works, but the button is the discoverable half.
const TOAST_MS = 4000;
function toast(html, ms) {
  const el = $('toast');
  if (!el) return null;
  el.innerHTML = html;
  el.style.display = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, ms || TOAST_MS);
  return el;
}
function toastSaved(rec, stored = true) {
  if (!stored) {
    const warn = toast('<b>This browser could not store that label.</b> Keep this tab '
      + 'open and press Export now, then free some space.');
    if (warn) clearTimeout(toastTimer);          // stays until the next save
    return;
  }
  const what = SCHEME.said(rec) || 'cannot interpret';
  const el = toast('Saved · <b>' + esc(what) + '</b> '
    + '<button id="toast-undo" title="Return to that sample with the answer '
    + 'reloaded (Backspace)">⌫ Undo</button>');
  if (!el) return;
  $('toast-undo').addEventListener('click', () => { el.style.display = 'none'; goBack(); });
  // Reaching for the undo must not race the timer that takes it away.
  el.onmouseenter = el.onfocusin = () => clearTimeout(toastTimer);
  el.onmouseleave = el.onfocusout = () => {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.display = 'none'; }, 1200);
  };
}

// ── the two queues ──────────────────────────────────────────────────────────
// Assignments come from the batch file, so both queues are correct with no
// network at all. The `labelled` cross-check is advisory on top of it: two
// experts opening a batch offline used to both see every point as available.
//
//   mine    the points this expert owns
//   second  the deliberate overlap — points the batch asks two people to read.
//           NOT "already called by somebody else": nothing here knows that, and
//           the UI must not imply it. See renderQueues().
//   all     everything, for a batch with no assignments in it
function assignedTo(point, id) {
  if (!point.primary_expert && !point.required_readers) return null;
  const readers = point.required_readers
    || (point.primary_expert ? [point.primary_expert] : []);
  return readers.indexOf(id) >= 0;
}

/** Does this batch put every point in front of every expert it names?
 *
 *  Cached on `S` by adoptBatch rather than recomputed: queueOf is called once
 *  per point by several whole-batch loops, and this walks every point.
 */
function isFullOverlap(batch, points) {
  const experts = (batch && batch.experts) || [];
  if (experts.length < 2 || !points.length) return false;
  return points.every(p => {
    const readers = p.required_readers || [];
    return experts.every(e => readers.indexOf(e) >= 0);
  });
}

/** Which queue does this point belong to for the current expert? */
function queueOf(point) {
  const id = Expert.id();
  const mine = assignedTo(point, id);
  if (mine === null) return 'all';                    // batch carries no assignments
  if (!mine) return null;                             // not mine at all
  // At 100% overlap, "primary" and "overlap" is a distinction with no content:
  // every point is read by everybody. Keeping the split would send an expert
  // through an arbitrary half of the batch and then announce that their primary
  // samples were done with half of it still to go -- and `primary_expert` is
  // still round-robin in the file, so which half is arbitrary in the literal
  // sense. One queue, in this expert's own order.
  if (S.fullOverlap) return 'mine';
  return point.primary_expert === id ? 'mine' : 'second';
}

// ── the order each expert walks the batch in ────────────────────────────────
// At 100% overlap both experts read every point, and the file has one order.
// Two people walking one list in one sequence share more than the points: they
// meet the same run of ambiguous cases at the same depth into a session, so
// fatigue, drift, and a hard call anchored by the one before it land on both
// readings OF THE SAME POINT. That is correlated error, and correlated error is
// exactly what an agreement number cannot see -- it makes two readers look more
// alike than they are, which is the one thing the overlap exists to measure.
//
// So each expert gets their own permutation. It is DERIVED, never stored: a
// pure function of (campaign, batch, expert), so the same person gets the same
// order after a reload, on another machine, and six weeks from now. An order
// that reshuffled itself between sessions would be worse than the shared one it
// replaces -- the progress strip is a place, and it would stop being one.
//
// Only the walk order moves. Everything downstream keys on `p.id` -- the
// sprites, the dense sidecar, the sheet row, `?point=` -- so a link still opens
// a colleague on the same point, at whatever position it holds for them.
//
// ONLY A FULLY-OVERLAPPED BATCH IS REORDERED, and that limit is the argument
// rather than caution: correlated error is only a risk on points two people
// both read, and a batch file's order is not arbitrary -- for an acquisition
// channel it is the RANKING. Reshuffling a split batch would throw the ranking
// away to decorrelate the 5% of it that is double-read, which is the trade
// backwards. At 100% overlap the ranking costs nothing to lose: every point is
// read by everybody, so none of them is a point that might not be reached.

/** FNV-1a over a string, to a 32-bit seed. */
function seedFrom(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: small, seedable, and far better than enough to shuffle 100. */
function rngFrom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The points in the order THIS expert walks them. With nobody selected, the
 *  file's order untouched -- an unidentified reader is not a reader yet. */
function orderedForExpert(points, batchId, expertId) {
  const id = expertId === undefined ? Expert.id() : expertId;
  if (!id || points.length < 2) return points.slice();
  const rand = rngFrom(seedFrom(
    (CFG.campaign || '') + '\u0000' + (batchId || '') + '\u0000' + id));
  const out = points.slice();
  for (let i = out.length - 1; i > 0; i--) {          // Fisher-Yates
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

/** Is this point still worth my time, in the queue I am working? */
function outstanding(point, queue) {
  if (S.labels[point.id]) return false;               // I did it
  const want0 = queue || S.queue;
  // Deferring is "come back to this one", not "show it to me again in four
  // seconds". A deferred point leaves the Enter path and returns as the
  // end-of-batch deferred queue, which is what makes the batch not complete.
  if (S.drafts[point.id] && want0 !== 'deferred') return false;
  const q = queueOf(point);
  if (q === null) return false;                       // assigned to somebody else
  const want = want0;
  if (want !== 'all' && q !== 'all' && q !== want) return false;
  // The debug override, behind the setup disclosure. The batch file is the
  // authority; this only exists for a batch that was cut without assignments.
  if (q === 'all' && $('skip-others').checked && S.others[point.id]) return false;
  return true;
}

function firstOutstanding() {
  let i = S.points.findIndex(p => outstanding(p));
  if (i < 0 && S.queue === 'mine') {
    // Nothing of mine left: fall through to the overlap queue rather than
    // parking on point 1 of a finished batch.
    i = S.points.findIndex(p => outstanding(p, 'second'));
    if (i >= 0) S.queue = 'second';
  }
  return i >= 0 ? i : 0;
}

function next() {
  // Advance to the next *outstanding* point, so a resumed batch does not walk
  // back over finished work; fall through to plain +1 once none are left.
  let j = -1;
  for (let k = S.i + 1; k < S.points.length; k++)
    if (outstanding(S.points[k])) { j = k; break; }
  if (j < 0)
    for (let k = 0; k < S.i; k++)
      if (outstanding(S.points[k])) { j = k; break; }
  // Nothing outstanding anywhere. It used to shuffle forward one index instead,
  // which meant a batch whose last few points were deferred or held by somebody
  // else simply never announced anything.
  if (j < 0) { announceDone(); return; }
  goTo(j);
}

/** Step back through the points actually visited, not through the index.
 *  After a mis-keyed save the point you want is the one you just left, and on a
 *  batch where Enter jumps over completed work that is rarely `S.i - 1`. */
function goBack() {
  S.history.pop();                       // the current point
  const previous = S.history.pop();      // the one before it
  if (previous === undefined) return;
  goTo(previous);
}

// ── calibration ─────────────────────────────────────────────────────────────
// A calibration batch carries known answers, and everyone does one before their
// first real batch. This is the campaign's answer to the standing verdict that
// Cropland/Nature label noise sets the change-F1 ceiling: without it, three
// people can label to three different standards for a month and the only sign is
// an agreement number at the end, when it is too late to act on.
//
// The reference is never shown before the call. `immediate` feedback teaches,
// `end` feedback assesses; neither reveals the answer while it could anchor one.
let calFeedback = null;

function noteCalibration(point, rec) {
  if (!S.batch.calibration || S.batch.feedback !== 'immediate') return;
  if (!point.reference) return;
  calFeedback = calibrationRow(point, rec);
}

/** One point's call against its reference. */
function calibrationRow(point, rec) {
  return { id: point.id, i: S.points.indexOf(point),
           said: SCHEME.said(rec) || '(cannot interpret)',
           reference: point.reference,
           hit: SCHEME.said(rec) === point.reference,
           confidence: rec.confidence, notes: rec.notes || '' };
}

/** May references be shown at all yet. `immediate` (teach) shows each one after
 *  its own call; `end` (qualify) shows none until every point this expert was
 *  given has been called, so a qualification read is never anchored mid-set. */
function calibrationRevealed() {
  if (!S.batch || !S.batch.calibration) return false;
  if (S.batch.feedback === 'immediate') return true;
  return S.points.every(p => queueOf(p) === null || !!S.labels[p.id]);
}

// The feedback line used to show only the LAST save, so stepping back to an
// earlier sample showed the most recent sample's reference rather than its own
// (a labeller's report, 2026-09-25). A called point now shows its own; an
// uncalled one shows the call just made, which is what arrives after Enter.
function renderCalibration(p) {
  if (S.batch && S.batch.audit) { renderAudit(p); return; }
  const el = $('cal-feedback');
  const rec = p && S.labels[p.id];
  const f = rec && p.reference && calibrationRevealed()
    ? calibrationRow(p, rec) : calFeedback;
  if (!f) { el.style.display = 'none'; return; }
  el.style.display = '';
  el.className = f.hit ? 'hit' : 'miss';
  el.innerHTML = (f.hit
    ? '✓ <b>' + esc(f.id) + '</b> agreed with the reference — '
      + esc(f.reference) + '.'
    : '✗ <b>' + esc(f.id) + '</b>: you said <b>'
      + esc(f.said) + '</b>, the reference says <b>'
      + esc(f.reference) + '</b>.')
    + ' <button type="button" class="linkish" id="cal-review">All samples</button>';
  $('cal-review').onclick = () => setLoading('Calibration so far', calibrationReview());
}

/** Agreement with the reference, and where it broke. */
function calibrationScore() {
  const rows = [];
  for (const point of S.points) {
    const rec = S.labels[point.id];
    if (!rec || !point.reference) continue;
    rows.push(calibrationRow(point, rec));
  }
  const hits = rows.filter(r => r.hit).length;
  return { n: rows.length, hits, rows };
}

/** Every called sample against its reference, each one a link back to the
 *  point. The pair summary says which boundary; this says which samples, which
 *  is what a labeller wants to keep open while doing the real batches. */
function calibrationTable(rows) {
  return '<div class="cal-wrap"><table class="cal-table"><thead><tr><th></th><th>Sample</th>'
    + '<th>You said</th><th>Reference</th></tr></thead><tbody>'
    + rows.map(r => '<tr class="' + (r.hit ? 'hit' : 'miss') + '"><td>'
      + (r.hit ? '✓' : '✗') + '</td><td><button class="pick" data-act="goto" '
      + 'data-arg="' + r.i + '">' + esc(r.id) + '</button></td><td>'
      + esc(r.said) + '</td><td>' + esc(r.reference) + '</td></tr>').join('')
    + '</tbody></table></div>';
}

function calibrationReview() {
  const { rows } = calibrationScore();
  if (!rows.length) return '<div class="sub left"><p>Nothing called yet.</p></div>'
    + '<div class="go-row"><button class="go" data-act="close">Close</button></div>';
  const misses = rows.filter(r => !r.hit);
  return '<div class="sub left"><p>' + (rows.length - misses.length) + ' of '
    + rows.length + ' agreed. Disagreements first; click a sample to go back '
    + 'to it.</p>' + calibrationTable(misses.concat(rows.filter(r => r.hit)))
    + '</div><div class="go-row"><button class="go secondary" data-act="calcsv">'
    + 'Download as CSV</button><button class="go" data-act="close">Close</button></div>';
}

// ── label audit ─────────────────────────────────────────────────────────────
// An audit batch re-reads points that already have a label on file. The label
// is shown only after this reader has saved a call of their own, and that first
// call is stamped `blind_transition` and never changes: it is the unanchored
// measurement, and the reason the reveal waits. Everything after the reveal --
// a revised call, a reason -- is the verification, recorded beside it.
const AUDIT_CANNOT = 'cannot interpret';
const AUDIT_REASONS = [
  { key: 'assigned_wrong', label: 'The label on file is wrong' },
  { key: 'ambiguous', label: 'Genuinely ambiguous' }
];

/** A call as the audit compares it: an uninterpretable save is a call too. */
function auditCall(rec) { return SCHEME.said(rec) || AUDIT_CANNOT; }

/** The audit columns for a save, given this reader's previous revision.
 *
 *  `blind_transition` is the first call and is carried forward from `prev`
 *  forever. `mismatch_reason` is '' on a match, `revised` when the reader moved
 *  to a label on file after seeing it, and otherwise the reason they chose --
 *  kept only while the call it explains stands. */
function auditFields(p, rec, prev) {
  const assigned = p.assigned || [];
  const blind = (prev && prev.blind_transition) || auditCall(rec);
  const final = auditCall(rec);
  let reason = '';
  if (assigned.includes(final)) reason = final !== blind ? 'revised' : '';
  else if (prev && auditCall(prev) === final
           && AUDIT_REASONS.some(r => r.key === prev.mismatch_reason))
    reason = prev.mismatch_reason;
  return { assigned: assigned.join('|'), blind_transition: blind,
           mismatch_reason: reason };
}

/** The call matches nothing on file and no reason has been given. */
function auditOwesReason(p, rec) {
  return !!(S.batch && S.batch.audit && rec && p.assigned
    && !p.assigned.includes(auditCall(rec)) && !rec.mismatch_reason);
}

function setAuditReason(key) {
  const p = S.points[S.i];
  const prev = p && S.labels[p.id];
  if (!prev || !S.batch.audit) return;
  // A NEW object: the outbox takes identity as the revision (see sendGroup), so
  // mutating `prev` would let an in-flight acknowledgement swallow this change.
  const rec = Object.assign({}, prev, { mismatch_reason: key,
    labelled_at: new Date().toISOString(), _synced: false });
  S.labels[p.id] = rec;
  Outbox.add(rec);
  markLabelsDirty();
  patchStrip(S.i);
  updateProgress();          // a reason is what turns the batch complete
  queueSync();
  next();
}

function renderAudit(p) {
  const el = $('cal-feedback');
  const rec = p && S.labels[p.id];
  if (!rec || !p.assigned) { el.style.display = 'none'; el.innerHTML = ''; return; }
  const final = auditCall(rec);
  const blind = rec.blind_transition || final;
  const hit = p.assigned.includes(final);
  let html = (p.assigned.length > 1 ? 'Two readings on file: ' : 'On file: ')
    + p.assigned.map(a => '<b>' + esc(a) + '</b>').join(' and ') + '.';
  if (p.assigned_note)
    html += ' <span class="audit-note">' + esc(p.assigned_note) + '</span>';
  html += '<br>Your blind call: <b>' + esc(blind) + '</b>'
    + (blind !== final ? ', revised to <b>' + esc(final) + '</b>' : '') + '.';
  if (!hit)
    html += '<div class="audit-reasons">Why do they differ? '
      + AUDIT_REASONS.map(r => '<button type="button" class="audit-reason'
        + (rec.mismatch_reason === r.key ? ' on' : '') + '" data-reason="'
        + r.key + '">' + esc(r.label) + '</button>').join('')
      + '<div class="audit-hint">Or change your call above and save again — '
      + 'your blind call is kept.</div></div>';
  el.style.display = '';
  el.className = hit ? 'hit' : 'miss';
  el.innerHTML = html;
  el.querySelectorAll('button.audit-reason').forEach(b => {
    b.onclick = () => setAuditReason(b.dataset.reason);
  });
}

/** An audit row: every audit save has a non-empty `blind_transition`. By value,
 *  not by key -- a row restored from a current sheet carries every column,
 *  this one empty, and must not be held as an audit row. */
function isAuditGroup(group) {
  return group.rows.some(r => !!r.blind_transition);
}

/** The deployed script stores the audit columns. A copy of Code.gs from before
 *  them accepts the POST, acknowledges every row and drops the three columns --
 *  the blind call among them -- without a word, so the rows wait here instead. */
function sheetTakesAudit() {
  return SYNC.auditOk;
}
const AUDIT_STALE = 'The Sheet script predates the label audit: audit rows are '
  + 'held on this computer, not lost. Paste the current Code.gs into the '
  + "Sheet's Apps Script, deploy, and reload.";

const CAL_COLS = ['point_id', 'lon', 'lat', 'agree', 'you_said', 'reference',
  'confidence', 'notes', 'link'];

/** The review as a file to keep, with a link that reopens each sample. */
function downloadCalibration() {
  if (!calibrationRevealed()) return;
  const url = new URL(location.href);
  const rows = calibrationScore().rows.map(r => {
    const p = S.points[r.i];
    url.searchParams.set('point', r.id);
    return { point_id: r.id, lon: p.lon, lat: p.lat, agree: r.hit ? 1 : 0,
             you_said: r.said, reference: r.reference,
             confidence: r.confidence, notes: r.notes, link: url.toString() };
  });
  const blob = new Blob([toCSV(rows, CAL_COLS)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = S.batch.campaign + '_' + S.batch.batch_id + '_'
    + (Expert.id() || 'me') + '_vs_reference.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function calibrationReport() {
  const { n, hits, rows } = calibrationScore();
  if (!n) return '';
  const pct = (100 * hits / n).toFixed(0);
  const misses = rows.filter(r => !r.hit);
  // Which boundary is at fault, not just how many were wrong -- one interpreter
  // consistently calling long fallow Cropland is a fixable briefing, and it
  // looks nothing like scattered mistakes.
  const pairs = {};
  for (const m of misses) {
    const key = m.reference + '  →  you said ' + m.said;
    pairs[key] = (pairs[key] || 0) + 1;
  }
  const worst = Object.entries(pairs).sort((a, b) => b[1] - a[1]).slice(0, 6);
  return '<div class="sub left"><p>You agreed with the reference on <b>' + hits
    + ' of ' + n + '</b> (' + pct + '%).</p>'
    + (worst.length
        ? '<p style="margin-top:8px">Where it differed:</p><ul style="margin:6px 0 0 18px">'
          + worst.map(([k, v]) => '<li>' + esc(k) + (v > 1 ? ' ×' + v : '')
                                 + '</li>').join('') + '</ul>'
          + '<p style="margin-top:8px">The samples that differed:</p>'
          + calibrationTable(misses)
        : '<p style="margin-top:8px">No disagreements.</p>')
    + '<p style="margin-top:10px">The reference is one careful reading, not '
    + 'truth. A disagreement is worth a conversation about the legend rather '
    + 'than an assumption that you were wrong. Download the list to keep it '
    + 'beside you for the real batches; the full list stays under '
    + '<i>All samples</i> on any called point.</p></div>';
}

function announceDone() {
  const n = Object.keys(S.labels).length;
  // Nothing to announce: this expert was never given any of it. Saying "batch
  // complete — 0 of 100" would read as a claim about the batch.
  const c = queueCounts();
  if (!n && !c.mine && !c.second
      && S.points.some(q => queueOf(q) !== 'all')) {
    setLoading('No samples are assigned to you',
      'This batch has named readers, and ' + esc(Expert.name() || 'you')
      + ' is not one of them. Select another batch, or ask the project '
      + 'coordinator to check the assignment.'
      + '<br><div class="go-row"><button class="go secondary" '
      + 'data-act="close">View anyway</button></div>');
    return;
  }
  const deferred = S.points.filter(q => S.drafts[q.id] && !S.labels[q.id]);
  const second = S.points.filter(q => outstanding(q, 'second')).length;
  if (S.batch.calibration) {
    setLoading('Calibration complete', calibrationReport()
      + '<div class="go-row"><button class="go secondary" data-act="calcsv">'
      + 'Download as CSV</button>'
      + '<button class="go" data-act="close">Close</button></div>');
    return;
  }
  // A batch is not complete while a deferred point is still deferred. Saying
  // "complete" over four half-made calls is how they get forgotten.
  if (deferred.length) {
    setLoading(deferred.length + ' deferred sample'
      + (deferred.length === 1 ? '' : 's') + ' left',
      'Your partial selections and notes have been kept. Complete these samples '
      + 'before finishing the batch.<br><br>'
      + deferred.slice(0, 12).map(q =>
          '<button class="pick" data-act="goto" data-arg="'
          + S.points.indexOf(q) + '">' + esc(q.id) + '</button>').join('')
      + '<div class="go-row"><button class="go secondary" '
      + 'data-act="close">Later</button></div>');
    return;
  }
  if (S.queue === 'mine' && second) {
    setLoading('Your primary samples are done — ' + second + ' overlap sample'
      + (second === 1 ? '' : 's') + ' to go',
      'Overlap samples are assigned to <b>two</b> ecologists and must be '
      + 'interpreted independently. The other ecologist’s answer remains hidden '
      + 'so agreement can be measured without bias.'
      + '<br><br><button class="go" data-act="queue" data-arg="second">'
      + 'Start overlap samples</button>');
    return;
  }
  // It said "sync it, then take the next batch" and then offered one button,
  // *back to the batch*. Both named actions meant closing the dialog and going
  // to find controls in the card stack -- at the single moment in the loop
  // where AL4's whole finding depends on the next batch actually being taken.
  const held = Outbox.size();
  const next = nextBatchEntry();
  setLoading('Batch complete — ' + n + ' of ' + myWorkload() + ' labelled',
    'Sync your completed labels, then continue to the next assigned batch. '
    + 'Labels remain saved in this browser until the project database accepts them.'
    + '<br><br>' + batchShapeHTML()
    + '<div class="go-row">'
    + (CFG.sheetUrl
        ? '<button class="go" id="done-sync">'
          + (held ? '\u21E7 Sync ' + held + ' label' + (held === 1 ? '' : 's')
                  : '\u21E7 Sync')
          + '</button>'
        : '<button class="go" id="done-export">\u2B07 Export</button>')
    + (next
        ? '<button class="go' + (CFG.sheetUrl ? ' secondary' : '')
          + '" id="done-next">Next batch \u00B7 '
          + esc(next.batch_id || next.file) + '</button>'
        : '')
    + '<button class="go secondary" id="done-back">Back to batch</button>'
    + '</div>');
  const on = (id, fn) => { const b = $(id); if (b) b.addEventListener('click', fn); };
  on('done-back', hideLoading);
  on('done-export', () => { exportBatch(); hideLoading(); });
  on('done-sync', () => {
    const b = $('done-sync');
    b.disabled = true; b.textContent = 'Syncing\u2026';
    syncBackoff = 2000;
    Promise.resolve(syncNow()).then(() => {
      if (!$('done-sync')) return;
      const left = Outbox.size();
      b.textContent = left ? left + ' still saved locally — Retry' : '\u2713 Synced';
      b.disabled = !left;
    });
  });
  on('done-next', () => { hideLoading(); openBatchFile(next.file); });
}

/** The next manifest entry with unfinished points assigned to this expert.
 *  Same rule `pickEntryBatch` boots with, minus the batch already open. */
function nextBatchEntry() {
  const id = Expert.id();
  if (!id || !S.manifest.length) return null;
  const here = S.batch && S.batch.batch_id;
  return S.manifest.find(b => {
    if (b.batch_id === here) return false;
    return batchIsMine(b, id) && !batchLooksDone(b);
  }) || null;
}

// ── the view is addressable ─────────────────────────────────────────────────
// A two-expert campaign settles disagreements by one person looking at what
// the other looked at, and until now the only thing this app could hand over
// was a batch. `?point=p0042&scheme=NIR/SWIR1/RED&w=640` opens the point, on
// the same imagery, under the same stretch — which is the difference between
// "we disagree about that point" and "we disagree about the legend".
//
// `batch` is written too. It used to be carried only if the interpreter had
// ARRIVED with one, and most arrive through the manifest -- so the link they
// sent named a point and no batch, and the reader who opened it got their own
// entry batch and a point it does not carry. A dropped file has no address, so
// the link then names none (the drop handler clears `S.batchUrl` for this).
//
// Everything else in the query string is left exactly as it was: `campaign`
// and the Earth Engine settings are read at boot and a rewrite that dropped
// them would break the link the interpreter was sent. `expert` is
// deliberately NOT written: the annotation key is `(campaign, batch_id,
// point_id, expert_id)`, and an id that arrives from a pasted URL is an id
// somebody else chose.
function syncDeepLink() {
  if (!window.history || !history.replaceState) return;
  const q = new URLSearchParams(location.search);
  const p = S.points[S.i];
  if (p) q.set('point', p.id); else q.delete('point');
  q.delete('expert');
  q.delete('expert_id');
  const src = deepLinkBatch();
  if (src) q.set('batch', src); else if (S.batch) q.delete('batch');
  q.set('scheme', chipVis.combo);
  q.set('w', String(chipVis.w));
  try { history.replaceState(null, '', location.pathname + '?' + q.toString()); }
  catch (e) { /* file:// in some browsers refuses; the app still works */ }
}

/** How a link should name the batch on screen, or null if it has no address:
 *  the bare file name when it sits beside the manifest (what `resolveBatch`
 *  expands), otherwise the URL it was fetched from. */
function deepLinkBatch() {
  if (!S.batch || !S.batchUrl) return null;
  const file = S.batchUrl.split('?')[0].split('/').pop();
  const base = CFG.manifest.replace(/[^/]*$/, '');
  return S.batchUrl === base + file ? file : S.batchUrl;
}

/** Put the link to this point, as the address bar has it, on the clipboard --
 *  the thing a labeller sends when they want a second opinion. */
async function copyPointLink(a) {
  if (a.textContent === 'Link copied') return;
  syncDeepLink();
  const url = location.href;
  try { await navigator.clipboard.writeText(url); a.textContent = 'Link copied'; }
  catch (e) { window.prompt('Copy this link:', url); return; }
  setTimeout(() => { a.textContent = 'Copy link'; }, 1500);
}

/** The point a link named, or -1. Matched on `id`, never on index: a batch is
 *  re-cut between rounds and position is not identity. */
function deepLinkPoint() {
  const want = new URLSearchParams(location.search).get('point');
  if (!want) return -1;
  return S.points.findIndex(p => String(p.id) === String(want));
}

function goTo(i) {
  if (!S.points.length) return;
  const t0 = Date.now();
  flushDraft();                       // the point being left keeps its draft
  S.i = Math.max(0, Math.min(S.points.length - 1, i));
  const p = S.points[S.i];
  S.tStart = Date.now();
  S.awayMs = 0;
  S.hiddenAt = document.hidden ? Date.now() : 0;
  if (S.history[S.history.length - 1] !== S.i) S.history.push(S.i);
  if (S.history.length > 200) S.history.shift();

  $('pt-id').textContent = p.id;
  renderChannelBadge(p);

  $('pt-coords').innerHTML =
    p.lat.toFixed(5) + ', ' + p.lon.toFixed(5)
    + ' <a href="' + googleEarthUrl(p.lat, p.lon) + '" target="_blank" '
    + 'rel="noopener" title="Google Earth, for the oblique and historical views '
    + 'not available in the in-app Wayback view">Google Earth</a>'
    + ' <a href="' + waybackSiteUrl(p.lat, p.lon) + '" target="_blank" '
    + 'rel="noopener" title="Open this sample in the official Esri Wayback site">Wayback</a>'
    + ' <a href="' + explorerUrl(p.lat, p.lon) + '" target="_blank" rel="noopener" '
    + 'title="EO Time Series Explorer — Sentinel-2 scenes for this sample as '
    + 'a chip series and an index plot, opened on the scheme and index you are '
    + 'using here. No sign-in required.">Time-series explorer</a>'
    + ' <a href="#" id="pt-share" title="Copy a link that opens this exact '
    + 'sample, on the same filmstrip scheme and width, for whoever you are '
    + 'asking. It does not carry your expert id.">Copy link</a>';
  $('pt-share').onclick = e => { e.preventDefault(); copyPointLink(e.currentTarget); };

  syncDeepLink();

  renderMeta(p);
  renderModelHint(p);
  renderOthers(p);
  renderSecondBanner(p);
  renderCalibration(p);
  renderEvidence(p);

  const rec = S.labels[p.id];
  if (rec) loadForm(rec);
  else if (S.drafts[p.id]) loadDraft(S.drafts[p.id]);
  else clearForm();

  flyToPoint(p);
  eeOnPointChange(p);        // the overlay is minted per point, not per globe
  buildStrip();
  updateProgress();
  perfMark('pointReady', Date.now() - t0);
  prefetchAhead();
}

// ── blinding ────────────────────────────────────────────────────────────────
// Two groups of context, and the distinction is the whole design:
//
//   "About this location"   — WorldCover class, slope, biome. Visible, always.
//                             §AL-T's coverage gap is *why* these points are in
//                             the batch and the interpreter should see it.
//   "Why it was selected"   — rank, acquisition score, channel. Hidden until the
//                             point is saved. A point labelled "rank 1,
//                             uncertainty" is a point the interpreter has been
//                             told the model finds hard, before they look at it.
function revealed(p) { return !!S.labels[p.id]; }

function renderChannelBadge(p) {
  const ch = $('pt-channel');
  if (p.channel && revealed(p)) {
    ch.style.display = '';
    ch.textContent = p.channel;
    ch.className = 'badge ' + p.channel;
  } else ch.style.display = 'none';
}

function renderMeta(p) {
  const about = [];
  for (const [k, v] of Object.entries(p.meta || {}))
    if (v !== '' && v != null) about.push([k.replace(/_/g, ' '), v]);
  const why = [];
  if (revealed(p)) {
    if (p.rank != null) why.push(['rank in batch', p.rank]);
    if (p.score != null) why.push(['acquisition score', Number(p.score).toFixed(4)]);
    if (p.channel) why.push(['channel', p.channel]);
    for (const [k, v] of Object.entries(p.meta_after || {}))
      if (v !== '' && v != null) why.push([k.replace(/_/g, ' '), v]);
  }
  const sec = $('sec-meta');
  if (!about.length && !why.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  const table = rows => '<table class="meta-table">' + rows.map(([k, v]) =>
    '<tr><td class="k">' + esc(k) + '</td><td class="v">' + esc(v)
    + '</td></tr>').join('') + '</table>';
  $('meta-head').textContent = about.length ? 'About this location' : 'Why it was selected';
  $('meta-table').innerHTML = about.length ? table(about) : '';
  const whyEl = $('meta-why');
  if (why.length) {
    whyEl.style.display = '';
    whyEl.innerHTML = '<div class="lab" style="margin-top:10px">Why it was '
      + 'selected</div>' + table(why);
  } else {
    whyEl.style.display = 'none';
    whyEl.innerHTML = '';
  }
}

/** The overlap queue's banner. Says what this reading is for, and that the
 *  other call is hidden deliberately rather than missing. */
function renderSecondBanner(p) {
  const el = $('second-banner');
  const q = queueOf(p);
  if (q !== 'second') { el.style.display = 'none'; return; }
  const who = (S.others[p.id] || []).map(id => Expert.nameOf(id));
  el.style.display = '';
  el.innerHTML = '<b>Independent overlap sample.</b> '
    + (who.length ? esc(who.join(', ')) + ' has' : 'Another expert has')
    + ' already interpreted this sample. Their class, notes and confidence are '
    + 'deliberately hidden — the overlap only counts if you work '
    + 'independently.';
}

// The posterior and the conformal set, not offered until the point is saved and
// then behind a closed <details>. See the header comment: on this target a confident model is not evidence, it is the thing
// being corrected.
function renderModelHint(p) {
  const el = $('model-hint');
  if (!revealed(p) || (!p.prior && !p.conformal_set)) { el.style.display = 'none'; return; }
  el.style.display = '';
  el.open = false;
  let html = '';
  if (p.prior) {
    const entries = Object.entries(p.prior).sort((a, b) => b[1] - a[1]).slice(0, 5);
    html += '<table class="meta-table">' + entries.map(([k, v]) =>
      '<tr><td class="k">' + esc(k) + '</td><td class="v">'
      + Number(v).toFixed(3) + '</td></tr>').join('') + '</table>';
  }
  if (p.conformal_set && p.conformal_set.length) {
    html += '<div style="margin-top:6px"><b>Shortlist (right 9 times in 10):</b> '
      + p.conformal_set.map(esc).join(', ')
      + '<div class="why" style="margin-top:4px">Not a prediction — a set of '
      + 'answers wide enough that the truth is inside it about nine times out '
      + 'of ten, worked out separately for each transition so the rare ones are '
      + 'covered as well as the common ones.</div></div>';
  }
  $('model-hint-body').innerHTML = html;
}

// ── the strip ───────────────────────────────────────────────────────────────
// Rebuilt once per batch and *patched* thereafter. It used to rebuild every dot
// and re-attach every listener on every save and every goTo, then force a
// synchronous layout with scrollIntoView. At the 100 points this was written
// against that was a few milliseconds; round two is sized at ~1,250.
let stripBuiltFor = null;

function dotClass(p, i) {
  const rec = S.labels[p.id];
  if (rec) return rec.flags && rec.flags.includes('uninterpretable')
    ? 'skipped' : 'done';
  if (S.drafts[p.id]) return 'deferred';
  return S.others[p.id] ? 'other' : '';
}

function dotTitle(p) {
  const rec = S.labels[p.id];
  if (rec) return p.id + ' — ' + (SCHEME.said(rec) || 'cannot interpret');
  if (S.drafts[p.id]) return p.id + ' — deferred, partly completed';
  if (S.others[p.id])
    return p.id + ' — held by '
      + S.others[p.id].map(id => Expert.nameOf(id)).join(', ');
  return p.id + ' — not interpreted';
}

// Roving tabindex: one Tab stop for the whole strip, not 1,250 of them. Tab
// reaches the current point and ←/→/Home/End walk it from there -- putting
// every dot in the tab order would mean Tabbing past a thousand controls to
// get from the strip to the Save button.
//
// `buildStrip` repaints every dot on every navigation, so this runs 1,250 times
// per Enter. `role` never changes and is set once at creation; `dotTitle` is
// computed once rather than twice; and the whole desired state is compared as
// one string before anything is written, which is correct by construction --
// it needs no view about WHICH of labels/drafts/others/S.i moved.
function paintDot(el, i) {
  const p = S.points[i];
  const cur = i === S.i;
  const cls = 'dot ' + dotClass(p, i) + (cur ? ' cur' : '');
  const title = dotTitle(p);
  const label = S.labels[p.id] ? '' : String(i + 1);
  const state = cls + '\u0000' + title + '\u0000' + label + (cur ? '\u00001' : '');
  if (el._paint === state) return;
  el._paint = state;
  el.className = cls;
  el.title = title;
  el.setAttribute('aria-label', title);
  el.setAttribute('tabindex', cur ? '0' : '-1');
  el.setAttribute('aria-current', cur ? 'true' : 'false');
  if (el.textContent !== label) el.textContent = label;
}

function buildStrip() {
  const strip = $('strip');
  if (!S.points.length) { strip.innerHTML = ''; stripBuiltFor = null; return; }
  const tag = (S.batch ? S.batch.batch_id : '') + '/' + Expert.id()
            + '/' + S.points.length;
  if (stripBuiltFor === tag) {
    // Same batch: repaint in place rather than re-creating 1,250 nodes.
    const dots = strip.children;
    for (let i = 0; i < dots.length; i++) paintDot(dots[i], i);
    scrollStripToCurrent();
    return;
  }
  strip.innerHTML = S.points.map((_, i) =>
    '<div class="dot" role="button" data-i="' + i + '"></div>').join('');
  const dots = strip.children;
  for (let i = 0; i < dots.length; i++) paintDot(dots[i], i);
  stripBuiltFor = tag;
  scrollStripToCurrent();
}

/** One dot changed. Everything else on the strip is already right. */
function patchStrip(i) {
  const strip = $('strip');
  const el = strip.children[i];
  if (!el) { buildStrip(); return; }
  paintDot(el, i);
}

function scrollStripToCurrent() {
  const el = $('strip').children[S.i];
  if (el) el.scrollIntoView({ block: 'nearest', inline: 'center' });
}

// Delegated, so switching point does not re-attach 1,250 listeners.
function wireStrip() {
  const strip = $('strip');
  if (!strip) return;
  strip.addEventListener('click', e => {
    const dot = e.target.closest('.dot');
    if (dot) goTo(Number(dot.dataset.i));
  });
  // Delegated for the same reason. The window handler's ←/→ already walks
  // points, but it does not move the FOCUS, so a keyboard user who has tabbed
  // into the strip would lose it on the first arrow press.
  strip.addEventListener('keydown', e => {
    const dot = e.target.closest && e.target.closest('.dot');
    if (!dot) return;
    const i = Number(dot.dataset.i);
    let to = null;
    if (e.key === 'ArrowRight') to = Math.min(S.points.length - 1, i + 1);
    else if (e.key === 'ArrowLeft') to = Math.max(0, i - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = S.points.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') to = i;
    else return;
    e.preventDefault();
    e.stopPropagation();
    goTo(to);
    const next = strip.children[to];
    if (next) { focusFromKeyboard = true; next.focus(); }
  });
}
if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', wireStrip);
else wireStrip();

// ── the queues, on screen ───────────────────────────────────────────────────
function anyLabelled() { return Object.keys(S.labels).length > 0; }

function queueCounts() {
  let mine = 0, second = 0, unassigned = 0;
  for (const p of S.points) {
    if (S.labels[p.id]) continue;
    const q = queueOf(p);
    if (q === 'mine') mine++;
    else if (q === 'second') second++;
    else if (q === 'all') unassigned++;
  }
  return { mine, second, unassigned };
}

function setQueue(which) {
  S.queue = which;
  renderQueues();
  buildStrip();
  const i = S.points.findIndex(p => outstanding(p));
  if (i >= 0) goTo(i); else announceDone();
}

function renderQueues() {
  const c = queueCounts();
  const assigned = S.points.some(p => queueOf(p) !== 'all');
  // Two buttons, one of which would read "Independent overlap (0)" while the
  // other held the whole batch, is worse than no buttons: it invites the reader
  // to look for work that is not in a queue because it is in both.
  $('queue-row').style.display = (assigned && !S.fullOverlap) ? 'flex' : 'none';
  $('q-mine').textContent = 'My samples (' + c.mine + ')';
  // NOT "second readings". Assignment comes from the batch file and says only
  // that two people are meant to read this point -- nothing here knows whether
  // the other one has, and on a fresh batch they usually have not. Telling an
  // interpreter they are following somebody is an anchor even when the call is
  // hidden, and it is an anchor on the measurement the overlap exists to make.
  $('q-second').textContent = 'Independent overlap (' + c.second + ')';
  $('q-mine').classList.toggle('on', S.queue === 'mine');
  $('q-second').classList.toggle('on', S.queue === 'second');
  // Only when there is something to say. An always-present line of explanation
  // in a card stack that sits on top of the imagery is a line of imagery the
  // interpreter does not get to look at.
  $('queue-note').innerHTML =
    (assigned && !c.mine && !c.second && !anyLabelled())
      ? '<b>No samples in this batch are assigned to you.</b> Check the selected '
        + 'batch or ask the project coordinator to check your assignment.'
      : '';
}

/** How many readings THIS expert owes on this batch.
 *
 *  Not `S.points.length`. b001 splits 100 points into 47 for e1, 48 for e2 and
 *  5 read by both -- so each expert owes 52 or 53 and a finished batch used to
 *  read "52 / 100", which is not a slow labeller, it is a wrong denominator.
 *  Falls back to the whole batch for a batch cut without assignments. */
function myWorkload() {
  let mine = 0;
  for (const p of S.points) if (queueOf(p) !== null) mine++;
  return mine;
}

function updateProgress() {
  const records = Object.values(S.labels);
  const done = records.length;
  const total = myWorkload();
  const n = total || 1;
  const pct = Math.min(100, 100 * done / n);
  $('progress').style.width = pct.toFixed(1) + '%';
  $('progress-wrap').setAttribute('aria-valuenow', Math.round(pct));
  $('progress-wrap').setAttribute('aria-valuetext',
    done + ' of ' + total + ' assigned samples completed');
  // "Complete" means every sample assigned to you is called AND, on an audit
  // batch, none still owes the reason a mismatch asks for: that point is saved
  // but not finished, and a green badge over it would say otherwise.
  const owing = S.batch && S.batch.audit
    ? S.points.filter(p => auditOwesReason(p, S.labels[p.id])).length : 0;
  const closed = batchClosed(currentEntry());
  const complete = closed || (total > 0 && done >= total && !owing);
  const pill = $('pill-progress');
  pill.textContent = closed ? '\u2713 Batch completed'
    : complete ? '\u2713 Batch complete \u00B7 ' + done + ' / ' + total
    : done + ' / ' + total + (owing ? ' \u00B7 ' + owing + ' need a reason' : '');
  pill.classList.toggle('ok', complete);
  pill.classList.toggle('warn', !complete && owing > 0);
  // Re-rendered when this batch's state flips AND when the batch changes: the
  // one just left now reads from localStorage and must keep its mark.
  const stamp = (S.batch && S.batch.batch_id) + ':' + complete;
  S.batchComplete = complete;
  if (stamp !== S.batchCompleteStamp) { S.batchCompleteStamp = stamp; renderBatchSelect(); }
  $('pill-progress').title = closed
    ? 'This batch is closed: its labelling round is finished for everyone.'
    : complete
    ? 'Every sample assigned to you in this batch is labelled.'
    : owing ? owing + ' audit sample' + (owing === 1 ? '' : 's')
      + ' differ from the label on file and still need a reason.'
    : total === S.points.length
    ? 'This batch has no reader assignments, so all ' + total + ' samples are yours.'
    : 'Your progress in this batch. Its ' + S.points.length
      + ' samples are divided between the assigned ecologists.';
  renderQueues();
  // The live change/stable tally used to sit under the strip while the batch was
  // being made. That is a running total of your own answers in your eyeline: a
  // batch reading 0 change at point 40 is an argument for calling point 41
  // change, which is exactly the anchoring the hidden posterior exists to
  // prevent. It moves to batch completion, where it is a check rather than a
  // nudge. The plain N / 100 stays.
  $('counts').innerHTML = '';
}

/** The shape of what you produced. Shown at the end of a batch — a batch coming
 *  back 0% change or 60% change is worth noticing, and noticing it afterwards
 *  costs nothing that noticing it during would not have distorted. */
function batchShape() {
  let change = 0, stable = 0, unusable = 0;
  for (const rec of Object.values(S.labels)) {
    if ((rec.flags || []).includes('uninterpretable')) unusable++;
    else if (rec.is_change === 1 || rec.is_change === '1') change++;
    else stable++;
  }
  return { change, stable, unusable };
}

function batchShapeHTML() {
  const { change, stable, unusable } = batchShape();
  if (!(change + stable + unusable)) return '';
  return '<div style="font-size:12px;color:var(--muted);margin:6px 0">'
    + (SCHEME.two ? '<b>' + change + '</b> change · <b>' + stable + '</b> stable'
                  : '<b>' + stable + '</b> classified')
    + (unusable ? ' · <b>' + unusable + '</b> unusable' : '') + '</div>';
}

// ════════════════════════════════════════════════════════════════════════════
// Map
// ════════════════════════════════════════════════════════════════════════════
let map;
const APP_VERSION = '1.3.0';

// "Am I looking at the new one?" is otherwise a question you answer by reading
// a diff. `document.lastModified` is the HTML's own timestamp, so a stale page
// says so in its first console line.
console.info('[label-app] v' + APP_VERSION + ', built ' + document.lastModified);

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
  BASES[l.key] = { tiles: [tileUrl(l)], maxzoom: l.maxZoom || 19,
                   attribution: esc(l.attribution || l.name) };
const LABEL_TILES = ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'];

// TWO insertion anchors, because one was not enough and the failure was a
// z-order that changed by itself as the interpreter worked.
//
// Wayback and the Earth Engine rasters both used to insert before `labels`,
// and `addLayer(l, beforeId)` puts a layer immediately BELOW `beforeId` --
// which means immediately ABOVE everything already there. So whichever of the
// two was touched last won the top slot, and both orders happen in ordinary
// use: pick an overlay and then turn the archive on and Wayback covers the
// overlay; step to the next point, which re-mints the overlay per point, and a
// 70%-opaque class raster covers the whole cell and the imagery with it. The
// interpreter sees the layer they are labelling from disappear, having changed
// nothing but the point.
//
// **Wayback is a basemap.** It is not an overlay that happens to be imagery --
// it IS the imagery the label is made from, and the Earth Engine layers are
// auxiliary priors drawn on top of it. So it gets a slot of its own directly
// above the basemaps, and the order stops depending on what was clicked when.
//
// `imagery-slot` is an empty, invisible layer that exists only to be that
// address. A hidden layer still holds its place in the style array and is a
// valid `beforeId`, which is the whole trick: nothing has to be moved, and no
// later insertion can get underneath the archive by accident.
//
// Everything the interpreter must see stays above both, which is the bug the
// inspector app hit first: a Wayback flip that hides the marker makes the point
// unlocatable. The vectors are added after `labels` and stay on top of all of
// it.
const ANCHOR_IMAGERY = 'imagery-slot';
const ANCHOR_OVERLAY = 'labels';

// The three overlay geometries, held here rather than read back out of the map.
// Both maps (main and the swipe-compare one) are fed from these: MapLibre has no
// public getter for a GeoJSON source's data, and `_data` is private and has
// moved between minor versions.
const GEO = { here: emptyFC(), footprint: emptyFC(), scalebox: emptyFC(),
              cell: emptyFC() };
function setGeo(key, fc) {
  GEO[key] = fc;
  const a = map.getSource(key);
  if (a) a.setData(fc);
  const b = wbCmp.map && wbCmp.map.getSource(key);
  if (b) b.setData(fc);
}

let mapReady = false;
let pendingPoint = null;

function buildMap() {
  // No `glyphs` key at all. MapLibre validates the style, and a present-but-
  // undefined glyphs entry fails validation ("string expected, undefined
  // found") -- the style then never finishes loading and `load` never fires,
  // which shows up as a permanently blank map rather than as an error.
  // Nothing here draws text, so there is no font URL to give it.
  const style = { version: 8, sources: {}, layers: [] };
  for (const [k, b] of Object.entries(BASES)) {
    style.sources['base-' + k] = { type: 'raster', tiles: b.tiles, tileSize: 256,
                                   maxzoom: b.maxzoom, attribution: b.attribution };
    style.layers.push({ id: 'base-' + k, type: 'raster', source: 'base-' + k,
      layout: { visibility: k === 'esri' ? 'visible' : 'none' } });
  }
  // The Wayback slot. Declared here rather than reached for at insertion time
  // so that "the archive is under the overlays" is a property of the style and
  // not of the order somebody clicked things in. Never drawn.
  style.layers.push({ id: ANCHOR_IMAGERY, type: 'background',
                      layout: { visibility: 'none' },
                      paint: { 'background-opacity': 0 } });

  style.sources['labels'] = { type: 'raster', tiles: LABEL_TILES, tileSize: 256,
                              maxzoom: 19 };
  style.layers.push({ id: 'labels', type: 'raster', source: 'labels',
                      layout: { visibility: 'none' } });

  try {
    map = new maplibregl.Map({
      container: 'map', style,
      center: [10.75, 59.91], zoom: 3,
      attributionControl: { compact: true }
    });
  } catch (err) {
    // No WebGL, or maplibre-gl.js never arrived. The labelling form still works
    // from the external Earth / Wayback links in the panel, so say so and let
    // the interpreter carry on rather than showing a dead page.
    mapFailed(err);
    return;
  }
  map.addControl(new maplibregl.NavigationControl(), 'top-left');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
  // A `console.warn` is not a report. Earth Engine's tile failures in
  // particular were arriving here and going nowhere -- see `eeTileError`.
  map.on('error', e => {
    console.warn('map', e && e.error);
    try { eeTileError(e); } catch (err) { /* never break the map */ }
  });

  map.on('load', () => {
    map.addSource('footprint', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'footprint', type: 'line', source: 'footprint',
      paint: { 'line-color': '#ffd43b', 'line-width': 1.6, 'line-dasharray': [3, 2],
               'line-opacity': 0.95 } });

    map.addSource('scalebox', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'scalebox', type: 'line', source: 'scalebox',
      paint: { 'line-color': '#ffffff', 'line-width': 1.4, 'line-opacity': 0.9 } });

    // THE LABELLING CELL. The call is majority cover of this square, and until
    // 2026-08-31 nothing on the map drew it: the marker is a 2.6 px dot with a
    // 13 px halo in SCREEN pixels, so it is the same size at every zoom and
    // names no ground area at all. An interpreter cannot apply a majority-cover
    // rule to a footprint they cannot see, and the two who tried would each
    // guess a different one -- which arrives as a disagreement about the legend.
    // Drawn above the scale square and under the marker.
    map.addSource('cell', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'cell', type: 'line', source: 'cell',
      paint: { 'line-color': '#ffd43b', 'line-width': 2,
               'line-opacity': 0.95 } });

    map.addSource('others', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'others', type: 'circle', source: 'others',
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 4, 'circle-color': '#1a56db',
               'circle-stroke-width': 1, 'circle-stroke-color': '#fff',
               'circle-opacity': 0.85 } });

    // THE MARKER IS A LOCATOR AND NOTHING ELSE.
    // The dot that used to sit here was 2.6 screen pixels at every zoom, and
    // it was the only thing on the map that named the call -- so it said, in
    // the only language a map has, "judge this point". The call is the cell,
    // and the cell is now drawn; a dot at its centre only re-opens the
    // question of whether the middle counts for more than the edge. What is
    // left is a ring that says WHERE, fading out over exactly the zooms where
    // the cell becomes big enough to be its own marker (roughly 10 screen px
    // at z17), so nothing but the pixel is on screen while the call is made.
    map.addSource('here', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'here-halo', type: 'circle', source: 'here',
      paint: { 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)',
               'circle-stroke-width': 2,
               'circle-stroke-color': '#ff2d55',
               'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'],
                                         15, 0.9, 17, 0] } });

    initWayback();
    initLayerControls();
    // Registered here rather than in `initInspector`, which runs before the map
    // has a style. The guard is the checkbox: a click with the inspector off is
    // Wayback's click and nothing else.
    map.on('click', e => { if (INSP.on) inspQuery(e.lngLat); });
    mapReady = true;
    applyMapPad();
    if (pendingPoint) { const p = pendingPoint; pendingPoint = null; flyToPoint(p); }
  });
}

function mapFailed(err) {
  const el = $('map');
  el.innerHTML = '<div style="padding:26px;max-width:520px;color:var(--muted);'
    + 'font-size:13px;line-height:1.55">'
    + '<b style="color:var(--err)">The map could not start.</b><br>'
    + esc(err && err.message || err)
    + '<br><br>The map requires browser graphics support and network access. You '
    + 'can still use the <b>Google Earth</b> and <b>Wayback</b> links beside the '
    + 'sample coordinates; saved labels will continue to be stored and synced.</div>';
  document.querySelectorAll('#c-wayback, #c-layers, #c-ee').forEach(c =>
    c.style.display = 'none');
}

function emptyFC() { return { type: 'FeatureCollection', features: [] }; }


// A square of `km` on a side about (lon, lat). The cos(lat) term is what keeps
// this the *same ground area* everywhere — a fixed degree box shrinks toward
// the poles, and the sizing in PATCH_SAMPLING.md is denominated in km².
function squareAround(lon, lat, km) {
  const dLat = km / 2 / 110.574;
  const dLon = km / 2 / (111.320 * Math.cos(lat * Math.PI / 180));
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[
    [lon - dLon, lat - dLat], [lon + dLon, lat - dLat],
    [lon + dLon, lat + dLat], [lon - dLon, lat + dLat],
    [lon - dLon, lat - dLat]]] }, properties: {} };
}


// The labelling cell and the UTM transforms that name it now live in
// js/cell.js, which loads before this file. See that file's header.

/** The cell this point is asking about: the baked one where there is one, and
 *  the computed one where there is not. Both are the same pixel; the bake just
 *  means the app and the builders cannot drift apart in the field. */
function pointCell(p) {
  if (p && p.cell && Array.isArray(p.cell.ring) && p.cell.ring.length >= 4)
    return p.cell;
  return s2Cell(p.lon, p.lat, p && p.cell && p.cell.epsg);
}

function cellFeature(p) {
  return { type: 'Feature', properties: {},
           geometry: { type: 'Polygon', coordinates: [pointCell(p).ring] } };
}

let workZoom = null;   // the scale the interpreter settled on, reused per point
let fitting = false;   // true while "fit the cell" is animating

// The "other points in this batch" layer, built ONCE per batch. It used to be
// rebuilt from every point in the batch on every flyToPoint -- a full
// FeatureCollection and a setData per Enter, for a layer that is hidden by
// default and that nobody had asked to see. At the ~1,250 points round two is
// sized at, that is real work on the keystroke path to draw nothing.
let othersBuiltFor = null;
function ensureOthersLayer() {
  if (!mapReady || !S.batch) return;
  const tag = S.batch.batch_id + '/' + S.points.length;
  if (othersBuiltFor === tag) return;
  const src = map.getSource('others');
  if (!src) return;
  src.setData({ type: 'FeatureCollection',
    features: S.points.map(q => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [q.lon, q.lat] },
      properties: { id: q.id } })) });
  othersBuiltFor = tag;
}
// The panel floats ON the map rather than beside it, so the map canvas runs
// the full width of the window and its right-hand panel footprint is under
// frosted glass.
// Every camera operation has to be told that, or the point being labelled is
// centred in the CANVAS and lands behind the panel. MapLibre's `padding` is
// exactly this: with it set, `center` means the centre of the unobscured box.
//
// It is set on the compare map too, and with the SAME value: `wbCmpSync()`
// mirrors `map.getCenter()`, which is the padded centre, so the two only stay
// registered while both maps pad identically.
function mapPad() {
  const el = $('panel'), mp = $('map');
  const er = el ? el.getBoundingClientRect() : null;
  const mr = mp ? mp.getBoundingClientRect() : null;
  // Include the inset gutter as well as the panel itself. The visible centre
  // is the centre of the unobscured map, not the centre of the canvas minus a
  // guessed width.
  const w = er && mr ? Math.max(0, mr.right - er.left) : (er ? er.width : 0);
  // Never more than 60% of the canvas: past that the unobscured box is too
  // small to centre anything in, and MapLibre is being asked to fit a point
  // into a strip. A narrow window loses the effect, not the point.
  const cap = mp ? mp.getBoundingClientRect().width * 0.6 : w;
  return { top: 0, bottom: 0, left: 0, right: Math.round(Math.min(w, cap)) };
}
function applyMapPad() {
  const pad = mapPad();
  if (map && mapReady) map.setPadding(pad);
  if (wbCmp.map) wbCmp.map.setPadding(pad);
}

function flyToPoint(p) {
  if (!mapReady) { pendingPoint = p; return; }
  const z = workZoom || CFG.pointZoom;
  map.jumpTo({ center: [p.lon, p.lat], zoom: z });
  setGeo('here', { type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: {} }] });
  setGeo('footprint', { type: 'FeatureCollection',
    features: [squareAround(p.lon, p.lat, p.cell_km || 5)] });
  setGeo('scalebox', { type: 'FeatureCollection',
    features: [squareAround(p.lon, p.lat, 0.1)] });
  setGeo('cell', { type: 'FeatureCollection', features: [cellFeature(p)] });
  ensureOthersLayer();
  if (wbCmp.map) wbCmpSync();
  // The point, not the last click. Everything the saved row says about imagery
  // provenance is looked up here.
  wb.pt = { lng: p.lon, lat: p.lat };
  wb.clickPt = null;
  if ($('wb-click')) $('wb-click').style.display = 'none';
  // A reading of somewhere else, left on screen under a new point, is the one
  // way this feature could put a wrong number in front of an interpreter.
  inspClear();
  if (wb.onPointChange) wb.onPointChange();
}

// ── Google Earth deep link ──────────────────────────────────────────────────
// Earth carries far denser historical imagery than the Wayback archive at most
// points, so it is where a hard call actually gets resolved -- which makes "how
// many clicks until they are looking at 2018" worth engineering. Three costs,
// two of them removable from here:
//
//  1. THE HISTORICAL IMAGERY PANEL, which the interpreter otherwise opens by
//     hand at every point. Earth encodes UI state in the opaque `/data=`
//     protobuf, and the toggle is ONE point-independent field -- 1.5 =
//     {1:1, 2:{}, 3:1}, eight bytes. Everything point-specific is in 1.3.2: the
//     two coordinate doubles and the literal "lat,lon" search string. The rest
//     is carried verbatim from a known-good URL, including the 1.4 box, which is
//     camera-derived rather than place-derived (it is identical in two URLs
//     captured at one point with the panel off and on) and so stays consistent
//     with the fixed camera below.
//  2. THE CAMERA. `search/lat,lon/` alone lands at Earth's default altitude for
//     a search hit; the `@...` segment pins the eye distance so every point
//     opens at the same scale as the last.
//  3. FLIGHT ANIMATION SPEED, which is a client-side preference this cannot
//     reach -- Settings > Flight animation speed, and on the default Earth
//     spends several seconds flying per point. The brief says to set it once.
//
// SAFE UNDER CHANGE. `search/` and `@camera` sit OUTSIDE the blob, so if Google
// alters the encoding the link still lands on the right point at the right
// scale and merely loses the panel. That is the whole reason not to put the
// position in `data=` alone. Verified against a hand-captured URL: the bytes
// match exactly but for one ULP in the longitude double, which is Google's own
// parse of the decimal string and is about a nanometre of ground.

//: Eye distance in metres, and the field of view Earth pairs with it. Roughly
//: the chip filmstrip's 640 m window, so the two show the same neighbourhood.
const GE_RANGE_D = 748.30423413;
const GE_FOV_Y = 35;
//: Field 1.4. Camera-derived, carried verbatim -- see above.
const GE_BOX = [20.473522761844194, -20.473522761844194,
                50.95188050468606, -51.15988050468607];

/** Just enough protobuf to build the blob above: varints, doubles and
 *  length-delimited submessages, as plain byte arrays. */
const PB = {
  varint(n) {
    const out = [];
    while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
    out.push(n);
    return out;
  },
  key(field, wire) { return PB.varint((field << 3) | wire); },
  vi(field, n) { return PB.key(field, 0).concat(PB.varint(n)); },
  dbl(field, v) {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setFloat64(0, v, true);                 // little-endian
    return PB.key(field, 1).concat([...new Uint8Array(buf.buffer)]);
  },
  ld(field, bytes) {
    return PB.key(field, 2).concat(PB.varint(bytes.length), bytes);
  },
  str(field, s) {
    return PB.ld(field, [...new TextEncoder().encode(s)]);
  },
  b64url(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
};

/** The `data=` blob for one point, with the historical imagery panel open. */
function googleEarthData(lat, lon) {
  // Encode the doubles from the SAME six-decimal values the search string
  // carries, so the two halves of 1.3.2 cannot disagree about where this is.
  const q = lat.toFixed(6) + ',' + lon.toFixed(6);
  const [qlat, qlon] = q.split(',').map(Number);

  const m132 = PB.dbl(3, qlat).concat(PB.dbl(4, qlon), PB.str(5, q));
  const m13 = PB.ld(2, m132).concat(PB.vi(3, 2), PB.vi(4, 1));
  const m14 = PB.ld(1, GE_BOX.reduce(
    (acc, v, i) => acc.concat(PB.dbl(i + 1, v)), []));
  const m15 = PB.vi(1, 1).concat(PB.ld(2, []), PB.vi(3, 1));   // history ON
  const m1 = PB.ld(3, m13).concat(PB.ld(4, m14), PB.ld(5, m15),
                                  PB.ld(8, PB.vi(1, 1)));
  // Field 9.1 is 2^64-1, past what the varint helper's arithmetic can carry,
  // and it is a constant -- so it is written out rather than computed.
  const u64max = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01];
  const tail9 = PB.key(1, 0).concat(u64max, PB.vi(2, 0));
  return PB.b64url(PB.ld(1, m1).concat(
    PB.ld(7, PB.str(1, '0')), PB.ld(8, PB.vi(1, 0)), PB.ld(9, tail9)));
}

function googleEarthUrl(lat, lon) {
  const at = lat.toFixed(6) + ',' + lon.toFixed(6);
  let data = '';
  // A failure here must cost the panel, never the link.
  try { data = '/data=' + googleEarthData(lat, lon); }
  catch (e) { console.warn('google earth data blob', e); }
  return 'https://earth.google.com/web/search/' + at + '/@' + at + ',0a,'
       + GE_RANGE_D + 'd,' + GE_FOV_Y + 'y,0h,0t,0r' + data;
}
// ── Justin Braaten's EO Time Series Explorer ────────────────────────────────
// https://github.com/jdbcode/ee-rgb-timeseries — an Earth Engine App that draws
// the per-scene RGB chip series and an index plot at a point. It answers the
// question this app's filmstrip and chart approximate: nine annual composites
// versus every scene, with a movable chip and a live index.
//
// Linked rather than rebuilt. It is somebody else's Earth Engine quota, it needs
// no sign-in from us, and §AL9 is explicit that the heavy per-scene diagnostics
// belong outside the labelling loop.
//
// THE LINK CARRIES THE INTERPRETER'S CURRENT SETTINGS, so arriving there is a
// continuation rather than a fresh start. Parameter names and the legal values
// below are read off the source, not guessed:
//   sensor  'Sentinel-2 SR' | 'Sentinel-2 TOA' | 'Landsat-8/9 SR' | '... TOA'
//   index   NBR | NDVI | Blue | Green | Red | NIR | SWIR1 | SWIR2
//   rgb     SWIR1/NIR/GREEN | RED/GREEN/BLUE | NIR/RED/GREEN | NIR/SWIR1/RED
// All four of our chip schemes are in that rgb list exactly. `index` has no
// NDMI — there is no moisture index on that side — so NDMI falls back to NDVI,
// the campaign default and the one with a cut the legend teaches.
const EXPLORER_URL = 'https://jstnbraaten.users.earthengine.app/view/eo-timeseries-explorer';
const EXPLORER_INDEX = { ndvi: 'NDVI', nbr: 'NBR', ndmi: 'NDVI' };

function explorerUrl(lat, lon) {
  const rgb = CHIP_RGB[chipVis.combo] ? chipVis.combo : 'SWIR1/NIR/GREEN';
  const params = {
    run: 'true',
    sensor: 'Sentinel-2 SR',
    lon: lon, lat: lat,
    index: EXPLORER_INDEX[evSeries] || 'NDVI',
    rgb: rgb,
    duration: 12,            // months of chips either side
    cloud: 30,
    chipwidth: 2             // km
  };
  // The app parses its own hash, so this is `#k=v;k=v;` and NOT a query string.
  return EXPLORER_URL + '#' + Object.entries(params)
    .map(([k, v]) => k + '=' + encodeURIComponent(v)).join(';') + ';';
}

function waybackSiteUrl(lat, lon) {
  return 'https://livingatlas.arcgis.com/wayback/#active=&mapCenter='
       + lon.toFixed(6) + '%2C' + lat.toFixed(6) + '%2C17';
}

// ════════════════════════════════════════════════════════════════════════════
// ONE IMAGERY SOURCE AT A TIME
//
// Three controls, in three separate cards, each of which puts imagery on the
// map: the **basemap** picker, the **Esri Wayback** switch, and the **Earth
// Engine** layer buttons. They were independent, and they are stacked in a
// fixed z-order (basemaps, then Wayback at `ANCHOR_IMAGERY`, then the Earth
// Engine raster at `ANCHOR_OVERLAY`), so turning one on could silently bury
// another:
//
//   * pick `Sentinel-2 cloudless 2018` while the archive is on and **nothing
//     visible happens** — Wayback is opaque and sits above every basemap, so
//     the picker that is meant to put the model's own sensor on screen appears
//     to be broken;
//   * turn the archive on under a 70%-opaque global class raster and the
//     sub-metre survey you turned on to look at is a wash of Dynamic World
//     colours.
//
// Neither says anything. That is the same silence as §AL9's chip fallbacks and
// §AL10's stale sprites, one panel over: the control reports success, the map
// shows something else, and the interpreter concludes the app is broken rather
// than that a layer is on top.
//
// So the three are now **mutually exclusive**, and every switch says what it
// turned off. One thing cannot be literally satisfied and is stated rather than
// hidden: there is no "no basemap" state, so an Earth Engine layer is drawn
// over the basemap — it is a semi-transparent, often masked prior (`dwbuilt`
// and `obtemporal` are transparent wherever nothing changed) and on a blank
// background it would be unreadable. What picking one DOES do is turn the
// archive off, so the ground under it is the 10 m basemap it can be compared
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
  } finally { mapSourceBusy = false; }
}

function initLayerControls() {
  initLegendBox();
  // Built from EOX_YEARS rather than written out in the markup, so the year list
  // has one definition and the <select> cannot offer a year `BASES` has no
  // source for. The endpoints the campaign is about are marked, because nine
  // near-identical rows is a list you have to read rather than scan.
  const eox = $('base-eox');
  if (eox) eox.innerHTML = EOX_YEARS.map(y =>
    '<option value="s2c' + y + '">' + y
    + (SCHEME.dates.some(d => d.year === y) ? ' — a label date'
       : y === EOX_PARTIAL_YEAR ? ' — partial coverage' : '')
    + '</option>').join('');

  if (USER_BASEMAPS.length) $('base-user').innerHTML = USER_BASEMAPS.map(l =>
    '<option value="' + l.key + '">' + esc(l.name) + '</option>').join('');
  $('base-user').hidden = !USER_BASEMAPS.length;

  $('base-select').addEventListener('change', e => {
    const v = e.target.value;
    const base = v === 'esri-labels' ? 'esri' : v;
    for (const k of Object.keys(BASES))
      map.setLayoutProperty('base-' + k, 'visibility', k === base ? 'visible' : 'none');
    map.setLayoutProperty('labels', 'visibility',
      v === 'esri-labels' ? 'visible' : 'none');
    // Picking a basemap is asking to SEE it, and both of the layers above it
    // are opaque enough to make this control look broken otherwise. Wayback
    // especially: it covers every basemap completely, so choosing the 2018
    // Sentinel-2 mosaic under it changes nothing on screen at all.
    useMapSource('base');
  });
  const bind = (id, layer) => $(id).addEventListener('change', e =>
    map.setLayoutProperty(layer, 'visibility', e.target.checked ? 'visible' : 'none'));
  bind('ov-cell', 'cell');
  bind('ov-footprint', 'footprint');
  bind('ov-scalebox', 'scalebox');
  bind('ov-others', 'others');
  $('skip-others').addEventListener('change', () => { buildStrip(); });
  map.on('zoomend', () => { if (!fitting) workZoom = map.getZoom(); });
  $('btn-fit-cell').addEventListener('click', () => {
    const p = S.points[S.i];
    if (!p || !mapReady) return;
    const km = p.cell_km || 5;
    const dLat = km / 2 / 110.574;
    const dLon = km / 2 / (111.320 * Math.cos(p.lat * Math.PI / 180));
    // `fitting` keeps this out of workZoom: pulling back to see the cell is a
    // look, not a decision to label at 5 km.
    fitting = true;
    const pad = mapPad();
    map.fitBounds([[p.lon - dLon, p.lat - dLat], [p.lon + dLon, p.lat + dLat]],
                  { padding: { top: 40, bottom: 40, left: 40,
                               right: pad.right + 40 }, duration: 400 });
    setTimeout(() => { fitting = false; }, 700);
  });
}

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

// ════════════════════════════════════════════════════════════════════════════
// Sync to the Google Sheet (Apps Script Web App)
//
// The request is deliberately a "simple" CORS request — text/plain body, no
// custom headers — because Apps Script Web Apps do not answer the OPTIONS
// preflight that any other content type triggers. The body is still JSON; the
// Apps Script parses e.postData.contents.
//
// Every label is written to localStorage BEFORE it is sent, and rows only leave
// the dirty set once the sheet has acknowledged them by id. A labeller who
// works through a tunnel loses nothing.
// ════════════════════════════════════════════════════════════════════════════
// ── the sync pill says only what has been observed ──────────────────────────
// It used to read "synced" from boot, purely because CFG.sheetUrl was non-empty
// — before any round trip had happened at all. A pill that claims a state it has
// not seen is worse than no pill: the one thing an interpreter needs from it is
// to know when work is only on this machine.
//
//   connecting        boot, before ?action=ping answers
//   local only        no sheetUrl configured; export by hand
//   saved locally     rows made, none sent yet
//   sending N         a POST is in flight
//   accepted          the sheet named every row back
//   N unsent          some rows are still owed
//   offline — N held  a send failed; they are held, not lost
//   rejected: …       the sheet answered and refused
const SYNC = {
  state: 'connecting',    // one of the above
  detail: '',             // last error, shown on click
  collabError: '',        // why "who holds what" is unavailable, if it is
  reachable: null,        // null = not asked yet, true/false = answered
  auditOk: false          // the script says it stores the audit columns
};

let syncTimer = null;
let syncBackoff = 2000;

function setSyncPill(text, cls, busy) {
  const el = $('pill-sync');
  // A spinner only while something is actually in flight. On every other state
  // the pill is a RESULT, and a spinner on a result is the failure mode this
  // was added to fix, pointed the other way.
  if (busy) el.innerHTML = SPIN + ' ' + esc(text);
  else el.textContent = text;
  el.className = 'pill' + (cls ? ' ' + cls : '');
}

/** Render SYNC. Every caller sets the state and then calls this, so the pill
 *  cannot be written from two places with two different ideas of the truth. */
function updateSyncPill() {
  const held = Outbox.size();
  // "Up to date" over a batch whose saved calls never came back is the lie that
  // made a labeller think last week's work was gone. Click it for the reason.
  if (S.batch && LabelPull.batch === S.batch
      && LabelPull.state === 'failed' && !held
      && (SYNC.state === 'accepted' || SYNC.state === 'saved'))
    return setSyncPill('Saved labels not loaded', 'err');
  switch (SYNC.state) {
    case 'connecting':
      return setSyncPill('Connecting', '', true);
    case 'local':
      return setSyncPill(held ? held + ' saved locally' : 'Local only', 'warn');
    case 'sending':
      return setSyncPill('Sending ' + held, '', true);
    case 'accepted':
      return setSyncPill(held ? held + ' not yet synced' : 'Up to date', held ? 'warn' : 'ok');
    case 'offline':
      return setSyncPill('Offline — ' + held + ' saved locally', 'err');
    case 'rejected':
      return setSyncPill('Sync blocked', 'err');
    case 'saved':
    default:
      return setSyncPill(held ? held + ' saved locally' : 'Up to date',
                         held ? 'warn' : 'ok');
  }
}

function syncState(state, detail) {
  SYNC.state = state;
  if (detail !== undefined) SYNC.detail = detail;
  updateSyncPill();
}

//: A Code.gs from before configurable dates writes a fixed column list, answers
//: `ok: true`, and throws `class_2020` away -- and this app then deletes its own
//: copy because the sheet said it had it. So it is asked first.
const OLD_BACKEND = 'The Google Sheet script is an older version that would drop '
  + 'the answers for ' + DATE_WORDS + '. Paste the current apps_script/Code.gs into '
  + 'the Sheet and deploy a new version. Your labels are kept in this browser until then.';

/** Ask the deployment whether it is there, before claiming to be connected. */
async function syncPing() {
  if (!CFG.sheetUrl) { SYNC.reachable = false; syncState('local'); return false; }
  syncState('connecting');
  try {
    const body = await sheetGet({ action: 'ping' });
    SYNC.reachable = !!(body && body.ok);
    // An older script does not say, which is itself the answer.
    SYNC.auditOk = !!(body && body.audit_columns === true);
    if (!SYNC.reachable) {
      syncState('rejected', body && body.error ? String(body.error) : 'not ok');
      return false;
    }
    SYNC.columnsOk = SCHEME.legacyColumns() || body.dynamic_columns === true;
    if (!SYNC.columnsOk) {
      syncState('rejected', OLD_BACKEND);
      return false;
    }
    syncState(Outbox.size() ? 'saved' : 'accepted');
    return true;
  } catch (err) {
    SYNC.reachable = false;
    syncState('offline', String(err && err.message || err));
    return false;
  }
}

function queueSync() {
  if (!CFG.sheetUrl) { syncState('local'); return; }
  syncState('saved');
  clearTimeout(syncTimer);
  // 10 s, not 1.2 s. A row is durable in localStorage the instant it is made, so
  // a short debounce buys nothing and turns a 100-point batch into ~100
  // lock-taking POSTs against a backend where every write takes one global
  // script lock. Batch end and the sync button both flush immediately.
  syncTimer = setTimeout(syncNow, SYNC_DEBOUNCE_MS);
  // ...unless enough has piled up that holding it is the bigger risk.
  // The local server has no lock to spare, and somebody may stop it, or open the
  // CSV, straight after the last label.
  if (CFG.localServer || Outbox.size() >= SYNC_FLUSH_ROWS) { clearTimeout(syncTimer); syncNow(); }
}

const SYNC_DEBOUNCE_MS = 10000;
const SYNC_FLUSH_ROWS = 10;

/** Push one (campaign, batch, expert) group. Returns true if the sheet took it. */
async function sendGroup(group) {
  const res = await fetch(CFG.sheetUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'submit', token: CFG.submitToken,
      campaign: group.campaign, batch_id: group.batch_id,
      // Whose rows these are, for the activity log. The rows carry it too, and
      // the sheet keys on the row's copy -- this is the group's label.
      expert_id: group.expert_id, labeller: group.labeller,
      rows: group.rows
    })
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const body = await res.json();
  if (!body.ok) {
    const err = new Error(body.error || 'sheet refused the write');
    err.refused = true;                 // answered and said no: not an outage
    throw err;
  }

  // Drop only what the sheet named. A 200 with no id list would let a partial
  // write look complete, so an empty `accepted` is treated as "all of them"
  // only because the contract in Code.gs guarantees the field is present.
  const took = new Set(body.accepted || group.rows.map(r => r.point_id));
  const done = [];
  const held = Outbox.refresh();
  group.rows.forEach((rec, n) => {
    if (!took.has(rec.point_id)) return;
    // ONLY IF IT IS STILL THE ROW WE SENT. `group.rows` was snapshotted before
    // the await; an expert who corrects a point while its earlier version is in
    // flight has already replaced the object at this key. Dropping by key alone
    // deleted that correction and marked it synced -- silently, because the
    // re-queue on adoptBatch only picks up rows with `_synced` false. `add()`
    // replaces the object rather than mutating it, so identity IS the revision
    // check and needs no id on the wire.
    const key = group.keys[n];
    if (held[key] !== rec) return;             // superseded: leave it queued
    done.push(key);
    // Mark the in-memory copy too, but only if it is the batch on screen AND
    // this expert's workspace -- another expert's row is not in S.labels.
    //
    // Matched on `labelled_at`, NOT on object identity. After a reload the
    // outbox and S.labels are parsed from two different localStorage keys, so
    // they hold equal-but-distinct objects and an identity test would never
    // mark anything -- every row would then be re-queued by `adoptBatch` and
    // re-sent once per batch open, forever. `saveCurrent` stamps a fresh
    // timestamp on every save, so equal timestamps mean the same revision and a
    // correction (which is what this guard is for) carries a later one.
    const mine = S.batch && rec.batch_id === S.batch.batch_id
      && rec.expert_id === Expert.id() && S.labels[rec.point_id];
    if (mine && mine.labelled_at === rec.labelled_at) mine._synced = true;
  });
  Outbox.drop(done);
  if (S.batch && group.batch_id === S.batch.batch_id) markLabelsDirty();
  return true;
}

async function syncNow() {
  if (!CFG.sheetUrl) { syncState('local'); return; }
  if (S.syncing) return;
  Outbox.refresh();                  // rows another tab queued, then closed
  const groups = Outbox.groups();
  if (!groups.length) { syncState('accepted'); return; }
  if (!SCHEME.legacyColumns() && !SYNC.columnsOk && !(await syncPing())) {
    if (SYNC.state === 'offline') {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(syncNow, syncBackoff);
      syncBackoff = Math.min(syncBackoff * 2, 60000);
    }
    return;
  }
  if (S.syncing) return;             // another call got here during the ping
  // Re-asked on every sync while audit rows are held, not only before the first
  // ping: a Code.gs redeployed mid-session must release them on Retry, without
  // a reload. Costs one GET per sync, and only while the script is stale.
  if (groups.some(isAuditGroup) && !sheetTakesAudit()) await syncPing();

  S.syncing = true;
  syncState('sending');
  const before = Outbox.size();      // to tell progress from a stuck queue
  let failed = false, refused = null, held = false;
  try {
    // Sequential, not Promise.all: the Apps Script takes a script lock per
    // write, so parallel POSTs queue on the server anyway and only make the
    // failure modes harder to read.
    for (const group of groups) {
      if (isAuditGroup(group) && !sheetTakesAudit()) { held = true; continue; }
      try { await sendGroup(group); }
      catch (err) {
        failed = true;
        if (err && err.refused) refused = String(err.message);
        SYNC.detail = String(err && err.message || err);
        break;
      }
    }
  } finally {
    S.syncing = false;
  }

  if (held && !failed && !refused) { syncState('rejected', AUDIT_STALE); return; }
  if (refused) {
    // The sheet answered and said no. Retrying on a timer will not fix a bad
    // token or an undeployed script, so say what it said and stop.
    syncState('rejected', refused);
    return;
  }
  if (failed) {
    syncState('offline');
    // Held, not lost: retry with backoff, and localStorage still has them.
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, syncBackoff);
    syncBackoff = Math.min(syncBackoff * 2, 60000);
  } else {
    syncBackoff = 2000;
    // Anything still queued after a clean pass is a row that arrived, or was
    // corrected, while the POST was in flight -- `sendGroup` deliberately
    // leaves those. Drain them rather than waiting for whatever the next save
    // happens to be: without this a correction made during a sync sits unsent
    // until the expert touches another point, and on the last point of a batch
    // that is "until they close the tab".
    //
    // Soon, not on the 10 s debounce, because these rows are already known to
    // be pending and the batching argument does not apply to them. But only if
    // this pass ACCEPTED something -- otherwise a row the sheet will never name
    // would turn this into a hot loop against a backend that takes a global
    // script lock per write.
    if (Outbox.size()) {
      syncState('saved');
      if (Outbox.size() < before) {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(syncNow, 1000);
      } else queueSync();
      return;
    }
    syncState('accepted');
  }
}

/** Clicking the pill is the only place the last error and the exec URL appear.
 *  "It is not syncing" is otherwise unactionable. */
function explainSync() {
  const held = Outbox.size();
  const url = CFG.sheetUrl
    ? '<code style="word-break:break-all">' + esc(CFG.sheetUrl) + '</code>'
    : '<i>Not configured — use Export to download labels.</i>';
  setLoading('Sync status', '<div class="sub left">'
    + (CFG.labelsFile ? '<p><b>Your labels are in:</b> <code style="word-break:break-all">'
        + esc(CFG.labelsFile) + '</code></p>' : '')
    + '<p><b>Status:</b> ' + esc(SYNC.state)
    + (SYNC.reachable === null ? ' (the deployment has not been asked yet)'
       : SYNC.reachable ? ' (the deployment answered)'
       : ' (the deployment did not answer)') + '</p>'
    + '<p style="margin-top:6px"><b>Saved only on this device:</b> ' + held
    + ' label' + (held === 1 ? '' : 's') + '. Labels are stored in this browser '
    + 'before syncing, so a temporary connection problem does not lose your work.</p>'
    + (SYNC.detail ? '<p style="margin-top:6px"><b>Last error:</b> '
        + esc(SYNC.detail) + '</p>' : '')
    + '<details class="setup" style="margin-top:8px"><summary>Technical details</summary>'
    + '<p style="margin-top:6px"><b>Data service:</b> ' + url + '</p></details>'
    + (LabelPull.batch === S.batch && LabelPull.state === 'failed'
        ? '<p style="margin-top:6px"><b>Your saved labels could not be fetched:</b> '
          + esc(LabelPull.err) + '. They are safe in the project database; '
          + 'reload the page to fetch them again.</p>' : '')
    + (SYNC.collabError ? '<p style="margin-top:6px"><b>Overlap status unavailable:</b> '
        + esc(SYNC.collabError) + '. Your labels are unaffected; the app may not '
        + 'show which other ecologist is assigned to a sample.</p>' : '')
    + '</div>'
    + '<button class="go" data-act="resync">Retry sync</button>');
}

// ── what the sheet already holds ────────────────────────────────────────────
// Two questions, deliberately answered by two endpoints (see Code.gs):
//
//   `mine`     -> my own rows, in full, so opening the batch on another machine
//                 restores my work instead of showing 0 / 100.
//   `labelled` -> WHICH EXPERT holds each point, and nothing about WHAT they
//                 said. A second reader must not see the first reading, or the
//                 agreement number this campaign depends on measures nothing.
//
// Neither is allowed to block or to break the app: a sheet that is unreachable
// leaves the interpreter exactly where they were.
async function sheetGet(params) {
  const url = new URL(CFG.sheetUrl, location.href);
  if (CFG.submitToken) url.searchParams.set('token', CFG.submitToken);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

//: The restore used to be single-shot, and it is the request that brings an
//: expert's saved calls back into a browser that does not hold them (a new
//: machine, cleared data, a different browser). /exec answers an HTML 404
//: about one request in four (see EE_TOKEN_TRIES), and a failed `mine` was
//: dropped silently -- so a labeller whose 25 rows were safe in the sheet saw an
//: empty batch and an export that said "nothing labelled" (2026-09-28).
const SHEET_PULL_TRIES = 4;

async function sheetGetRetry(params) {
  let err;
  for (let t = 0; t < SHEET_PULL_TRIES; t++) {
    if (t) await new Promise(r => setTimeout(r, 1500 * t));
    try { return await sheetGet(params); } catch (e) { err = e; }
  }
  throw err;
}

/** A sheet row back into the shape the form uses. */
function fromSheetRow(row) {
  const rec = Object.assign({}, row);
  // Code.gs stores flags pipe-joined; the form wants the array back.
  rec.flags = typeof rec.flags === 'string'
    ? rec.flags.split('|').filter(Boolean) : (rec.flags || []);
  rec.confidence = rec.confidence === '' || rec.confidence == null
    ? null : Number(rec.confidence);
  rec._synced = true;          // it is in the sheet by definition
  return rec;
}

async function pullSheetState(batch) {
  if (!CFG.sheetUrl) return;
  const who = Expert.id();
  const gen = ++pullGen;
  // Several campaigns can share one Sheet, and their batches the same ids.
  const filed = { campaign: batch.campaign };

  // Both GETs at once. They are independent, and Apps Script cold start is
  // 2-5 s — running them in series doubled a stall the interpreter sits through
  // every time a batch opens.
  if (who && (LabelPull.batch !== batch || LabelPull.state !== 'ok'))
    Object.assign(LabelPull, { batch, state: 'pending', err: '' });
  const mine = who
    ? sheetGetRetry({ action: 'mine', batch: batch.batch_id, expert: who, ...filed })
        .catch(err => ({ _err: err }))
    : Promise.resolve(null);
  const held = sheetGetRetry({ action: 'labelled', batch: batch.batch_id, ...filed })
    .catch(err => ({ _err: err }));
  const [mineBody, heldBody] = await Promise.all([mine, held]);
  if (gen !== pullGen || S.batch !== batch) return;

  if (mineBody && mineBody._err && LabelPull.state !== 'ok') {
    Object.assign(LabelPull, { state: 'failed',
      err: String(mineBody._err.message || mineBody._err) });
    updateSyncPill();
  } else if (mineBody) {
    Object.assign(LabelPull, { state: 'ok', err: '' });
    updateSyncPill();
  }

  if (mineBody && !mineBody._err) {
    let restored = 0;
    for (const row of (mineBody.rows || [])) {
      if (row.campaign && String(row.campaign) !== batch.campaign) continue;
      const rec = fromSheetRow(row);
      const local = S.labels[rec.point_id];
      // The local copy wins only if it is actually newer. Otherwise the sheet
      // is the record -- that is the whole point of asking it.
      if (local && String(local.labelled_at || '') >= String(rec.labelled_at || ''))
        continue;
      S.labels[rec.point_id] = rec;
      restored++;
    }
    if (restored) {
      markLabelsDirty();
      buildStrip();
      updateProgress();
      renderIdentity();
      advanceIfSettled();
    }
  }

  if (heldBody && !heldBody._err) {
    SYNC.collabError = '';
    const held = {};
    for (const entry of (heldBody.labelled || [])) {
      // Tolerate an older Code.gs that returned bare ids or a display name.
      const id = typeof entry === 'string' ? entry : entry.point_id;
      const by = typeof entry === 'string' ? ''
        : (entry.expert_id || entry.labeller || '');
      if (by && by === who) continue;                 // mine, handled above
      (held[id] = held[id] || []).push(by || 'someone');
    }
    S.others = held;
    buildStrip();
    renderOthers(S.points[S.i]);
    renderSecondBanner(S.points[S.i]);
    advanceIfSettled();
    const n = Object.keys(held).length;
    // Into the batch note, REPLACING it, rather than into a line of its own:
    // the control stack sits on top of the imagery and every line it grows is a
    // line of imagery the interpreter does not get to look at.
    if (n && !S.points.some(p => queueOf(p) !== 'all'))
      $('batch-note').innerHTML = '<b>' + n + '</b> samples in this batch have '
        + 'already been completed by another ecologist.';
  } else if (heldBody && heldBody._err) {
    // Non-blocking, but no longer silent. This used to be swallowed entirely,
    // so "why does it not know Ann has these?" had no answer anywhere.
    SYNC.collabError = String(heldBody._err.message || heldBody._err);
    updateSyncPill();
  }
}
let pullGen = 0;

/** Re-ask who holds what when the window regains focus.
 *
 *  It used to run on batch open and identity change only, so two experts in the
 *  same batch drifted apart for a whole session. Throttled, and it never gates
 *  labelling: the queues come from the batch file. */
let lastFocusPull = 0;
function pullOnFocus() {
  if (!S.batch || !CFG.sheetUrl) return;
  if (Date.now() - lastFocusPull < 30000) return;
  lastFocusPull = Date.now();
  pullSheetState(S.batch);
}
window.addEventListener('focus', pullOnFocus);

/** The pull can land while the interpreter is sitting on a point it just
 *  revealed to be done. Move them on -- but only if they have not started
 *  answering, because pulling the ground out from under a half-made call is
 *  worse than showing one redundant point. */
function advanceIfSettled() {
  if (SCHEME.any(cur) || cur.flags.size || cur.conf) return;
  if (!S.points[S.i] || outstanding(S.points[S.i])) return;
  // Move on, but never announce: this fires from a background pull, and an
  // end-of-batch overlay arriving unbidden over somebody who is working is
  // worse than the one redundant point it would have saved them.
  if (S.points.some(q => outstanding(q))) next();
}

function renderOthers(point) {
  const el = $('pt-others');
  const by = point && S.others[point.id];
  // The overlap queue has its own banner and says it better; do not say it twice.
  if (!by || !by.length || queueOf(point) === 'second') {
    el.style.display = 'none'; return;
  }
  el.style.display = '';
  el.innerHTML = '👥 Already interpreted by <b>'
    + by.map(id => esc(Expert.nameOf(id))).join(', ') + '</b>. '
    + 'Their answer is deliberately hidden. If this is your overlap sample, '
    + 'interpret it independently.';
}

// ── export ──────────────────────────────────────────────────────────────────
//: Mirrors COLS in apps_script/Code.gs, minus `received_at` (which only the
//: sheet knows). A hand export has to be readable by label_rounds.py exactly as
//: the sheet export is, so `expert_id` is in it.
//: The audit's columns go in only when there is something in them.
const AUDIT_COLS = ['assigned', 'blind_transition', 'mismatch_reason'];
const EXPORT_COLS = SCHEME.columns();
function exportCols(records) {
  return EXPORT_COLS.concat(records.some(r => r.stage) ? ['stage'] : [],
    records.some(r => r.blind_transition) ? AUDIT_COLS : []);
}

function toCSV(records, cols) {
  cols = cols || exportCols(records);
  const q = v => {
    const s = Array.isArray(v) ? v.join('|') : (v == null ? '' : String(v));
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return cols.join(',') + '\n'
    + records.map(r => cols.map(c => q(r[c])).join(',')).join('\n') + '\n';
}

// ── import: an export dropped back in ───────────────────────────────────────
// An export is a LABELS file -- `exportBatch` writes the labelled rows and only
// those. Until 2026-08-31 the drop handler fed every file to `parseBatch` and
// then `adoptBatch`, so dropping your own export back in replaced the batch's
// 100 points with the 52 you had finished: the count read "52 / 52", the strip
// lost every outstanding point, and there was no way back to the work except
// re-opening the batch from the manifest. Exactly backwards for a file whose
// entire purpose is "carry on where I stopped" -- and it is the file an
// interpreter reaches for precisely when sync has failed them, so the state it
// destroyed was the state with no copy on the server.
//
// A labels file is identifiable without guessing: it carries answer columns
// that no batch file has.
const isAnswerColumn = c => c === 'transition' || c.startsWith('class_');

function looksLikeLabels(rows) {
  if (!rows.length) return false;
  const keys = new Set(Object.keys(rows[0]));
  return keys.has('point_id') && keys.has('labelled_at')
      && [...keys].some(isAnswerColumn);
}

/** One exported CSV row back into the record shape `saveCurrent` writes.
 *  Every field arrives as a string (see parseCSV), and the few that the form
 *  and the sheet need as numbers have to be cast back or the restored point
 *  renders with no confidence button lit and no rank. */
function recordFromExport(r) {
  const num = v => (v === '' || v == null ? '' : Number(v));
  return Object.assign({}, r, {
    flags: String(r.flags || '').split('|').map(s => s.trim()).filter(Boolean),
    confidence: num(r.confidence),
    is_change: num(r.is_change),
    rank: num(r.rank),
    score: num(r.score),
    lon: Number(r.lon),
    lat: Number(r.lat),
    seconds_on_point: num(r.seconds_on_point),
    // Re-queue it. The sheet upserts on (campaign, batch, point, expert), so a
    // row that did sync is re-sent harmlessly -- and a row that never did is
    // the reason the file exists.
    _synced: false
  });
}

/** Restore exported labels into the stores they came from.
 *
 *  Grouped by batch, so an export covering a batch that is not on screen is
 *  still restored -- it lands in that batch's localStorage and is there when it
 *  is opened. Rows are filed under the expert who MADE them: `LS.key` is
 *  per-expert, and filing e2's readings under e1 would both hide them from e2
 *  and corrupt the agreement measurement. Foreign rows still go to the outbox,
 *  which groups by expert, so recovering a colleague's export and syncing it
 *  for them works and stays correctly attributed. */
function importLabels(rows) {
  const me = Expert.id();
  const byBatch = {};
  const campaign = S.batch ? S.batch.campaign : CFG.campaign;
  let queued = 0, mine = 0, foreign = 0, elsewhere = 0;
  for (const raw of rows) {
    const rec = recordFromExport(raw);
    if (!rec.point_id || !rec.batch_id) continue;
    // Another campaign's row would land on the sample with the same ids here.
    if (rec.campaign && rec.campaign !== campaign) { elsewhere++; continue; }
    Outbox.add(rec); queued++;
    const who = String(rec.expert_id || '');
    if (who && me && who !== me) { foreign++; continue; }
    (byBatch[rec.batch_id] = byBatch[rec.batch_id] || {})[rec.point_id] = rec;
    mine++;
  }
  for (const [batchId, recs] of Object.entries(byBatch))
    LS.save(batchId, Object.assign(LS.load(batchId), recs));

  // If one of them is the batch on screen, show it now rather than on reload.
  let restored = 0, unknown = 0;
  if (S.batch && byBatch[S.batch.batch_id]) {
    S.labels = LS.load(S.batch.batch_id);
    const have = new Set(S.points.map(p => p.id));
    for (const id of Object.keys(byBatch[S.batch.batch_id]))
      have.has(id) ? restored++ : unknown++;
    // A restored point is answered, so its half-made draft is stale -- and a
    // draft outranks a label in `outstanding()`, so leaving it would hide the
    // point from the queue it was just restored into. Persisted, not only
    // dropped from memory: `flushLabels` is a no-op here (nothing marked the
    // labels dirty, and `LS.save` above already wrote them) and it would not
    // have written the drafts anyway.
    for (const id of Object.keys(S.labels)) delete S.drafts[id];
    LS.saveDrafts(S.batch.batch_id, S.drafts);
    buildStrip();
    updateProgress();
    const p = S.points[S.i];
    if (p && S.labels[p.id]) loadForm(S.labels[p.id]);
  }
  return { queued, mine, foreign, restored, unknown, elsewhere,
           batches: Object.keys(byBatch) };
}

function importLabelsAndReport(rows, name) {
  const r = importLabels(rows);
  if (!r.queued) {
    setLoading('Nothing to restore',
      r.elsewhere ? 'Every label in that file belongs to another campaign. Open that '
        + 'campaign to restore them.'
      : 'That file appears to be a label export but contains no labels linked to '
      + 'both a sample and a batch.');
    return;
  }
  const bits = [];
  if (r.restored) bits.push('<li><b>' + r.restored + '</b> restored into '
    + esc(S.batch.batch_id) + ' — the strip and the count now include them.</li>');
  const elsewhere = r.mine - r.restored;
  if (elsewhere > 0) bits.push('<li><b>' + elsewhere + '</b> belong to other '
    + 'batches (' + esc(r.batches.join(', ')) + ') and are waiting in those '
    + 'batches — open one and they will be there.</li>');
  if (r.foreign) bits.push('<li><b>' + r.foreign + '</b> were labelled by '
    + 'somebody else. They are queued to sync under <i>their</i> id, and are '
    + 'deliberately not shown as yours.</li>');
  if (r.elsewhere) bits.push('<li><b>' + r.elsewhere + '</b> belong to another '
    + 'campaign and were left out.</li>');
  if (r.unknown) bits.push('<li><b>' + r.unknown + '</b> refer to samples that are '
    + 'not in this batch. They will still sync.</li>');
  setLoading('Restored ' + r.queued + ' label' + (r.queued === 1 ? '' : 's'),
    '<div class="sub left"><p>From <code>' + esc(name) + '</code>.</p>'
    + (bits.length ? '<ul style="margin:8px 0 0 18px">' + bits.join('') + '</ul>'
                   : '')
    + '<p style="margin-top:10px">All ' + r.queued + ' labels are ready to sync. '
    + 'Labels already received by the project database will not be duplicated.</p></div>'
    + '<div class="go-row"><button class="go" data-act="close">Continue</button>'
    + '</div>');
  queueSync();
}

function exportBatch() {
  if (!S.batch) return;
  const rows = S.points.map(p => S.labels[p.id]).filter(Boolean);
  if (!rows.length) {
    alert(LabelPull.batch === S.batch && LabelPull.state === 'pending'
      ? 'Your saved labels for this batch are still being fetched from the '
        + 'project database. Try again in a few seconds.'
      : LabelPull.batch === S.batch && LabelPull.state === 'failed'
      ? 'Your saved labels could not be fetched from the project database ('
        + LabelPull.err + '). They are not lost -- reload the page to try again.'
      : 'Nothing labelled in this batch yet.');
    return;
  }
  const blob = new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = S.batch.campaign + '_' + S.batch.batch_id + '_labels.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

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
    // The local server says what to run; a published site without a service account
    // is simply not set up for it, which is no error.
    if (CFG.localServer && body && body.error) throw new Error(body.error);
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
    if (CFG.localServer) {
      EE_STEPS.length = 0;
      eeNote('Earth Engine is not connected: ' + esc(String(err && err.message || err)));
    } else if (manual || eeMode() === 'service') {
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
    btn.textContent = CFG.localServer ? 'connected \u2713'
      : 'connected \u2713 — campaign account';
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
    eeNote((CFG.localServer ? 'Connected with this computer’s Earth Engine login. '
      : 'Connected to the campaign’s Earth Engine account. ') + 'Interpret the '
      + 'imagery first, then use the reference layers below as supporting '
      + 'evidence; each product has its own dates, resolution and errors.');
  renderEELegend();
  eeShowLayer();
  // A batch with nothing baked has had no evidence to show until now.
  if (S.points[S.i] && !evSchema()) renderEvidence(S.points[S.i]);
  prefetchChips();
  // The strip's note was written before the account came up and says the
  // photographs are still loading. Nothing else redraws it until the next
  // point, so it sat there contradicting a connected app.
  const p = S.points[S.i];
  if (p && EVIDENCE.chips) renderChips(p);
}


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

// ════════════════════════════════════════════════════════════════════════════
// The pixel inspector
//
// Everything else in the panel is baked AT THE PLOT CENTRE, which is the right
// default and the wrong instrument for the question an interpreter asks in
// front of a mixed cell: *that* field, not this one. This reads the same
// numbers at whatever pixel gets clicked.
//
// Four properties it has to keep.
//
//   * It is the SAME composite. `s2Chip` is the one definition of the
//     growing-season median, shared with the filmstrip and the chip ramp, so a
//     reflectance read here and a colour seen there cannot be two recipes. It
//     follows that the season is the CLICK's latitude, not the point's -- a
//     click across the equator from the point is a different window and the
//     read-out says which one it used.
//
//   * It is AT THE CLICK, never at the point. `imagery_a`/`imagery_b` on the
//     saved row describe the point whatever the interpreter last clicked on;
//     Wayback's own click read-out already draws that line and this is the same
//     line for the same reason. Nothing here is written anywhere.
//
//   * ONE round trip per click. Both reduceRegions are combined server-side
//     into a single dictionary and evaluated once, because the measured cost of
//     Earth Engine here is the request and not the computation (§AL9), and
//     because two evaluates would land out of order.
//
//   * A masked pixel is an ANSWER, not a failure. `dwbuilt`, `obtemporal`,
//     `hansen`, `dwchg` and the rest are masked differences: no value at a
//     stable point is the layer saying "nothing here", and it is reported as
//     that rather than as an error.
// ════════════════════════════════════════════════════════════════════════════

const INSP = { on: false, gen: 0, at: null };
const INSP_YEARS = [...new Set(SCHEME.dates.map(d => Math.max(2017, d.year)))];

const signed = (v, d, unit) => (v > 0 ? '+' : '') + v.toFixed(d) + ' ' + unit;

function inspMarker(lngLat) {
  if (!map || !map.getStyle) return;
  if (!map.getSource('inspect')) {
    if (!lngLat) return;              // nothing to clear, and no style needed
    try {
      map.addSource('inspect', { type: 'geojson', data: emptyFC() });
      map.addLayer({ id: 'inspect-halo', type: 'circle', source: 'inspect',
        paint: { 'circle-radius': 8, 'circle-color': 'rgba(0,0,0,0)',
                 'circle-stroke-width': 2, 'circle-stroke-color': '#22d3ee' } });
      map.addLayer({ id: 'inspect-dot', type: 'circle', source: 'inspect',
        paint: { 'circle-radius': 2.2, 'circle-color': '#22d3ee' } });
    } catch (e) { return; }          // style not up yet; the read-out still works
  }
  map.getSource('inspect').setData(lngLat
    ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
        geometry: { type: 'Point', coordinates: [lngLat.lng, lngLat.lat] } }] }
    : emptyFC());
}

function inspClear() {
  INSP.gen++;                      // any read still in flight is now stale
  INSP.at = null;
  inspMarker(null);
  const out = $('insp-out');
  if (out) { out.innerHTML = ''; out.style.display = 'none'; }
}

function inspHead(lat, lon) {
  return '<div class="insp-head"><b>' + lat.toFixed(5) + ', ' + lon.toFixed(5)
    + '</b><a href="#" id="insp-clear">clear</a></div>';
}

function inspBindClear() {
  const a = $('insp-clear');
  if (a) a.addEventListener('click', ev => { ev.preventDefault(); inspClear(); });
}

/** The active overlay's bands at the click, prefixed so they cannot collide
 *  with the Sentinel-2 keys in the one dictionary both go into. The rename is
 *  server-side because the band count is not known here. */
function inspOverlayDict(lat, lon) {
  const spec = EE_LAYERS[eeActive.key];
  if (!spec || !spec.build) return null;
  const p = S.points[S.i];
  // The layer's own build, but boxed on the CLICK: every one of them clips to
  // `eeBox`, and a box centred on the point can simply not contain the pixel
  // that was asked about.
  let built;
  try { built = spec.build({ lat, lon, id: 'insp', cell_km: (p && p.cell_km) || 5 }); }
  catch (e) { return null; }
  const img = built.image;
  const named = img.rename(
    img.bandNames().map(b => ee.String('ov_').cat(ee.String(b))));
  return named.reduceRegion({
    reducer: ee.Reducer.first(),
    geometry: ee.Geometry.Point([lon, lat]),
    scale: Math.max(parseFloat(spec.res) || 10, 1)
  });
}

function inspQuery(lngLat) {
  const out = $('insp-out');
  if (!out) return;
  const lat = lngLat.lat, lon = lngLat.lng;
  INSP.at = lngLat;
  inspMarker(lngLat);
  out.style.display = '';
  if (!EE.ready) {
    out.innerHTML = inspHead(lat, lon)
      + '<div class="insp-none">Earth Engine is not connected — the pixel value '
      + 'comes from it.</div>';
    inspBindClear();
    return;
  }
  const gen = ++INSP.gen;
  const active = EE_LAYERS[eeActive.key];
  const spec = active && active.build ? active : null;
  out.innerHTML = inspHead(lat, lon)
    + '<div class="insp-wait"><span class="ld">…</span> reading the pixel</div>';
  inspBindClear();

  let dict;
  try {
    const pt = ee.Geometry.Point([lon, lat]);
    // Big enough that the median has scenes to reduce, small enough that it is
    // one pixel's worth of work: `s2Chip` filters the collection by this box.
    const box = pt.buffer(400).bounds();
    const keys = SPEC_BANDS.map(b => b.key);
    const year = y => s2Chip({ lat, lon }, y, box, CHIP_SCENE_CAP)
      .rename(keys.map(k => 'y' + y + '_' + k));
    dict = ee.Dictionary(ee.Image.cat(INSP_YEARS.map(year)).reduceRegion({
      reducer: ee.Reducer.first(), geometry: pt, scale: 10 }));
    const ov = inspOverlayDict(lat, lon);
    if (ov) dict = dict.combine(ov, false);
  } catch (err) {
    out.innerHTML = inspHead(lat, lon) + '<div class="insp-none">Could not build '
      + 'the request: ' + esc(String(err && err.message || err)) + '</div>';
    inspBindClear();
    return;
  }

  dict.evaluate((d, failure) => {
    if (gen !== INSP.gen) { perfCount('stale'); return; }   // newer click, or cleared
    if (!d) {
      out.innerHTML = inspHead(lat, lon) + '<div class="insp-none">Earth Engine '
        + 'returned nothing' + (failure ? ' — ' + esc(String(failure)) : '')
        + '. ' + eeFailureAdvice(String(failure || ''),
                                 'It may simply be outside coverage here.')
        + '</div>';
      inspBindClear();
      return;
    }
    out.innerHTML = inspHead(lat, lon) + inspSeasonNote(lat)
      + inspS2Table(d) + inspOverlayHTML(spec, d);
    inspBindClear();
  });
}

function inspSeasonNote(lat) {
  const s2 = growingSeason(lat);
  return '<div class="insp-season">growing-season median, ' + esc(s2.name)
    + ' — cloud-masked, ' + CHIP_SCENE_CAP + ' clearest dates</div>';
}

/** Six bands, two years, the difference, and the three indices the chart and
 *  the chips already speak. The indices are computed HERE from the same six
 *  numbers rather than asked of Earth Engine separately, so the table cannot
 *  disagree with itself. */
function inspS2Table(d) {
  const got = k => (d[k] == null ? null : Number(d[k]));
  const [y0, y1] = INSP_YEARS;
  const two = y1 !== undefined;
  const rows = SPEC_BANDS.map(b => ({
    name: b.name, key: b.key,
    a: got('y' + y0 + '_' + b.key), c: two ? got('y' + y1 + '_' + b.key) : null
  }));
  if (!rows.some(r => r.a != null || r.c != null))
    return '<div class="insp-none">No cloud-free growing-season composite at '
         + 'this pixel for ' + INSP_YEARS.join(' or ') + '.</div>';
  // S2 SR is scaled by 10000, exactly as the baked timeline stores it.
  const ref = v => v == null ? '<td class="na">—</td>'
                             : '<td>' + (v / 10000).toFixed(3) + '</td>';
  const dref = (a, c) => (a == null || c == null) ? '<td class="na">—</td>'
    : '<td>' + signed((c - a) / 10000, 3, '').trim() + '</td>';
  const at = k => rows.find(r => r.key === k);
  const nd = (x, y) => (x == null || y == null || x + y === 0)
    ? null : (x - y) / (x + y);
  const idx = Object.entries(CHIP_INDEX).map(([name, spec]) => {
    const p = at(spec.bands[0]), q = at(spec.bands[1]);
    const a = nd(p && p.a, q && q.a), c = nd(p && p.c, q && q.c);
    const f = v => v == null ? '<td class="na">—</td>'
                             : '<td>' + v.toFixed(3) + '</td>';
    return '<tr class="idx"><td>' + esc(name) + '</td>' + f(a)
      + (!two ? '' : f(c) + ((a == null || c == null) ? '<td class="na">—</td>'
         : '<td>' + signed(c - a, 3, '').trim() + '</td>')) + '</tr>';
  }).join('');
  return '<table class="insp"><thead><tr><th>band</th><th>' + y0
    + '</th>' + (two ? '<th>' + y1 + '</th><th>Δ</th>' : '') + '</tr></thead><tbody>'
    + rows.map(r => '<tr><td>' + esc(r.name) + '</td>' + ref(r.a)
                  + (two ? ref(r.c) + dref(r.a, r.c) : '') + '</tr>').join('')
    + idx + '</tbody></table>';
}

/** The active overlay, decoded. Every value carries the layer's end year for
 *  the same reason the legend does: a 2021 dataset asked a 2024 question
 *  answers 2021. */
function inspOverlayHTML(spec, d) {
  if (!spec) return '';
  const keys = Object.keys(d).filter(k => k.indexOf('ov_') === 0);
  const said = keys.filter(k => d[k] != null);
  let body;
  if (!keys.length) {
    body = 'nothing came back for this layer here.';
  } else if (!said.length) {
    // The masked-difference case, and it is a reading rather than a fault.
    body = '<span class="ovv">no value</span> — masked here, which for this '
         + 'layer is its answer, not a gap.';
  } else {
    // Keyed off the LAYER THAT WAS READ, not off whatever is active when the
    // answer lands: switching layers mid-read does not bump `INSP.gen`, and a
    // Dynamic World code decoded against WorldCover's table is a wrong reading
    // that looks like a right one.
    const dec = spec.decode;
    body = said.map(k => {
      const v = Number(d[k]);
      const say = dec ? dec(v) : null;
      return '<span class="ovv">' + (say ? esc(String(say)) + ' (' + v + ')'
                                         : (Math.abs(v) >= 1000 || Number.isInteger(v)
                                            ? String(v) : v.toFixed(3)))
        + '</span>';
    }).join(', ');
  }
  return '<div class="insp-ov"><span class="ovl">' + esc(spec.label)
    + '</span> <span style="color:var(--muted)">· ' + (spec.end ? 'ends ' + spec.end + ' · ' : '')
    + esc(spec.res) + '</span><br>' + body + '</div>';
}

function initInspector() {
  const box = $('insp-on');
  if (!box) return;
  box.addEventListener('change', () => {
    INSP.on = box.checked;
    if (map && map.getCanvas)
      map.getCanvas().style.cursor = INSP.on ? 'crosshair' : '';
    if (!INSP.on) inspClear();
  });
}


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
  initInspector();

  // ── the campaign account ────────────────────────────────────────────────
  // Nothing is asked of the labeller and nothing waits for a click: a service
  // account needs no gesture, so the layers are simply there. A deployment
  // without one is left exactly where it was, with the button below.
  if (eeMode() === 'off' || !USES_EE) {
    $('ee-signin').style.display = 'none';
    $('ee-setup-wrap').style.display = 'none';
    if (!USES_EE) { $('ee-note').style.display = 'none'; return; }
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

// ── the chip lightbox ───────────────────────────────────────────────────────
// It owns ←/→ while it is up; initKeys defers to lightboxOpen(). Point
// navigation is on the same keys and stepping to the next point while looking
// at an enlarged 2019 chip is not what anybody meant.
//
// WHY THIS IS A FRAME STACK AND NOT ONE <img>
//
// The task is a 2018 -> 2024 transition and the way a human reads a transition
// out of nine annual pictures is by FLICKING BETWEEN THEM. One <img> cannot do
// that. The old version, on every step:
//
//   1. `img.removeAttribute('src')`      — blanked the picture,
//   2. showed the baked sprite slice     — at a different SIZE, so the stage,
//                                          the caption and the buttons moved,
//   3. `img.src = url; reveal()`         — revealed the img the moment the src
//                                          was ASSIGNED, i.e. before a single
//                                          byte of it had decoded, so the
//                                          stage went black,
//   4. and did it twice                  — the capped 176 px chip, then the
//                                          512 px full composite over the top.
//
// Four repaints and two reflows per arrow press, and stepping back to a year
// already looked at re-ran all of it. That is the "they do not switch
// smoothly" — none of it was Earth Engine being slow.
//
// Now: a fixed square stage, the baked sprite underneath (always correct for
// the current year, one `background-position`, no network), and one decoded
// <img> per year kept on top of it. A year is shown by adding a class. A year
// already looked at is instant and a year never looked at shows its sprite
// slice until its composite has DECODED — never a blank. Which is also what
// makes `play` possible: the frames are prefetched in play order, so the film
// runs off memory.
let lbYears = [], lbIdx = 0, lbPoint = null;

//: year -> the <img> for it under `lbKey`. Kept until the key changes, because
//: flicking back and forth between two years is the whole reading technique.
const lbFrames = new Map();
//: Everything that makes a frame a different picture. The point, the scheme and
//: the width all change what a year LOOKS like, and a frame cached across any
//: of them would show the previous point's ground or the previous scheme's
//: bands under this year's caption.
let lbKey = '';

function lightboxOpen() {
  const el = $('lightbox');
  return !!(el && el.classList.contains('on'));
}

/** The key the frame stack is valid for. `chipScope` already carries the
 *  campaign, the batch, the id and the coordinates. */
function lbFrameKey() {
  return (lbPoint ? chipScope(lbPoint) : '') + '|' + chipVis.combo
       + '|' + chipVis.w;
}

function lbDropFrames() {
  for (const img of lbFrames.values()) { img.onload = img.onerror = null; img.remove(); }
  lbFrames.clear();
  lbAsked.clear();
  const layers = $('lb-layers');
  if (layers) layers.innerHTML = '';
}

/** Is this year's composite known to be missing?
 *
 *  Same test the strip's `nodata` cell uses, and for the same reason: a year
 *  with no cloud-free growing-season composite renders BLACK, which reads as a
 *  broken image rather than as an absence. The film must not spend a frame on
 *  it and the ruler must not offer it. Only when there is a baked timeline to
 *  read; with no evidence the app knows nothing and must not guess. */
function lbNoData(year) {
  if (!lbPoint) return false;
  const t = evTimeline(lbPoint);
  if (!(t && t.bands)) return false;
  const i = lbYears.indexOf(year);
  if (i < 0) return false;
  return !evVisColor(lbPoint, t, i);
}

let lbReturnFocus = null;
function openLightbox(year) {
  const p = S.points[S.i];
  if (!p) return;
  // A different point, scheme or width invalidates every frame held.
  lbPoint = p;
  lbYears = evYears();
  const key = lbFrameKey();
  if (key !== lbKey) { lbDropFrames(); lbKey = key; }
  lbIdx = Math.max(0, lbYears.indexOf(year));
  // Where the keyboard was, so closing puts it back on the chip it came from
  // rather than at the top of the document.
  lbReturnFocus = document.activeElement;
  $('lightbox').classList.add('on');
  lbRuler();
  renderLightbox();
  lbPrefetch();
  // The panel stays visible beside the chip, so the readings the lightbox
  // drives have to be the part of it that is showing -- otherwise this depends
  // on wherever the interpreter happened to leave the scroller.
  // The CHART is the scroll target, not the top of the evidence block: the
  // block starts with the spectral profile and the chart is what falls off the
  // bottom. `end` puts it against the foot with the profile above it, so both
  // readings are on screen.
  document.body.classList.add('lb-open');
  const ev = $('ev-chart');
  if (ev && $('sec-evidence').style.display !== 'none')
    ev.scrollIntoView({ block: 'end', behavior: 'smooth' });
  const close = $('lb-close');
  if (close) close.focus();
}

/** Put `year`'s frame on screen, or leave the sprite showing if it has none
 *  yet. Never blanks the stage and never waits. */
function lbShowFrame(year) {
  const img = lbFrames.get(year);
  const ready = !!(img && img.complete && img.naturalWidth);
  if (ready) img.classList.add('on');
  for (const [y, el] of lbFrames) {
    if (y === year || !el.classList.contains('on')) continue;
    // While the incoming frame fades in it is painted ON TOP (z-index), so the
    // outgoing one is dropped after the fade rather than with it -- dropping it
    // now would show the sprite through the gap. With no incoming frame to
    // cover it, though, the sprite IS the right picture for this year and the
    // outgoing frame is the wrong one, so it goes immediately.
    if (!ready || $('lightbox').classList.contains('playing')) {
      el.classList.remove('on');
      continue;
    }
    // Guarded, because stepping away and straight back inside the fade would
    // otherwise have the first step's timer switch off the frame the second
    // step just switched on -- a blank flash, which is the fault being fixed.
    setTimeout(() => {
      if (lbYears[lbIdx] !== y) el.classList.remove('on');
    }, 140);
  }
}

//: year -> the strongest request made for it, `'cap'` or `'full'`. It is the
//: ASK, not what landed (the frame's own `dataset.full` is that), and it is
//: what stops the same year being requested twice — the prefetch chain, the
//: current-year upgrade and a re-entered `renderLightbox` all want the same
//: years at the same moment, and the frame map cannot answer "already in
//: flight" because a frame is only put in it once it has decoded.
const lbAsked = new Map();

/** Fetch one year at lightbox size into its own <img> and decode it before it
 *  is ever shown. Resolves either way; the sprite is the fallback and it is
 *  already on screen.
 *
 *  CAPPED OR UNCAPPED, and this is a cost decision that the film changed.
 *
 *  The old lightbox fetched the **uncapped** composite, on the AL9 principle
 *  that an interpreter who has deliberately enlarged a year is waiting on
 *  purpose. That is still right for the year on screen. It is not right for
 *  nine: AL9 timed uncapped chips at 15-41 s each against 5-6 s for the
 *  12-scene cap, so prefetching nine uncapped composites would spend minutes
 *  of Earth Engine per lightbox open, most of it on years nobody looks at, and
 *  the film could not start until they landed.
 *
 *  And the cap costs almost nothing to look at — AL9 measured a **median 0.002
 *  relative reflectance difference at the plot** over 10 points. So the film
 *  runs on capped frames, and only the year being READ is upgraded to the
 *  uncapped composite, replacing its own frame in place when it decodes.
 */
function lbLoadFrame(year, opts) {
  const full = !!(opts && opts.full);
  if (!EE.ready || !lbPoint || lbNoData(year)) return Promise.resolve();
  // Already asked for, at least as strongly: nothing to do. An uncapped ask
  // over a capped one falls through and replaces the frame when it lands.
  const asked = lbAsked.get(year);
  if (asked === 'full' || (asked && !full)) return Promise.resolve();
  lbAsked.set(year, full ? 'full' : 'cap');
  const key = lbKey, p = lbPoint;
  const o = full ? { full: true, dim: CHIP_DIM_BIG } : { dim: CHIP_DIM_BIG };
  return chipUrl(p, year, o).then(url => {
    if (key !== lbKey) return;
    const img = new Image();
    img.alt = 'Sentinel-2 ' + year;
    img.decoding = 'async';
    // `lbAsked` says an uncapped request is OUT; this says one arrived. The
    // caption needs the second, or a capped frame reads as the uncapped one
    // for as long as the upgrade is in flight.
    if (full) img.dataset.full = '1';
    return new Promise(done => {
      img.onload = () => {
        if (key !== lbKey) return done();
        // Swap, rather than add: an upgrade replaces the capped frame for this
        // year, and leaving the old one in the layer stack would leave two
        // images for one year both eligible to be shown.
        const old = lbFrames.get(year);
        lbFrames.set(year, img);
        $('lb-layers').appendChild(img);
        // If this is the year on screen, it replaces what is under it now. If
        // it is not, it waits in memory and costs nothing when its turn comes.
        if (lbYears[lbIdx] === year) { lbShowFrame(year); lbCaption(); }
        // The outgoing frame goes AFTER the replacement is up, and after its
        // fade. Removing it first leaves a gap in which neither is painted and
        // the sprite flashes through -- the same fault as the old blank-then-
        // reveal, reintroduced by the upgrade. `lbShowFrame` cannot retire it,
        // because it is no longer the frame this year maps to.
        if (old && old !== img) {
          old.onload = old.onerror = null;
          if (old.classList.contains('on')) setTimeout(() => old.remove(), 160);
          else old.remove();
        }
        done();
      };
      // Let a later ask try again, rather than leaving the year claimed by a
      // request that failed. The frame already on screen, if any, stays.
      img.onerror = () => { lbAsked.delete(year); done(); };
      img.src = url;
    });
  }).catch(() => { lbAsked.delete(year); });
}

//: Two at a time. Nine uncapped 512 px composites asked for at once is the
//: same mistake §AL9 measured on the strip: they all pile up at Earth Engine's
//: concurrency throttle and the one the interpreter is LOOKING at arrives last.
const LB_PREFETCH_CONCURRENCY = 2;
//: How long a year may hold a prefetch slot. `chipUrl` has no timeout of its
//: own -- an uncapped composite that Earth Engine never answers for would hold
//: one of the two slots for the rest of the session and, with both held, the
//: rest of the film would never be asked for at all. This frees the SLOT and
//: not the request: if the picture does arrive later it is still appended and
//: still used.
const LB_SLOT_MS = 60000;
let lbPrefetchGen = 0;

function lbSlot(promise) {
  return new Promise(done => {
    const timer = setTimeout(done, LB_SLOT_MS);
    promise.then(() => { clearTimeout(timer); done(); },
                 () => { clearTimeout(timer); done(); });
  });
}

/** Warm the frames in play order from where the interpreter is, so the next
 *  arrow press and the next frame of the film are the ones already paid for.
 *
 *  This is `warm_ts_cache.py` and `build_batch_chips.py` one more time -- pay
 *  Earth Engine before the human does -- except the thing being warmed is a
 *  decoded bitmap in this tab. */
function lbPrefetch() {
  const gen = ++lbPrefetchGen, key = lbKey;
  const order = [];
  for (let k = 0; k < lbYears.length; k++)
    order.push(lbYears[(lbIdx + k) % lbYears.length]);
  let next = 0;
  const pump = () => {
    if (gen !== lbPrefetchGen || key !== lbKey || !lightboxOpen()) return;
    if (next >= order.length) return;
    const y = order[next++];
    lbSlot(lbLoadFrame(y)).then(pump);
  };
  for (let i = 0; i < LB_PREFETCH_CONCURRENCY; i++) pump();
}

/** How much of the film is in memory, as a fraction of the years it can show. */
function lbReady() {
  const want = lbYears.filter(y => !lbNoData(y));
  if (!want.length) return { have: 0, want: 0 };
  return { have: want.filter(y => {
    const f = lbFrames.get(y); return !!(f && f.complete && f.naturalWidth);
  }).length, want: want.length };
}

function lbCaption() {
  const y = lbYears[lbIdx];
  const frame = lbFrames.get(y);
  const live = !!(frame && frame.complete && frame.naturalWidth);
  const head = 'Sentinel-2 ' + y + '  ·  ' + chipVis.combo
             + '  ·  ' + chipVis.w + ' m view  ·  ';
  if (lbNoData(y)) {
    $('lb-cap').textContent = head + 'no cloud-free composite in the growing season';
    return;
  }
  // The one state with nothing on the stage at all: the width or the scheme is
  // outside what was baked AND Earth Engine is not connected, so there is no
  // sprite to stand in and nothing to fetch. Say so rather than leaving a black
  // square captioned "prepared image".
  if (!live && !chipSpriteUrl(lbPoint) && !EE.ready) {
    $('lb-cap').textContent = head + 'unavailable — '
      + (chipBakeMiss(lbPoint) || 'no prepared image at this width')
      + ', and Earth Engine is not connected';
    return;
  }
  const landedFull = !!(frame && frame.dataset.full);
  let tail = live ? (landedFull ? 'seasonal composite'
                                : 'seasonal composite (12 scenes)')
                  : 'prepared image';
  if (live && !landedFull && EE.ready) tail += ' · refining…';
  if (!live && EE.ready) {
    const r = lbReady();
    tail += ' · fetching the full composite'
          + (r.want ? ' (' + r.have + '/' + r.want + ' years ready)' : '') + '…';
  }
  $('lb-cap').textContent = head + tail;
}

/** The year ruler under the buttons. Rebuilt only when the year list changes;
 *  stepping just moves the `on` class. */
function lbRuler() {
  const el = $('lb-ticks');
  if (!el) return;
  el.innerHTML = lbYears.map(y =>
    '<button data-year="' + y + '"'
    + (lbNoData(y) ? ' class="nodata" disabled' : '')
    + ' title="' + esc(lbNoData(y)
        ? y + ' — no cloud-free composite in the growing season'
        : 'Show ' + y) + '">' + y + '</button>').join('');
  el.querySelectorAll('button').forEach(b => {
    b.addEventListener('click', () => {
      const i = lbYears.indexOf(Number(b.dataset.year));
      if (i < 0) return;
      lbPause();
      lbIdx = i;
      renderLightbox();
      lbPrefetch();
    });
  });
  lbRulerMark();
}

function lbRulerMark() {
  const el = $('lb-ticks');
  if (!el) return;
  el.querySelectorAll('button').forEach(b =>
    b.classList.toggle('on', Number(b.dataset.year) === lbYears[lbIdx]));
}

function renderLightbox() {
  const y = lbYears[lbIdx];
  const slice = $('lb-slice');
  // The sprite, positioned on this year. Instant, offline, and the reason the
  // stage is never blank. It stays underneath the frames for the whole
  // session rather than being hidden and re-shown.
  const sprite = chipSpriteUrl(lbPoint);
  const n = lbYears.length;
  if (sprite) {
    slice.style.backgroundImage = 'url("' + sprite + '")';
    slice.style.backgroundSize = (n * 100) + '% 100%';
    slice.style.backgroundPosition =
      (n > 1 ? (lbIdx / (n - 1)) * 100 : 0) + '% 0';
  } else {
    slice.style.backgroundImage = '';
  }
  lbShowFrame(y);
  lbRulerMark();
  lbCaption();
  selectEvYear(y, { quiet: true });
  // The year on screen, at full quality -- but NOT while the film is running.
  // A year the film passes through is not a year being read, and upgrading
  // each one in turn would request all nine uncapped composites over a single
  // play-through, which is exactly the spend the capped prefetch exists to
  // avoid. It would also put that work in front of the frames the film still
  // needs. `lbPause` asks for the year it stops on, which is the one the
  // interpreter has actually chosen to look at.
  //
  // `lbLoadFrame` is a no-op if this year is already the uncapped one, so
  // stepping back and forth costs nothing; where it holds only the capped
  // frame, the upgrade replaces it in place and the picture never goes away
  // while that happens.
  if (EE.ready && !lbPlaying()) lbLoadFrame(y, { full: true });
}

function lbStep(delta) {
  if (!lbYears.length) return;
  // Skip the years that have no composite: the film must not stop on a frame
  // that is black by construction, and ←/→ should not either.
  for (let k = 0; k < lbYears.length; k++) {
    lbIdx = (lbIdx + delta + lbYears.length) % lbYears.length;
    if (!lbNoData(lbYears[lbIdx])) break;
  }
  renderLightbox();
}

// ── play ────────────────────────────────────────────────────────────────────
// The reading this app asks for is "what changed between 2018 and 2024", and
// the instrument for that is a loop, not a pair of buttons. Nine annual frames
// at ~0.7 s is a filmstrip: a new house appears and stays, a clear-cut appears
// and greens back, and a wet year that only LOOKS like a change flickers once
// and goes away. Stepping by hand cannot show the difference between the last
// two, because the eye has to hold two pictures a second apart to see it.
//
// It is a setTimeout CHAIN and not setInterval: the interval keeps firing while
// a frame is still decoding and the film runs ahead of its pictures. Each tick
// is scheduled after the last one has been put on screen.
let lbTimer = null;
const LB_SPEED_MIN = 200, LB_SPEED_MAX = 2000;
//: Not part of `chipVis` and not in the deep link: the scheme and the width
//: decide what the picture IS and are worth sending to a colleague, whereas a
//: reading pace is the reader's own.
const LB_SPEED_STORE = 'recover-labels:lb-speed';
let lbSpeed = 700;

function lbPlaying() { return lbTimer !== null; }

function lbSetSpeed(ms) {
  lbSpeed = Math.min(LB_SPEED_MAX, Math.max(LB_SPEED_MIN, Number(ms) || 700));
  const val = $('lb-speed-val');
  if (val) val.textContent = (lbSpeed / 1000).toFixed(1) + ' s';
  const sl = $('lb-speed');
  if (sl && Number(sl.value) !== lbSpeed) sl.value = String(lbSpeed);
  try { localStorage.setItem(LB_SPEED_STORE, String(lbSpeed)); }
  catch (e) { /* private window: the default is fine */ }
}

function lbPlayLabel() {
  const b = $('lb-play');
  if (!b) return;
  b.textContent = lbPlaying() ? '❙❙ pause' : '▶ play';
  b.setAttribute('aria-pressed', lbPlaying() ? 'true' : 'false');
  b.title = lbPlaying() ? 'Stop the film (Space or P)'
                        : 'Play the years as a film (Space or P)';
  $('lightbox').classList.toggle('playing', lbPlaying());
}

function lbPlay() {
  if (lbPlaying() || lbYears.length < 2) return;
  const tick = () => {
    if (!lightboxOpen()) { lbPause(); return; }
    lbStep(1);
    lbTimer = setTimeout(tick, lbSpeed);
  };
  lbTimer = setTimeout(tick, lbSpeed);
  lbPlayLabel();
  // Playing is the one moment the whole film is wanted, so ask for all of it.
  lbPrefetch();
}

function lbPause() {
  const was = lbTimer !== null;
  if (was) { clearTimeout(lbTimer); lbTimer = null; }
  lbPlayLabel();
  // Stopping on a year IS choosing to read it, so that is the moment the
  // uncapped composite is worth asking for -- `renderLightbox` deliberately
  // does not, for every year the film passes through.
  if (was && EE.ready && lightboxOpen()) {
    lbLoadFrame(lbYears[lbIdx], { full: true });
    lbCaption();
  }
}

function lbTogglePlay() { lbPlaying() ? lbPause() : lbPlay(); }

function closeLightbox() {
  lbPause();
  $('lightbox').classList.remove('on');
  document.body.classList.remove('lb-open');
  // The frames are kept: closing and re-opening the same point under the same
  // scheme is common and re-fetching nine composites for it is not.
  const back = lbReturnFocus;
  lbReturnFocus = null;
  if (back && back.isConnected && back.offsetParent !== null) back.focus();
}

function initLightbox() {
  const lb = $('lightbox');
  if (!lb) return;
  // A manual step is a decision to look at one year, so it stops the film --
  // the alternative is the picture moving out from under the button that was
  // just pressed.
  $('lb-prev').addEventListener('click', () => { lbPause(); lbStep(-1); });
  $('lb-next').addEventListener('click', () => { lbPause(); lbStep(1); });
  $('lb-play').addEventListener('click', lbTogglePlay);
  $('lb-close').addEventListener('click', closeLightbox);
  lb.addEventListener('click', e => { if (e.target.id === 'lightbox') closeLightbox(); });
  let saved = null;
  try { saved = localStorage.getItem(LB_SPEED_STORE); } catch (e) {}
  lbSetSpeed(saved || lbSpeed);
  const sl = $('lb-speed');
  if (sl) {
    sl.addEventListener('input', e => lbSetSpeed(e.target.value));
    // The slider owns ←/→ once it has the keyboard, and there they mean
    // "faster/slower", not "step a year". Let it have them.
    sl.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
    });
  }
  lbPlayLabel();
  // A modal that lets Tab walk out into the page behind it is a modal in
  // appearance only.
  lb.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    // `:not(:disabled)` matters now that the year ruler disables the years with
    // no composite: a disabled button is not focusable, and one of them being
    // first or last in the cycle would send Tab somewhere that cannot take it.
    const stops = [...lb.querySelectorAll('button:not(:disabled), input')]
      .filter(b => b.offsetParent !== null);
    if (!stops.length) return;
    const first = stops[0], last = stops[stops.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  buildEvidenceControls();
  buildChipControls();
}

// ════════════════════════════════════════════════════════════════════════════
// Prefetch
//
// Points are 5 km cells drawn globally, so consecutive points are on different
// continents and there is ZERO incidental tile reuse: every Enter is a cold
// fetch of a basemap, two Wayback releases, their metadata and nine chips. The
// only way that budget is met is by doing it before the interpreter asks.
//
// Everything here is idle-time, cancellable by being ignored, and must never
// take priority over the point on screen.
// ════════════════════════════════════════════════════════════════════════════
const PREFETCH_AHEAD = 2;
const prefetched = new Set();

function nextOutstandingPoints(k) {
  const out = [];
  for (let i = S.i + 1; i < S.points.length && out.length < k; i++)
    if (outstanding(S.points[i])) out.push(S.points[i]);
  return out;
}

function tileXY(lon, lat, z) {
  const n = Math.pow(2, z);
  const x = Math.floor((lon + 180) / 360 * n);
  const r = lat * Math.PI / 180;
  const y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
  return { x, y, z };
}

/** Bare Image() against the tile URL: the browser caches it, and MapLibre will
 *  hit that cache when the point actually opens. No decode cost worth worrying
 *  about at four tiles a point. */
function warmTiles(template, lon, lat, z) {
  const t = tileXY(lon, lat, z);
  const im = new Image();
  im.src = template.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
}

function prefetchAhead() {
  if (!S.batch) return;
  idle(() => {
    const z = Math.round(workZoom || CFG.pointZoom);
    for (const p of nextOutstandingPoints(PREFETCH_AHEAD)) {
      const tag = p.id + '@' + z;
      if (prefetched.has(tag)) continue;
      prefetched.add(tag);
      warmTiles(BASES.esri.tiles[0], p.lon, p.lat, z);
      if (wb.loaded && wb.on) {
        const a = wb.releases[wb.idx], b = wb.releases[wbCmp.idxB];
        if (a) warmTiles(a.tileUrl, p.lon, p.lat, z);
        if (b && wbCmp.on) warmTiles(b.tileUrl, p.lon, p.lat, z);
      }
    }
    // Capture dates for the next few points. This used to ask for the CURRENT
    // point's two releases at the next points, which are rarely the releases
    // the next point snaps to -- the look-ahead walks what the point change
    // will actually ask for.
    wbPrefetchQueue(nextOutstandingPoints(WB_PREFETCH_AHEAD));
    prefetchChips();
  });
}

/** The filmstrip for the next outstanding point or two, IMAGE BYTES INCLUDED.
 *
 *  This is the answer to "the chips are slow", and it is the one that does not
 *  depend on Earth Engine getting faster. A point takes an interpreter tens of
 *  seconds to read; a filmstrip takes Earth Engine about the same. Doing the
 *  second inside the first is free, and by the time Enter is pressed the nine
 *  images are in the browser's cache and the strip paints at once.
 *
 *  It is also the whole of what the DIST-ALERT inspector does, at a smaller
 *  radius. That app computes NOTHING before a click either -- its server's
 *  docstring says so -- and feels instant because `scripts/warm_ts_cache.py`
 *  walked the pixel list through it before the review session. A cold chip
 *  costs what it costs; the only move anyone has is to make the interpreter's
 *  look at a point not be the first one.
 *
 *  It used to mint the URL for two years and stop there -- which bought the
 *  ~2-6 s `getThumbURL` round trip and none of the 5-40 s that the GET of the
 *  URL actually costs, because that GET is what makes Earth Engine compute the
 *  composite. The `new Image()` here is the whole point: it is the request
 *  that does the work, and its result is what the browser cache keeps.
 *
 *  All nine years, not two, because the capped composite made the whole strip
 *  cost about what two uncapped chips used to. */
const prefetchedChips = new Set();

//: THE WHOLE BATCH, not a window, once a bake exists.
//:
//: Warming N points ahead is a live-Earth-Engine compromise: each point costs
//: 5-40 s of somebody else's quota, so you buy only what the interpreter is
//: about to reach. A baked sprite costs one static GET of ~24 KB, and a
//: hundred of them is 2.4 MB — less than a single map tile screenful. So the
//: window is the wrong shape entirely: it never covers stepping BACKWARDS, a
//: point revisited after a `?` flag, or the second expert opening the same
//: batch cold. Fetch all of it, slowly, behind whatever the interpreter is
//: looking at now.
const PREFETCH_LANES = 4;

//: Live Earth Engine keeps the window: it is quota, not bandwidth.
const PREFETCH_AHEAD_LIVE = 6;

let warmQueue = [];
let warmActive = 0;

/** One low-priority static GET at a time per lane, so the warm never competes
 *  with the sprite the interpreter is actually waiting for.
 *
 *  A sprite is warmed as an Image and a sidecar as a fetch, because they are
 *  loaded that way later and only a matching request is served from cache. */
function warmPump() {
  while (warmActive < PREFETCH_LANES && warmQueue.length) {
    const job = warmQueue.shift();
    warmActive++;
    const done = () => { warmActive--; warmPump(); };
    if (job.kind === 'json') {
      fetch(job.url, { priority: 'low' }).then(r => r.text()).then(done, done);
    } else {
      const img = new Image();
      if ('fetchPriority' in img) img.fetchPriority = 'low';
      img.onload = img.onerror = done;
      img.src = job.url;
    }
  }
}

function warmPush(url, kind) {
  if (url) { warmQueue.push({ url: url, kind: kind || 'img' }); warmPump(); }
}

function prefetchChips() {
  const years = evYears();
  if (!EVIDENCE.chips || !years.length) return;
  const baked = !!chipBake();
  if (!baked && !EE.ready) return;

  if (baked) {
    // Current point first, then everything else in reading order.
    const here = S.points[S.i];
    const rest = S.points.filter(p => p !== here);
    for (const p of [here].concat(rest)) {
      if (!p) continue;
      const tag = p.id + '|' + chipVis.combo + '|' + chipVis.w;
      if (prefetchedChips.has(tag)) continue;
      const sprite = chipSpriteUrl(p);
      if (!sprite) continue;              // scheme or width not in this bake
      prefetchedChips.add(tag);
      warmPush(sprite, 'img');
      warmPush(denseUrl(p), 'json');      // free with it: one more static file
    }
    return;
  }

  for (const p of nextOutstandingPoints(PREFETCH_AHEAD_LIVE)) {
    const tag = p.id + '|' + chipVis.combo + '|' + chipVis.w;
    if (prefetchedChips.has(tag)) continue;
    prefetchedChips.add(tag);
    for (const y of years)
      chipUrl(p, y).then(url => { new Image().src = url; }).catch(() => {});
  }
  if (prefetchedChips.size > 400) prefetchedChips.clear();
}

// ════════════════════════════════════════════════════════════════════════════
// Keyboard, panel chrome, drag-and-drop, boot
// ════════════════════════════════════════════════════════════════════════════
function inField(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' ||
               t.tagName === 'SELECT' || t.isContentEditable);
}

/** Which modality last put the focus where it is.
 *
 *  NOT `:focus-visible`, which is the obvious answer and the wrong one. Chromium
 *  flips it TRUE the moment a key arrives at the focused element, so asking at
 *  keydown time says "keyboard" about a button the mouse clicked -- and the
 *  measured consequence was that clicking a change-year and pressing Enter
 *  re-toggled the year off instead of saving the point. Tab is the only thing in
 *  this app that moves focus onto a control by keyboard, so tracking Tab is both
 *  exact and stable across browsers. Capture phase, so it is recorded before any
 *  handler can stop the event.
 */
let focusFromKeyboard = false;
window.addEventListener('pointerdown', () => { focusFromKeyboard = false; }, true);
window.addEventListener('keydown', e => {
  if (e.key === 'Tab') focusFromKeyboard = true;
}, true);

/** Is a button/link/summary sitting under a KEYBOARD focus right now?
 *
 *  This handler is on `window` and `inField` never named BUTTON, so Enter and
 *  Space were `preventDefault`ed out from under every button in the app: Tab to
 *  *Defer*, press Enter, and the point was SAVED instead. Every button was
 *  reachable by Tab and none of them was pressable.
 *
 *  The modality test is what keeps that fix from costing anything the other
 *  way: a mouse user who has just clicked *Defer* must not find that their next
 *  Enter re-presses it rather than saving.
 */
function keyOwnedByControl() {
  if (!focusFromKeyboard) return false;
  const t = document.activeElement;
  if (!t || t === document.body || t.disabled) return false;
  if (!t.matches || !t.matches('button, summary, a[href], [role="button"]'))
    return false;
  // A control hidden out from under the focus still holds `activeElement` -- the
  // identity gate's Start button does exactly this -- and must not keep the key.
  return !!(t.offsetWidth || t.offsetHeight || t.getClientRects().length);
}

// Hold space to flicker the swipe to the B side. Blink comparison is the oldest
// change-detection instrument there is and it beats a static divider for
// spotting a new building or a cleared field — the divider tells you the two
// dates differ somewhere, the flicker tells you where.
let flickerSaved = null;
function flickerOn() {
  if (!SCHEME.two || !EVIDENCE.wayback) return;
  // Pressing space and having nothing happen reads as a broken key. If the
  // swipe is not up yet, this is a request for it.
  if (!wbCmp.on) {
    const box = $('wb-compare');
    if (!box.disabled && !box.checked) {
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    }
    return;
  }
  if (!wbCmp.setX || flickerSaved !== null) return;
  flickerSaved = wbCmp.f;
  wbCmp.setX(0);
}
function flickerOff() {
  if (flickerSaved === null || !wbCmp.setX) return;
  wbCmp.setX($('map').clientWidth * flickerSaved);
  flickerSaved = null;
}

function initKeys() {
  window.addEventListener('keydown', e => {
    // The chip lightbox owns ←/→/Esc while it is up. Point navigation is on the
    // same two keys, and stepping to the next point while looking at an
    // enlarged 2019 chip is not what anybody meant.
    //
    // Esc used to be handled ABOVE this block and `return`ed, so it never
    // reached it: the close button advertised `title="Esc"` and Esc did not
    // close the lightbox. It also called `hideLoading()` unconditionally, which
    // dismissed the identity gate -- and a dismissed gate puts the app straight
    // back into the after-the-fact nag the gate replaced.
    if (lightboxOpen()) {
      if (e.key === 'Escape')     { e.preventDefault(); closeLightbox(); return; }
      // A manual step stops the film, for the same reason the buttons do.
      if (e.key === 'ArrowLeft')  { e.preventDefault(); lbPause(); lbStep(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); lbPause(); lbStep(1); return; }
      // Space is play/pause in every film there has ever been, and it wins
      // over activating the focused button here: Esc closes, Enter still
      // activates, and the lightbox exists to be flicked through.
      if (e.key === ' ' || e.key === 'p' || e.key === 'P') {
        e.preventDefault(); lbTogglePlay(); return;
      }
      return;
    }
    if (e.key === 'Escape') {
      if (document.activeElement) document.activeElement.blur();
      if (!loadingBlocks()) hideLoading();
      return;
    }
    // Any other dialog owns the keyboard too. A click beside its button moves the
    // focus to the page, and the keys then answered the sample hidden behind it.
    if ($('loading').style.display !== 'none') return;
    if (inField(e)) {
      // Enter still saves from the notes box; everything else is typing.
      if (e.key === 'Enter' && e.target.id === 'notes' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault(); saveCurrent();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Enter and Space belong to whatever the keyboard is focused on, if
    // anything. Everything else stays an app-wide hotkey.
    if ((e.key === 'Enter' || e.key === ' ') && keyOwnedByControl()) return;
    const k = e.key.toLowerCase();
    const c18 = CLASSES.find(c => c.k.toLowerCase() === k);
    const c24 = SCHEME.two && CLASSES.find(c => c.k2.toLowerCase() === k);
    const fl  = FLAGS.find(f => f.k.toLowerCase() === k);
    if (c18)                       { e.preventDefault(); pick(SCHEME.first.slug, c18.key); }
    else if (c24)                  { e.preventDefault(); pick(SCHEME.last.slug, c24.key); }
    else if (fl)                   { e.preventDefault(); toggleFlag(fl.key); }
    else if ('123'.includes(k))    { e.preventDefault(); setConf(Number(k)); }
    else if (e.key === 'Enter')    { e.preventDefault(); saveCurrent(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); goTo(S.i + 1); }
    else if (e.key === 'ArrowLeft')  { e.preventDefault(); goTo(S.i - 1); }
    else if (e.key === 'Backspace')  { e.preventDefault(); goBack(); }
    else if (e.key === ' ')        { e.preventDefault(); flickerOn(); }
  });
  window.addEventListener('keyup', e => {
    if (e.key === ' ') flickerOff();
  });
  window.addEventListener('blur', flickerOff);
}

// Only these two start open. The stack used to run the full height of the map
// with every card expanded -- 97% of it on a 1366x768 laptop -- which left the
// interpreter looking at the imagery through a letterbox.
const CARDS_OPEN_BY_DEFAULT = new Set(['b-batch', 'b-wayback']);

function setCard(id, open) {
  const body = $(id);
  const head = document.querySelector('[data-toggle="' + id + '"]');
  body.style.display = open ? '' : 'none';
  head.querySelector('.caret').textContent = open ? '▾' : '▸';
  head.setAttribute('aria-expanded', open ? 'true' : 'false');
  markControlsOpen();
  try { localStorage.setItem('recover-labels:card:' + id, open ? '1' : '0'); }
  catch (e) { /* private mode */ }
}

/** The filmstrip makes room for the Map controls only while a card is open. */
function markControlsOpen() {
  document.body.classList.toggle('controls-open',
    [...document.querySelectorAll('[data-toggle]')]
      .some(h => $(h.dataset.toggle).style.display !== 'none'));
}

function initChrome() {
  markControlsOpen();
  document.querySelectorAll('[data-toggle]').forEach(h => {
    const id = h.dataset.toggle;
    const saved = localStorage.getItem('recover-labels:card:' + id);
    setCard(id, saved === null ? CARDS_OPEN_BY_DEFAULT.has(id) : saved === '1');
    h.addEventListener('click', () =>
      setCard(id, $(id).style.display === 'none'));
  });
  $('btn-cards').addEventListener('click', () => {
    const ids = [...document.querySelectorAll('[data-toggle]')]
      .map(h => h.dataset.toggle);
    const anyOpen = ids.some(id => $(id).style.display !== 'none');
    ids.forEach(id => setCard(id, !anyOpen));
    $('btn-cards').textContent = anyOpen ? '⌄ Show' : '⌃ Hide';
  });

  // ── light / dark chrome ───────────────────────────────────────────────────
  // The attribute is set in the head, before first paint; this only keeps the
  // button in step with it and writes the choice down. `delete` rather than
  // data-theme="light" so the light theme is the bare `:root` block and there
  // is exactly one place a light value can be written.
  const applyTheme = t => {
    if (t === 'dark') document.documentElement.dataset.theme = 'dark';
    else delete document.documentElement.dataset.theme;
    $('btn-theme').textContent = t === 'dark' ? '☀ Light' : '☾ Dark';
    $('btn-theme').setAttribute('aria-pressed', t === 'dark' ? 'true' : 'false');
  };
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  $('btn-theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem('recover-labels:theme', next); }
    catch (e) { /* private mode: the choice lasts the session */ }
  });

  // ── panel resize ──────────────────────────────────────────────────────────
  // `map.resize()` and a localStorage write on every pointermove is a full
  // MapLibre reflow per mouse sample. The resize is throttled to a frame and the
  // width is persisted once, on release.
  //
  // THE WIDTH IS A FRACTION OF THE WINDOW, NOT A NUMBER OF PIXELS.
  //
  // It was a flat 430 px default with a flat [320, 680] drag clamp, and a
  // stored width restored verbatim. That is three separate ways to be wrong
  // about the screen it is opened on:
  //
  //   * 430 px is a third of a 1280 laptop lid and an eighth of a 4K desktop —
  //     the same panel is cramped on one and lost on the other;
  //   * a width dragged out to 680 on a large monitor comes back on a 1366 px
  //     laptop and takes HALF the window, leaving the map — the instrument —
  //     as the smaller half, and squeezing the chip lightbox with it (it is
  //     positioned off `--panel-w`);
  //   * nothing re-ran on `resize`, so the same thing happened when a window
  //     was simply made smaller, or a laptop undocked from its second screen.
  //
  // So: bounds derived from the viewport, a preferred width at 32% of it, and
  // the stored preference CLAMPED to what the current window can afford rather
  // than overwritten — undocking must not lose the width chosen for the dock.
  const grip = $('panel-grip');

  /** What this window can afford to give the panel.
   *
   *  The map is the instrument and the panel is the form beside it, so the
   *  panel never takes more than 46% however wide the screen. 320 px is the
   *  floor the two three-button class rows need, and it yields below ~700 px
   *  of window because a form that cannot be reached at all is worse than a
   *  cramped one. */
  function panelBounds() {
    const vw = window.innerWidth;
    const max = Math.max(260, Math.min(680, Math.round(vw * 0.46)));
    const min = Math.min(320, max);
    const pref = Math.max(min, Math.min(max, Math.round(vw * 0.32)));
    return { min, max, pref };
  }

  function clampPanel(w) {
    const b = panelBounds();
    return Math.max(b.min, Math.min(b.max, Math.round(w)));
  }

  /** Put a width on screen. `remember` is false for a re-clamp: the number the
   *  interpreter dragged stays stored, so a window made small and then large
   *  again comes back to the width they chose rather than to the squeezed one. */
  function setPanelWidth(w, remember) {
    const px = clampPanel(w);
    document.documentElement.style.setProperty('--panel-w', px + 'px');
    if (remember) {
      try { localStorage.setItem('recover-labels:panel-w', String(px)); }
      catch (e) { /* private mode: the choice lasts the session */ }
    }
    return px;
  }

  function relayoutForPanel() {
    applyMapPad();
    if (map) map.resize();
    // Only if it is on screen. `showCompare(true)` resizes it on the way in,
    // so a hidden map does not need to track the panel width.
    if (wbCmp.map && wbCmp.on) wbCmp.map.resize();
  }

  let dragging = false, pendingW = null, raf = 0;
  grip.addEventListener('pointerdown', e => {
    dragging = true; grip.setPointerCapture(e.pointerId); e.preventDefault();
  });
  window.addEventListener('pointermove', e => {
    if (!dragging) return;
    pendingW = setPanelWidth(window.innerWidth - e.clientX - 12, false);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; relayoutForPanel(); });
  });
  window.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    if (pendingW != null) { setPanelWidth(pendingW, true); pendingW = null; }
  });
  //: A width nobody can find their way back from is a width they will not try.
  grip.addEventListener('dblclick', () => {
    setPanelWidth(panelBounds().pref, true);
    relayoutForPanel();
  });
  grip.title = 'Drag to resize the panel · double-click to fit this screen';

  const saved = Number(localStorage.getItem('recover-labels:panel-w'));
  // Clamped, not trusted: see above. With nothing stored, the preferred width
  // is a share of THIS screen rather than the same 430 px everywhere.
  setPanelWidth(saved > 0 ? saved : panelBounds().pref, false);
  // Re-clamp whenever the window changes shape. Debounced to a frame: a
  // pointer-driven window resize fires this continuously, and each one is a
  // MapLibre reflow.
  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      const want = Number(localStorage.getItem('recover-labels:panel-w'))
                || panelBounds().pref;
      setPanelWidth(want, false);
      relayoutForPanel();
    });
  });
  // The map may already be up by the time a stored width is restored.
  applyMapPad();

  // ── who is labelling ──────────────────────────────────────────────────────
  Expert.restore();
  renderIdentity();
  $('who').addEventListener('change', e => {
    const v = e.target.value;
    if (v === '__other') {
      const other = $('who-other');
      other.style.display = '';
      other.focus();
      return;
    }
    if (!v) { renderIdentity(); return; }
    confirmSwitch(() => switchExpert(v));
  });
  $('who-other').addEventListener('change', e => {
    const name = e.target.value.trim();
    if (!name) { renderIdentity(); return; }
    confirmSwitch(() => switchExpert(slugExpert(name), name));
  });
  $('who-other').addEventListener('keydown', e => {
    if (e.key === 'Enter') e.target.blur();
  });
  $('who-switch').addEventListener('click', () => {
    // The lock is on the dropdown, not on the person. Switching is allowed and
    // opens a separate workspace; it just cannot happen by mis-click.
    $('who').disabled = false;
    $('who').focus();
    $('who-switch').style.display = 'none';
  });

  $('btn-save').addEventListener('click', () => saveCurrent());
  $('btn-skip').addEventListener('click', () => deferCurrent());
  $('btn-export').addEventListener('click', () => {
    const n = Object.keys(S.labels).length;
    exportBatch();
    // On a browser set to save without asking, the whole interaction was
    // invisible. Same toast the save path already uses.
    toast('Exported <b>' + n + '</b> label' + (n === 1 ? '' : 's'));
  });
  $('btn-help').addEventListener('click', () => showIntro(null));
  $('btn-sync').addEventListener('click', () => { syncBackoff = 2000; syncNow(); });
  $('pill-sync').addEventListener('click', explainSync);
  $('pill-sync').title = 'Open sync status and retry options';
  $('q-mine').addEventListener('click', () => setQueue('mine'));
  $('q-second').addEventListener('click', () => setQueue('second'));
  $('batch-load').addEventListener('click', async () => {
    const f = $('batch-select').value;
    if (!f) return;
    try { await loadBatchFromUrl(resolveBatch(f)); }
    catch (err) { setLoading('Could not load that batch', esc(err.message)); }
  });
  $('skip-others').addEventListener('change', () => { buildStrip(); renderQueues(); });

  // Unsent work must not leave silently.
  window.addEventListener('beforeunload', e => {
    if (Outbox.size() && CFG.sheetUrl) { e.preventDefault(); e.returnValue = ''; }
  });
}

/** Switching identity mid-session is legitimate and is also how a batch's rows
 *  end up under the wrong name. Confirm it when there is unsent work, which is
 *  the case where getting it wrong costs something. */
function confirmSwitch(go) {
  const held = Outbox.size();
  if (!held) { go(); return; }
  const ok = window.confirm(
    held + ' label' + (held === 1 ? ' has' : 's have') + ' not reached the '
    + 'project database yet.\n\nThe work is safe in this browser and will still '
    + 'be sent under ' + (Expert.name() || 'the current ecologist') + '. Your '
    + 'local view of this batch will change to the selected ecologist\'s '
    + 'workspace.\n\nSwitch ecologist?');
  if (ok) go(); else renderIdentity();
}

/** Defer, not Skip. The old Skip discarded a part-made call and any typed note
 *  with no warning and no way back; the arrow keys did the same. Both now keep
 *  a draft, the strip shows the point as deferred, and the batch is not
 *  complete while any remain. */
function deferCurrent() {
  flushDraft();
  patchStrip(S.i);
  next();
}

function resolveBatch(file) {
  if (/^https?:/.test(file) || file.startsWith('/')) return file;
  const base = CFG.manifest.replace(/[^/]*$/, '');
  return file.includes('/') ? file : base + file;
}

function initDrop() {
  const stop = e => { e.preventDefault(); e.stopPropagation(); };
  ['dragenter', 'dragover'].forEach(t => window.addEventListener(t, e => {
    stop(e); document.body.classList.add('dragging');
  }));
  ['dragleave', 'drop'].forEach(t => window.addEventListener(t, e => {
    stop(e); if (t === 'dragleave' && e.relatedTarget) return;
    document.body.classList.remove('dragging');
  }));
  window.addEventListener('drop', async e => {
    const f = e.dataTransfer.files[0];
    if (!f) return;
    try {
      const text = await f.text();
      // A labels export RESTORES; anything else is a batch and REPLACES. The
      // two files look similar and mean opposite things, so the branch is on
      // the content, not on what the user meant -- see isAnswerColumn.
      const campaign = CampaignFile.parse(text);
      if (campaign) {
        if (!await CampaignFile.accept(campaign)) return;
        location.href = 'open.html?file=' + campaign.id;
        return;
      }
      const trimmed = text.trim();
      const rows = trimmed.startsWith('{') || trimmed.startsWith('[')
        ? null : parseCSV(trimmed);
      if (rows && looksLikeLabels(rows)) { importLabelsAndReport(rows, f.name); return; }
      const batch = parseBatch(text, f.name);
      // A file has no address. Left set, the previous batch's URL would be
      // shared as this one's link and searched for this one's sprites.
      S.batchUrl = null;
      adoptBatch(batch);
    }
    catch (err) { setLoading('Could not read that file', esc(err.message)); }
  });
}

/** Which batch should open?
 *
 *  It used to be `S.manifest[0]` — the first entry in the file, which for an
 *  expert three rounds in is a batch somebody else finished last month. Resume
 *  the batch that has unfinished points assigned to THIS expert; otherwise show
 *  a picker with their assignments listed first.
 */
/** Is there work here for this person? A batch assigned to nobody in particular
 *  is for everybody: that is what the setup page makes unless told to share. */
function batchIsMine(b, id) { return batchWho(b, id).isMine; }

function pickEntryBatch() {
  const id = Expert.id();
  if (!id || !S.manifest.length) return S.manifest[0] || null;
  // The manifest carries per-batch assignment counts written by
  // build_label_batches.py, so this needs no batch file downloaded.
  const mine = S.manifest.filter(b => batchIsMine(b, id));
  const unfinished = mine.find(b => !batchLooksDone(b));
  return unfinished || mine.find(b => !batchClosed(b)) || mine[0] || null;
}

/** A batch the campaign has closed (`completed: true` in the manifest). The
 *  same for every reader in every browser: the round is finished whether or not
 *  this browser ever held its labels, and nobody is routed back into it. */
function batchClosed(entry) { return !!(entry && entry.completed); }

/** The manifest entry for the batch on screen, if it came from the manifest. */
function currentEntry() {
  return S.batch && S.manifest.find(b => b.batch_id === S.batch.batch_id) || null;
}

/** Cheap local read of whether this expert has finished a manifest entry:
 *  the labels for it are in this browser under their namespace. */
function batchLooksDone(entry) {
  if (batchClosed(entry)) return true;
  try {
    const raw = localStorage.getItem(
      LS.key(entry.batch_id));
    if (!raw) return false;
    const recs = Object.values(JSON.parse(raw));
    const want = (entry.assigned && entry.assigned[Expert.id()]) || entry.n || 0;
    return want > 0 && recs.length >= want && !recs.some(auditRecOwes);
  } catch (e) { return false; }
}

/** Done, for the batch on screen from memory (localStorage lags a save by an
 *  idle tick) and for any other from this browser's copy. */
function batchIsDone(entry) {
  if (batchClosed(entry)) return true;
  if (S.batch && entry.batch_id === S.batch.batch_id) return !!S.batchComplete;
  return batchLooksDone(entry);
}

/** A stored audit row whose call matches nothing on file and has no reason.
 *  Read off the row alone (`assigned` is stamped on every audit save), so it
 *  works for a batch that is not open. */
function auditRecOwes(rec) {
  if (!rec || !rec.assigned || !rec.blind_transition) return false;
  return !String(rec.assigned).split('|').includes(auditCall(rec))
    && !rec.mismatch_reason;
}

/** The picker, when there is nothing obvious to resume. Assignments first,
 *  everything else greyed but still reachable — a batch nobody is assigned is
 *  still a batch somebody may need to open. */
function showBatchPicker(reason) {
  const id = Expert.id();
  const row = b => {
    const w = batchWho(b, id);
    const mine = w.isMine;
    const kind = channelLabel(b);
    return '<button class="pick' + (mine ? '' : ' dim')
      + '" data-act="batch" data-arg="' + esc(b.file) + '">'
      + '<b>' + esc(b.batch_id || b.file) + '</b>'
      + (batchClosed(b) || (mine && batchIsDone(b))
         ? ' <span class="badge-done">\u2713 completed</span>' : '')
      + ((w.mine || b.n) ? ' · ' + (w.mine || b.n) + ' samples' : '')
      + (kind ? ' · ' + esc(kind) : '')
      + (mine ? ' · <span style="color:var(--accent)">'
                + (w.everyone ? 'for everyone' : 'for you'
                   + (w.others ? ' (with ' + esc(w.others) + ')' : '')) + '</span>'
              : ' · ' + (w.names ? 'for ' + esc(w.names) : 'not assigned to you'))
      + '</button>';
  };
  const sorted = S.manifest.slice().sort((a, b) => {
    return Number(batchIsMine(b, id)) - Number(batchIsMine(a, id));
  });
  setLoading('Select a batch', '<div class="sub left"><p>' + esc(reason || '')
    + '</p></div>' + sorted.map(row).join('')
    + '<div class="go-row"><button class="go secondary" '
    + 'data-act="close">Continue anyway</button></div>');
}

async function openBatchFile(file) {
  try { await loadBatchFromUrl(resolveBatch(file)); }
  catch (err) { setLoading('Could not load that batch', esc(err.message)); }
}

async function boot() {
  if (window.PLOTCALL_LEAVING) return;      // the campaign is a map one: settings.js `toItsPage`
  // A plotcall.yaml that is present but wrong stops here, before a single
  // label can be made on a legend nobody configured. See js/settings.js.
  const cfgErrors = window.LABEL_APP_CONFIG_ERRORS || [];
  if (cfgErrors.length) {
    setLoadingGate('The campaign configuration has errors',
      '<div class="sub left"><p>Fix these in <code>plotcall.yaml</code>, or in the '
      + 'link that was opened, and reload. Nothing has been labelled or sent.</p><ul>'
      + cfgErrors.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>');
    return;
  }
  if (CFG.title) document.title = CFG.title;
  const h1 = document.querySelector('header h1, h1');
  if (h1 && (CFG.heading || CFG.title)) h1.textContent = CFG.heading || CFG.title;
  applyClassColours();
  if (CFG.demo) {
    $('demo-note').style.display = '';
    document.body.classList.add('demo');
  }
  if (CFG.localServer || CFG.demo) $('setup-link').style.display = '';
  $('c-wayback').style.display = EVIDENCE.wayback ? '' : 'none';
  $('c-ee').style.display = USES_EE || USER_LAYERS.length ? '' : 'none';
  buildChoices();
  initChrome();
  initLoadingActions();
  initKeys();
  initDrop();
  initEE();
  initLightbox();
  // The pill starts at what it actually knows, which before the ping is
  // nothing. `syncPing` is not awaited — the app must not wait on the sheet.
  syncState(CFG.sheetUrl ? 'connecting' : 'local');
  syncPing();

  const q = new URLSearchParams(location.search);
  await loadManifest();
  const direct = q.get('batch');
  try {
    if (direct) await loadBatchFromUrl(resolveBatch(direct));
    else if (S.manifest.length) {
      const entry = pickEntryBatch();
      if (entry) await loadBatchFromUrl(resolveBatch(entry.file));
      else { showBatchPicker('No unfinished batch is currently assigned to you.'); }
    }
    else throw new Error('no manifest');
  } catch (err) {
    setLoading('No batch loaded', 'Select one from the <b>Batch</b> card, or drop a '
      + '<code>.json</code> / <code>.csv</code> / <code>.geojson</code> file on '
      + 'this window. A project coordinator can also provide a direct batch link.'
      + '<br><br><span style="color:var(--muted)">' + esc(err.message) + '</span>'
      + '<div class="go-row"><button class="go secondary" '
      + 'data-act="close">Continue anyway</button></div>');
  }
  if (Outbox.size()) queueSync();
  // The README calls the swipe "the instrument" and it stalled on first use each
  // session while a global release index came down. Warm it while nobody is
  // waiting.
  if (EVIDENCE.wayback) idle(() => { if (wb.warm) wb.warm(); });
}

setLoading('Starting…', 'Loading the basemap.');
buildMap();
boot();
// Backstop: if the basemap style never fires `load` (blocked tiles, no network)
// boot() never runs, and a permanent spinner hides a usable map underneath.
setTimeout(() => {
  // Fire only if boot genuinely never got anywhere. Testing the message text
  // alone was wrong: hideLoading() leaves the text in place, so a batch that
  // loaded normally (and carried no `instructions` to overwrite it) had this
  // slap an overlay back over a working app fifteen seconds in.
  const showing = $('loading').style.display !== 'none';
  if (!S.batch && showing && $('loading-msg').textContent === 'Starting…') {
    setLoading('Still starting',
      'The batch list has not loaded. Check network access, select a batch '
      + 'from the <b>Batch</b> card, or drop a batch file on this window.'
      + '<div class="go-row"><button class="go secondary" '
      + 'data-act="close">Continue anyway</button></div>');
  }
}, 15000);
