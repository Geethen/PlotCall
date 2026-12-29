// Labels to a file, and an exported file back in.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
