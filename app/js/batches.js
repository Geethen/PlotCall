// Reading a batch: the manifest, JSON and CSV batches, and opening one.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
