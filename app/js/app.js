// Keyboard, page controls and the batch picker, then the start of the app.
// Loaded last: the final lines run it.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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

// js/boot.js has said so on the page if a file is missing.
if (!MISSING_FILES.length) {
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
}
