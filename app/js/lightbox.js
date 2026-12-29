// One year's image enlarged, stepped through and played.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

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
