// What stays hidden until the reader has saved. Changing this file can change
// what a label means: see "Rules that protect the labels" in CONTRIBUTING.md.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
