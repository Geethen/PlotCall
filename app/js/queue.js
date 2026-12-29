// Which samples a reader gets, in what order, and moving between them.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ── the two queues ──────────────────────────────────────────────────────────
// Assignments come from the batch file, so both queues are correct with no
// network at all. The `labelled` cross-check is advisory on top of it: two
// experts opening a batch offline used to both see every point as available.
//
//   mine    the points this expert owns
//   second  the deliberate overlap — points the batch asks two people to read.
//           NOT "already called by somebody else": nothing here knows that, and
//           the UI must not imply it. See renderQueues().
//   all     everything, for a batch with no assignments in it
function assignedTo(point, id) {
  if (!point.primary_expert && !point.required_readers) return null;
  const readers = point.required_readers
    || (point.primary_expert ? [point.primary_expert] : []);
  return readers.indexOf(id) >= 0;
}

/** Does this batch put every point in front of every expert it names?
 *
 *  Cached on `S` by adoptBatch rather than recomputed: queueOf is called once
 *  per point by several whole-batch loops, and this walks every point.
 */
function isFullOverlap(batch, points) {
  const experts = (batch && batch.experts) || [];
  if (experts.length < 2 || !points.length) return false;
  return points.every(p => {
    const readers = p.required_readers || [];
    return experts.every(e => readers.indexOf(e) >= 0);
  });
}

/** Which queue does this point belong to for the current expert? */
function queueOf(point) {
  const id = Expert.id();
  const mine = assignedTo(point, id);
  if (mine === null) return 'all';                    // batch carries no assignments
  if (!mine) return null;                             // not mine at all
  // At 100% overlap, "primary" and "overlap" is a distinction with no content:
  // every point is read by everybody. Keeping the split would send an expert
  // through an arbitrary half of the batch and then announce that their primary
  // samples were done with half of it still to go -- and `primary_expert` is
  // still round-robin in the file, so which half is arbitrary in the literal
  // sense. One queue, in this expert's own order.
  if (S.fullOverlap) return 'mine';
  return point.primary_expert === id ? 'mine' : 'second';
}

// ── the order each expert walks the batch in ────────────────────────────────
// At 100% overlap both experts read every point, and the file has one order.
// Two people walking one list in one sequence share more than the points: they
// meet the same run of ambiguous cases at the same depth into a session, so
// fatigue, drift, and a hard call anchored by the one before it land on both
// readings OF THE SAME POINT. That is correlated error, and correlated error is
// exactly what an agreement number cannot see -- it makes two readers look more
// alike than they are, which is the one thing the overlap exists to measure.
//
// So each expert gets their own permutation. It is DERIVED, never stored: a
// pure function of (campaign, batch, expert), so the same person gets the same
// order after a reload, on another machine, and six weeks from now. An order
// that reshuffled itself between sessions would be worse than the shared one it
// replaces -- the progress strip is a place, and it would stop being one.
//
// Only the walk order moves. Everything downstream keys on `p.id` -- the
// sprites, the dense sidecar, the sheet row, `?point=` -- so a link still opens
// a colleague on the same point, at whatever position it holds for them.
//
// ONLY A FULLY-OVERLAPPED BATCH IS REORDERED, and that limit is the argument
// rather than caution: correlated error is only a risk on points two people
// both read, and a batch file's order is not arbitrary -- for an acquisition
// channel it is the RANKING. Reshuffling a split batch would throw the ranking
// away to decorrelate the 5% of it that is double-read, which is the trade
// backwards. At 100% overlap the ranking costs nothing to lose: every point is
// read by everybody, so none of them is a point that might not be reached.

/** FNV-1a over a string, to a 32-bit seed. */
function seedFrom(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: small, seedable, and far better than enough to shuffle 100. */
function rngFrom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The points in the order THIS expert walks them. With nobody selected, the
 *  file's order untouched -- an unidentified reader is not a reader yet. */
function orderedForExpert(points, batchId, expertId) {
  const id = expertId === undefined ? Expert.id() : expertId;
  if (!id || points.length < 2) return points.slice();
  const rand = rngFrom(seedFrom(
    (CFG.campaign || '') + '\u0000' + (batchId || '') + '\u0000' + id));
  const out = points.slice();
  for (let i = out.length - 1; i > 0; i--) {          // Fisher-Yates
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

/** Is this point still worth my time, in the queue I am working? */
function outstanding(point, queue) {
  if (S.labels[point.id]) return false;               // I did it
  const want0 = queue || S.queue;
  // Deferring is "come back to this one", not "show it to me again in four
  // seconds". A deferred point leaves the Enter path and returns as the
  // end-of-batch deferred queue, which is what makes the batch not complete.
  if (S.drafts[point.id] && want0 !== 'deferred') return false;
  const q = queueOf(point);
  if (q === null) return false;                       // assigned to somebody else
  const want = want0;
  if (want !== 'all' && q !== 'all' && q !== want) return false;
  // The debug override, behind the setup disclosure. The batch file is the
  // authority; this only exists for a batch that was cut without assignments.
  if (q === 'all' && $('skip-others').checked && S.others[point.id]) return false;
  return true;
}

function firstOutstanding() {
  let i = S.points.findIndex(p => outstanding(p));
  if (i < 0 && S.queue === 'mine') {
    // Nothing of mine left: fall through to the overlap queue rather than
    // parking on point 1 of a finished batch.
    i = S.points.findIndex(p => outstanding(p, 'second'));
    if (i >= 0) S.queue = 'second';
  }
  return i >= 0 ? i : 0;
}

function next() {
  // Advance to the next *outstanding* point, so a resumed batch does not walk
  // back over finished work; fall through to plain +1 once none are left.
  let j = -1;
  for (let k = S.i + 1; k < S.points.length; k++)
    if (outstanding(S.points[k])) { j = k; break; }
  if (j < 0)
    for (let k = 0; k < S.i; k++)
      if (outstanding(S.points[k])) { j = k; break; }
  // Nothing outstanding anywhere. It used to shuffle forward one index instead,
  // which meant a batch whose last few points were deferred or held by somebody
  // else simply never announced anything.
  if (j < 0) { announceDone(); return; }
  goTo(j);
}

/** Step back through the points actually visited, not through the index.
 *  After a mis-keyed save the point you want is the one you just left, and on a
 *  batch where Enter jumps over completed work that is rarely `S.i - 1`. */
function goBack() {
  S.history.pop();                       // the current point
  const previous = S.history.pop();      // the one before it
  if (previous === undefined) return;
  goTo(previous);
}
