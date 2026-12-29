// Sending labels to the Sheet or local server, and reading back what it holds.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
