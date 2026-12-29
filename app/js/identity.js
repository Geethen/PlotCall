// Who is labelling: the opening brief, choosing a reader, switching reader.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
