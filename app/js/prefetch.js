// Loading the next samples' imagery ahead of the reader.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ════════════════════════════════════════════════════════════════════════════
// Prefetch
//
// Points are 5 km cells drawn globally, so consecutive points are on different
// continents and there is ZERO incidental tile reuse: every Enter is a cold
// fetch of a basemap, two Wayback releases, their metadata and nine chips. The
// only way that budget is met is by doing it before the interpreter asks.
//
// Everything here is idle-time, cancellable by being ignored, and must never
// take priority over the point on screen.
// ════════════════════════════════════════════════════════════════════════════
const PREFETCH_AHEAD = 2;
const prefetched = new Set();

function nextOutstandingPoints(k) {
  const out = [];
  for (let i = S.i + 1; i < S.points.length && out.length < k; i++)
    if (outstanding(S.points[i])) out.push(S.points[i]);
  return out;
}

function tileXY(lon, lat, z) {
  const n = Math.pow(2, z);
  const x = Math.floor((lon + 180) / 360 * n);
  const r = lat * Math.PI / 180;
  const y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
  return { x, y, z };
}

/** Bare Image() against the tile URL: the browser caches it, and MapLibre will
 *  hit that cache when the point actually opens. No decode cost worth worrying
 *  about at four tiles a point. */
function warmTiles(template, lon, lat, z) {
  const t = tileXY(lon, lat, z);
  const im = new Image();
  im.src = template.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
}

function prefetchAhead() {
  if (!S.batch) return;
  idle(() => {
    const z = Math.round(workZoom || CFG.pointZoom);
    for (const p of nextOutstandingPoints(PREFETCH_AHEAD)) {
      const tag = p.id + '@' + z;
      if (prefetched.has(tag)) continue;
      prefetched.add(tag);
      warmTiles(BASES.esri.tiles[0], p.lon, p.lat, z);
      if (wb.loaded && wb.on) {
        const a = wb.releases[wb.idx], b = wb.releases[wbCmp.idxB];
        if (a) warmTiles(a.tileUrl, p.lon, p.lat, z);
        if (b && wbCmp.on) warmTiles(b.tileUrl, p.lon, p.lat, z);
      }
    }
    // Capture dates for the next few points. This used to ask for the CURRENT
    // point's two releases at the next points, which are rarely the releases
    // the next point snaps to -- the look-ahead walks what the point change
    // will actually ask for.
    wbPrefetchQueue(nextOutstandingPoints(WB_PREFETCH_AHEAD));
    prefetchChips();
  });
}

/** The filmstrip for the next outstanding point or two, IMAGE BYTES INCLUDED.
 *
 *  This is the answer to "the chips are slow", and it is the one that does not
 *  depend on Earth Engine getting faster. A point takes an interpreter tens of
 *  seconds to read; a filmstrip takes Earth Engine about the same. Doing the
 *  second inside the first is free, and by the time Enter is pressed the nine
 *  images are in the browser's cache and the strip paints at once.
 *
 *  It is also the whole of what the DIST-ALERT inspector does, at a smaller
 *  radius. That app computes NOTHING before a click either -- its server's
 *  docstring says so -- and feels instant because `scripts/warm_ts_cache.py`
 *  walked the pixel list through it before the review session. A cold chip
 *  costs what it costs; the only move anyone has is to make the interpreter's
 *  look at a point not be the first one.
 *
 *  It used to mint the URL for two years and stop there -- which bought the
 *  ~2-6 s `getThumbURL` round trip and none of the 5-40 s that the GET of the
 *  URL actually costs, because that GET is what makes Earth Engine compute the
 *  composite. The `new Image()` here is the whole point: it is the request
 *  that does the work, and its result is what the browser cache keeps.
 *
 *  All nine years, not two, because the capped composite made the whole strip
 *  cost about what two uncapped chips used to. */
const prefetchedChips = new Set();

//: THE WHOLE BATCH, not a window, once a bake exists.
//:
//: Warming N points ahead is a live-Earth-Engine compromise: each point costs
//: 5-40 s of somebody else's quota, so you buy only what the interpreter is
//: about to reach. A baked sprite costs one static GET of ~24 KB, and a
//: hundred of them is 2.4 MB — less than a single map tile screenful. So the
//: window is the wrong shape entirely: it never covers stepping BACKWARDS, a
//: point revisited after a `?` flag, or the second expert opening the same
//: batch cold. Fetch all of it, slowly, behind whatever the interpreter is
//: looking at now.
const PREFETCH_LANES = 4;

//: Live Earth Engine keeps the window: it is quota, not bandwidth.
const PREFETCH_AHEAD_LIVE = 6;

let warmQueue = [];
let warmActive = 0;

/** One low-priority static GET at a time per lane, so the warm never competes
 *  with the sprite the interpreter is actually waiting for.
 *
 *  A sprite is warmed as an Image and a sidecar as a fetch, because they are
 *  loaded that way later and only a matching request is served from cache. */
function warmPump() {
  while (warmActive < PREFETCH_LANES && warmQueue.length) {
    const job = warmQueue.shift();
    warmActive++;
    const done = () => { warmActive--; warmPump(); };
    if (job.kind === 'json') {
      fetch(job.url, { priority: 'low' }).then(r => r.text()).then(done, done);
    } else {
      const img = new Image();
      if ('fetchPriority' in img) img.fetchPriority = 'low';
      img.onload = img.onerror = done;
      img.src = job.url;
    }
  }
}

function warmPush(url, kind) {
  if (url) { warmQueue.push({ url: url, kind: kind || 'img' }); warmPump(); }
}

function prefetchChips() {
  const years = evYears();
  if (!EVIDENCE.chips || !years.length) return;
  const baked = !!chipBake();
  if (!baked && !EE.ready) return;

  if (baked) {
    // Current point first, then everything else in reading order.
    const here = S.points[S.i];
    const rest = S.points.filter(p => p !== here);
    for (const p of [here].concat(rest)) {
      if (!p) continue;
      const tag = p.id + '|' + chipVis.combo + '|' + chipVis.w;
      if (prefetchedChips.has(tag)) continue;
      const sprite = chipSpriteUrl(p);
      if (!sprite) continue;              // scheme or width not in this bake
      prefetchedChips.add(tag);
      warmPush(sprite, 'img');
      warmPush(denseUrl(p), 'json');      // free with it: one more static file
    }
    return;
  }

  for (const p of nextOutstandingPoints(PREFETCH_AHEAD_LIVE)) {
    const tag = p.id + '|' + chipVis.combo + '|' + chipVis.w;
    if (prefetchedChips.has(tag)) continue;
    prefetchedChips.add(tag);
    for (const y of years)
      chipUrl(p, y).then(url => { new Image().src = url; }).catch(() => {});
  }
  if (prefetchedChips.size > 400) prefetchedChips.clear();
}
