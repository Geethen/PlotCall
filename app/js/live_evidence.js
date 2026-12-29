// @ts-check
// The spectral profile and annual series, read from Earth Engine as each sample
// opens, for a batch nobody baked.
//
// Baking (src/plotcall/build_batch_evidence.py) is still the better way to run a round:
// it is instant and needs no account in the browser. But it takes a Python Earth
// Engine setup and ~35 minutes per 100 points BEFORE the first look, and without
// it the panel used to be empty. This gives a new campaign its evidence from the
// points file alone.
//
// Same recipe as the bake: `s2Chip`'s growing-season median, at the 10 m pixel.
// It writes the same shape as `point.evidence.t`, so the charts cannot tell.
//
// A CLASSIC SCRIPT, loaded before core.js; everything below runs after it.

const liveTimelines = new Map();     // chipScope(p) -> timeline

function liveTimeline(p) {
  return (p && liveTimelines.get(chipScope(p))) || null;
}

/** Start reading this sample's years, unless they are baked or already asked for. */
function ensureLiveTimeline(p) {
  if (!p || !EE.ready || (p.evidence && p.evidence.t)) return;
  const scope = chipScope(p);
  // One with failures is read again on the next visit, but stays on screen until
  // then: eight good years are not thrown away for the ninth.
  const held = liveTimelines.get(scope);
  if (held && (held.pending || !held.failed)) return;
  // A schema with no timeline for this one point is a bake that found nothing.
  const years = evYears();
  if (!years.length) return;
  const blank = () => years.map(() => null);
  const t = { live: true, pending: years.length, failed: 0,
              bands: Object.fromEntries(SPEC_BANDS.map(b => [b.key, blank()])),
              ndvi: blank(), ndmi: blank(), nbr: blank() };
  liveTimelines.set(scope, t);
  if (liveTimelines.size > 300) liveTimelines.delete(liveTimelines.keys().next().value);

  const nd = (a, b) => (a == null || b == null || a + b === 0) ? null : (a - b) / (a + b);
  const pt = ee.Geometry.Point([p.lon, p.lat]);
  const box = pt.buffer(400).bounds();
  years.forEach((year, i) => {
    let ask;
    try {
      ask = s2Chip(p, year, box, CHIP_SCENE_CAP).reduceRegion({
        reducer: ee.Reducer.first(), geometry: pt, scale: 10,
        // A median has no grid of its own; without this it is read on a lon/lat one.
        crs: 'EPSG:' + utmEpsg(p.lon, p.lat) });
    } catch (err) { settle(null, err); return; }
    ask.evaluate(settle);

    // One answer per year, drawn as it lands: the first line on the profile is
    // worth having while the ninth is still computing.
    function settle(d, failure) {
      t.pending--;
      // An empty year fails with "no bands"; that is a year with no clear
      // scene, not a fault. Anything else is counted and reported.
      if (failure && !/no bands|band pattern|did not match/i.test(String(failure))) t.failed++;
      if (d) {
        for (const b of SPEC_BANDS) t.bands[b.key][i] = d[b.key] == null ? null : d[b.key];
        const v = k => t.bands[k][i];
        t.ndvi[i] = nd(v('B8'), v('B4'));
        t.ndmi[i] = nd(v('B8'), v('B11'));
        t.nbr[i] = nd(v('B8'), v('B12'));
      }
      if (S.points[S.i] !== p) return;
      renderSpectral();
      renderEvidenceChart(p);
    }
  });
}

/** What an empty chart should say while, or after, the live read. */
function liveTimelineNote(p, otherwise) {
  const t = liveTimeline(p);
  if (t && t.pending) return '<span class="ld">…</span> Reading Sentinel-2 from Earth Engine';
  if (t && t.failed) return 'Earth Engine could not answer for this sample. Reopen it to try again.';
  return otherwise;
}
