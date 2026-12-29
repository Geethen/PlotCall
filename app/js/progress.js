// The strip of samples, the queue buttons and the counts.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
