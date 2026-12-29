// Opening a sample, and addresses that lead back to it.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ── the view is addressable ─────────────────────────────────────────────────
// A two-expert campaign settles disagreements by one person looking at what
// the other looked at, and until now the only thing this app could hand over
// was a batch. `?point=p0042&scheme=NIR/SWIR1/RED&w=640` opens the point, on
// the same imagery, under the same stretch — which is the difference between
// "we disagree about that point" and "we disagree about the legend".
//
// `batch` is written too. It used to be carried only if the interpreter had
// ARRIVED with one, and most arrive through the manifest -- so the link they
// sent named a point and no batch, and the reader who opened it got their own
// entry batch and a point it does not carry. A dropped file has no address, so
// the link then names none (the drop handler clears `S.batchUrl` for this).
//
// Everything else in the query string is left exactly as it was: `campaign`
// and the Earth Engine settings are read at boot and a rewrite that dropped
// them would break the link the interpreter was sent. `expert` is
// deliberately NOT written: the annotation key is `(campaign, batch_id,
// point_id, expert_id)`, and an id that arrives from a pasted URL is an id
// somebody else chose.
function syncDeepLink() {
  if (!window.history || !history.replaceState) return;
  const q = new URLSearchParams(location.search);
  const p = S.points[S.i];
  if (p) q.set('point', p.id); else q.delete('point');
  q.delete('expert');
  q.delete('expert_id');
  const src = deepLinkBatch();
  if (src) q.set('batch', src); else if (S.batch) q.delete('batch');
  q.set('scheme', chipVis.combo);
  q.set('w', String(chipVis.w));
  try { history.replaceState(null, '', location.pathname + '?' + q.toString()); }
  catch (e) { /* file:// in some browsers refuses; the app still works */ }
}

/** How a link should name the batch on screen, or null if it has no address:
 *  the bare file name when it sits beside the manifest (what `resolveBatch`
 *  expands), otherwise the URL it was fetched from. */
function deepLinkBatch() {
  if (!S.batch || !S.batchUrl) return null;
  const file = S.batchUrl.split('?')[0].split('/').pop();
  const base = CFG.manifest.replace(/[^/]*$/, '');
  return S.batchUrl === base + file ? file : S.batchUrl;
}

/** Put the link to this point, as the address bar has it, on the clipboard --
 *  the thing a labeller sends when they want a second opinion. */
async function copyPointLink(a) {
  if (a.textContent === 'Link copied') return;
  syncDeepLink();
  const url = location.href;
  try { await navigator.clipboard.writeText(url); a.textContent = 'Link copied'; }
  catch (e) { window.prompt('Copy this link:', url); return; }
  setTimeout(() => { a.textContent = 'Copy link'; }, 1500);
}

/** The point a link named, or -1. Matched on `id`, never on index: a batch is
 *  re-cut between rounds and position is not identity. */
function deepLinkPoint() {
  const want = new URLSearchParams(location.search).get('point');
  if (!want) return -1;
  return S.points.findIndex(p => String(p.id) === String(want));
}

function goTo(i) {
  if (!S.points.length) return;
  const t0 = Date.now();
  flushDraft();                       // the point being left keeps its draft
  S.i = Math.max(0, Math.min(S.points.length - 1, i));
  const p = S.points[S.i];
  S.tStart = Date.now();
  S.awayMs = 0;
  S.hiddenAt = document.hidden ? Date.now() : 0;
  if (S.history[S.history.length - 1] !== S.i) S.history.push(S.i);
  if (S.history.length > 200) S.history.shift();

  $('pt-id').textContent = p.id;
  renderChannelBadge(p);

  $('pt-coords').innerHTML =
    p.lat.toFixed(5) + ', ' + p.lon.toFixed(5)
    + ' <a href="' + googleEarthUrl(p.lat, p.lon) + '" target="_blank" '
    + 'rel="noopener" title="Google Earth, for the oblique and historical views '
    + 'not available in the in-app Wayback view">Google Earth</a>'
    + ' <a href="' + waybackSiteUrl(p.lat, p.lon) + '" target="_blank" '
    + 'rel="noopener" title="Open this sample in the official Esri Wayback site">Wayback</a>'
    + ' <a href="' + explorerUrl(p.lat, p.lon) + '" target="_blank" rel="noopener" '
    + 'title="EO Time Series Explorer — Sentinel-2 scenes for this sample as '
    + 'a chip series and an index plot, opened on the scheme and index you are '
    + 'using here. No sign-in required.">Time-series explorer</a>'
    + ' <a href="#" id="pt-share" title="Copy a link that opens this exact '
    + 'sample, on the same filmstrip scheme and width, for whoever you are '
    + 'asking. It does not carry your expert id.">Copy link</a>';
  $('pt-share').onclick = e => { e.preventDefault(); copyPointLink(e.currentTarget); };

  syncDeepLink();

  renderMeta(p);
  renderModelHint(p);
  renderOthers(p);
  renderSecondBanner(p);
  renderCalibration(p);
  renderEvidence(p);

  const rec = S.labels[p.id];
  if (rec) loadForm(rec);
  else if (S.drafts[p.id]) loadDraft(S.drafts[p.id]);
  else clearForm();

  flyToPoint(p);
  eeOnPointChange(p);        // the overlay is minted per point, not per globe
  buildStrip();
  updateProgress();
  perfMark('pointReady', Date.now() - t0);
  prefetchAhead();
}
