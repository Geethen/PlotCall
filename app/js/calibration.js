// Calibration and label audits: scoring, reasons, and the end of a batch.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
