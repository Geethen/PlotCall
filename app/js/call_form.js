// The panel a reader answers in: classes, flags, drafts and saving.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
