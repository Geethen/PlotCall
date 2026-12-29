// The map: base imagery, the label cell, links to other viewers, and the rule
// that one imagery source is shown at a time.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ════════════════════════════════════════════════════════════════════════════
// Map
// ════════════════════════════════════════════════════════════════════════════
let map;
const APP_VERSION = '1.3.0';

// "Am I looking at the new one?" is otherwise a question you answer by reading
// a diff. `document.lastModified` is the HTML's own timestamp, so a stale page
// says so in its first console line.
console.info('[label-app] v' + APP_VERSION + ', built ' + document.lastModified);

// All four basemaps live in one style and are toggled by visibility rather than
// by setStyle(). setStyle() drops every layer added afterwards — the Wayback
// raster, the footprint, the EE overlays — and re-adding them on styledata is a
// reliable source of flicker and of lost state.
//: EOX Sentinel-2 cloudless, one annual cloud-free mosaic per year at 10 m.
//: `s2cloudless-YYYY_3857`. 2017-2025 exist; **2016 does not** (404), so the
//: series starts at 2017 -- which is also where the evidence timeline starts.
const EOX_YEARS = [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];

//: 2017 IS THE THIN ONE and is labelled so in the picker. Measured 2026-08-31
//: over the first twelve points of b001: EOX serve a 116-byte blank tile for
//: 2017 at ten of them, against 4-28 KB for 2018 and 2024 at the same tile. It
//: was their first year and the mosaic is partial.
//:
//: It is OFFERED anyway, because where it does exist it is the only 10 m look
//: before the label window opens. But it is named, because a blank basemap that
//: does not say it is blank is the same fault as a layer with no data reading as
//: "no disturbance" (T2.4/T4.3) -- and here it would read as the app being
//: broken. Note also that s2cloudless is LAND-ONLY, so a water point is blank in
//: every year and that is correct rather than missing.
const EOX_PARTIAL_YEAR = 2017;
const EOX = y => ({
  tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-' + y
          + '_3857/default/g/{z}/{y}/{x}.jpg'],
  // 10 m is z14; EOX answers above it but only by upsampling, so cap here and
  // let MapLibre stretch locally rather than paying for tiles carrying no more
  // information than the ones underneath them.
  maxzoom: 14,
  attribution: 'Sentinel-2 cloudless ' + y + ' by <a href="https://s2maps.eu" '
    + 'target="_blank" rel="noopener">EOX</a> (modified Copernicus Sentinel '
    + 'data ' + y + ')'
});

// Carto Positron was here and is gone: it did not draw for the interpreters.
// Note for whoever reconsiders it -- the tile URL answers 200 from outside the
// browser, so the fault is not the path and re-adding it unchanged will not fix
// it. There is no shortage of grey basemaps and this app is not read on one.
const BASES = {
  esri: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
          maxzoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics' },
  osm:  { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          maxzoom: 19, attribution: '&copy; OpenStreetMap contributors' },
};

// EVERY YEAR, not just the two endpoints. Each is Sentinel-2 at 10 m -- the
// model's own sensor and the model's own pixel -- so the basemap can be made to
// show the same ground the labels are about, at the resolution they are for. A
// call made against Wayback is a call about what a 0.5 m aerial survey saw on
// one day; this is what the thing being trained will see.
//
// The whole series rather than 2018/2024 alone because dating a change is a
// separate question from calling its endpoints: stepping the basemap year by
// year is how "when did this happen" gets answered at full map scale, and the
// 88 px filmstrip cannot do that.
for (const y of EOX_YEARS) BASES['s2c' + y] = EOX(y);
//: `basemap: true` layers from plotcall.yaml: a national orthophoto, say.
const USER_BASEMAPS = (CFG.layers || []).filter(l => l.basemap);
for (const l of USER_BASEMAPS)
  BASES[l.key] = { tiles: [tileUrl(l)], maxzoom: l.maxZoom || 19,
                   attribution: esc(l.attribution || l.name) };
const LABEL_TILES = ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'];

// TWO insertion anchors, because one was not enough and the failure was a
// z-order that changed by itself as the interpreter worked.
//
// Wayback and the Earth Engine rasters both used to insert before `labels`,
// and `addLayer(l, beforeId)` puts a layer immediately BELOW `beforeId` --
// which means immediately ABOVE everything already there. So whichever of the
// two was touched last won the top slot, and both orders happen in ordinary
// use: pick an overlay and then turn the archive on and Wayback covers the
// overlay; step to the next point, which re-mints the overlay per point, and a
// 70%-opaque class raster covers the whole cell and the imagery with it. The
// interpreter sees the layer they are labelling from disappear, having changed
// nothing but the point.
//
// **Wayback is a basemap.** It is not an overlay that happens to be imagery --
// it IS the imagery the label is made from, and the Earth Engine layers are
// auxiliary priors drawn on top of it. So it gets a slot of its own directly
// above the basemaps, and the order stops depending on what was clicked when.
//
// `imagery-slot` is an empty, invisible layer that exists only to be that
// address. A hidden layer still holds its place in the style array and is a
// valid `beforeId`, which is the whole trick: nothing has to be moved, and no
// later insertion can get underneath the archive by accident.
//
// Everything the interpreter must see stays above both, which is the bug the
// inspector app hit first: a Wayback flip that hides the marker makes the point
// unlocatable. The vectors are added after `labels` and stay on top of all of
// it.
const ANCHOR_IMAGERY = 'imagery-slot';
const ANCHOR_OVERLAY = 'labels';

// The three overlay geometries, held here rather than read back out of the map.
// Both maps (main and the swipe-compare one) are fed from these: MapLibre has no
// public getter for a GeoJSON source's data, and `_data` is private and has
// moved between minor versions.
const GEO = { here: emptyFC(), footprint: emptyFC(), scalebox: emptyFC(),
              cell: emptyFC() };
function setGeo(key, fc) {
  GEO[key] = fc;
  const a = map.getSource(key);
  if (a) a.setData(fc);
  const b = wbCmp.map && wbCmp.map.getSource(key);
  if (b) b.setData(fc);
}

let mapReady = false;
let pendingPoint = null;

function buildMap() {
  // No `glyphs` key at all. MapLibre validates the style, and a present-but-
  // undefined glyphs entry fails validation ("string expected, undefined
  // found") -- the style then never finishes loading and `load` never fires,
  // which shows up as a permanently blank map rather than as an error.
  // Nothing here draws text, so there is no font URL to give it.
  const style = { version: 8, sources: {}, layers: [] };
  for (const [k, b] of Object.entries(BASES)) {
    style.sources['base-' + k] = { type: 'raster', tiles: b.tiles, tileSize: 256,
                                   maxzoom: b.maxzoom, attribution: b.attribution };
    style.layers.push({ id: 'base-' + k, type: 'raster', source: 'base-' + k,
      layout: { visibility: k === 'esri' ? 'visible' : 'none' } });
  }
  // The Wayback slot. Declared here rather than reached for at insertion time
  // so that "the archive is under the overlays" is a property of the style and
  // not of the order somebody clicked things in. Never drawn.
  style.layers.push({ id: ANCHOR_IMAGERY, type: 'background',
                      layout: { visibility: 'none' },
                      paint: { 'background-opacity': 0 } });

  style.sources['labels'] = { type: 'raster', tiles: LABEL_TILES, tileSize: 256,
                              maxzoom: 19 };
  style.layers.push({ id: 'labels', type: 'raster', source: 'labels',
                      layout: { visibility: 'none' } });

  try {
    map = new maplibregl.Map({
      container: 'map', style,
      center: [10.75, 59.91], zoom: 3,
      attributionControl: { compact: true }
    });
  } catch (err) {
    // No WebGL, or maplibre-gl.js never arrived. The labelling form still works
    // from the external Earth / Wayback links in the panel, so say so and let
    // the interpreter carry on rather than showing a dead page.
    mapFailed(err);
    return;
  }
  map.addControl(new maplibregl.NavigationControl(), 'top-left');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
  // A `console.warn` is not a report. Earth Engine's tile failures in
  // particular were arriving here and going nowhere -- see `eeTileError`.
  map.on('error', e => {
    console.warn('map', e && e.error);
    try { eeTileError(e); } catch (err) { /* never break the map */ }
  });

  map.on('load', () => {
    map.addSource('footprint', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'footprint', type: 'line', source: 'footprint',
      paint: { 'line-color': '#ffd43b', 'line-width': 1.6, 'line-dasharray': [3, 2],
               'line-opacity': 0.95 } });

    map.addSource('scalebox', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'scalebox', type: 'line', source: 'scalebox',
      paint: { 'line-color': '#ffffff', 'line-width': 1.4, 'line-opacity': 0.9 } });

    // THE LABELLING CELL. The call is majority cover of this square, and until
    // 2026-08-31 nothing on the map drew it: the marker is a 2.6 px dot with a
    // 13 px halo in SCREEN pixels, so it is the same size at every zoom and
    // names no ground area at all. An interpreter cannot apply a majority-cover
    // rule to a footprint they cannot see, and the two who tried would each
    // guess a different one -- which arrives as a disagreement about the legend.
    // Drawn above the scale square and under the marker.
    map.addSource('cell', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'cell', type: 'line', source: 'cell',
      paint: { 'line-color': '#ffd43b', 'line-width': 2,
               'line-opacity': 0.95 } });

    map.addSource('others', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'others', type: 'circle', source: 'others',
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 4, 'circle-color': '#1a56db',
               'circle-stroke-width': 1, 'circle-stroke-color': '#fff',
               'circle-opacity': 0.85 } });

    // THE MARKER IS A LOCATOR AND NOTHING ELSE.
    // The dot that used to sit here was 2.6 screen pixels at every zoom, and
    // it was the only thing on the map that named the call -- so it said, in
    // the only language a map has, "judge this point". The call is the cell,
    // and the cell is now drawn; a dot at its centre only re-opens the
    // question of whether the middle counts for more than the edge. What is
    // left is a ring that says WHERE, fading out over exactly the zooms where
    // the cell becomes big enough to be its own marker (roughly 10 screen px
    // at z17), so nothing but the pixel is on screen while the call is made.
    map.addSource('here', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'here-halo', type: 'circle', source: 'here',
      paint: { 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)',
               'circle-stroke-width': 2,
               'circle-stroke-color': '#ff2d55',
               'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'],
                                         15, 0.9, 17, 0] } });

    initWayback();
    initLayerControls();
    // Registered here rather than in `initInspector`, which runs before the map
    // has a style. The guard is the checkbox: a click with the inspector off is
    // Wayback's click and nothing else.
    map.on('click', e => { if (INSP.on) inspQuery(e.lngLat); });
    mapReady = true;
    applyMapPad();
    if (pendingPoint) { const p = pendingPoint; pendingPoint = null; flyToPoint(p); }
  });
}

function mapFailed(err) {
  const el = $('map');
  el.innerHTML = '<div style="padding:26px;max-width:520px;color:var(--muted);'
    + 'font-size:13px;line-height:1.55">'
    + '<b style="color:var(--err)">The map could not start.</b><br>'
    + esc(err && err.message || err)
    + '<br><br>The map requires browser graphics support and network access. You '
    + 'can still use the <b>Google Earth</b> and <b>Wayback</b> links beside the '
    + 'sample coordinates; saved labels will continue to be stored and synced.</div>';
  document.querySelectorAll('#c-wayback, #c-layers, #c-ee').forEach(c =>
    c.style.display = 'none');
}

function emptyFC() { return { type: 'FeatureCollection', features: [] }; }


// A square of `km` on a side about (lon, lat). The cos(lat) term is what keeps
// this the *same ground area* everywhere — a fixed degree box shrinks toward
// the poles, and the sizing in PATCH_SAMPLING.md is denominated in km².
function squareAround(lon, lat, km) {
  const dLat = km / 2 / 110.574;
  const dLon = km / 2 / (111.320 * Math.cos(lat * Math.PI / 180));
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[
    [lon - dLon, lat - dLat], [lon + dLon, lat - dLat],
    [lon + dLon, lat + dLat], [lon - dLon, lat + dLat],
    [lon - dLon, lat - dLat]]] }, properties: {} };
}


// The labelling cell and the UTM transforms that name it now live in
// js/cell.js, which loads before this file. See that file's header.

/** The cell this point is asking about: the baked one where there is one, and
 *  the computed one where there is not. Both are the same pixel; the bake just
 *  means the app and the builders cannot drift apart in the field. */
function pointCell(p) {
  if (p && p.cell && Array.isArray(p.cell.ring) && p.cell.ring.length >= 4)
    return p.cell;
  return s2Cell(p.lon, p.lat, p && p.cell && p.cell.epsg);
}

function cellFeature(p) {
  return { type: 'Feature', properties: {},
           geometry: { type: 'Polygon', coordinates: [pointCell(p).ring] } };
}

let workZoom = null;   // the scale the interpreter settled on, reused per point
let fitting = false;   // true while "fit the cell" is animating

// The "other points in this batch" layer, built ONCE per batch. It used to be
// rebuilt from every point in the batch on every flyToPoint -- a full
// FeatureCollection and a setData per Enter, for a layer that is hidden by
// default and that nobody had asked to see. At the ~1,250 points round two is
// sized at, that is real work on the keystroke path to draw nothing.
let othersBuiltFor = null;
function ensureOthersLayer() {
  if (!mapReady || !S.batch) return;
  const tag = S.batch.batch_id + '/' + S.points.length;
  if (othersBuiltFor === tag) return;
  const src = map.getSource('others');
  if (!src) return;
  src.setData({ type: 'FeatureCollection',
    features: S.points.map(q => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [q.lon, q.lat] },
      properties: { id: q.id } })) });
  othersBuiltFor = tag;
}
// The panel floats ON the map rather than beside it, so the map canvas runs
// the full width of the window and its right-hand panel footprint is under
// frosted glass.
// Every camera operation has to be told that, or the point being labelled is
// centred in the CANVAS and lands behind the panel. MapLibre's `padding` is
// exactly this: with it set, `center` means the centre of the unobscured box.
//
// It is set on the compare map too, and with the SAME value: `wbCmpSync()`
// mirrors `map.getCenter()`, which is the padded centre, so the two only stay
// registered while both maps pad identically.
function mapPad() {
  const el = $('panel'), mp = $('map');
  const er = el ? el.getBoundingClientRect() : null;
  const mr = mp ? mp.getBoundingClientRect() : null;
  // Include the inset gutter as well as the panel itself. The visible centre
  // is the centre of the unobscured map, not the centre of the canvas minus a
  // guessed width.
  const w = er && mr ? Math.max(0, mr.right - er.left) : (er ? er.width : 0);
  // Never more than 60% of the canvas: past that the unobscured box is too
  // small to centre anything in, and MapLibre is being asked to fit a point
  // into a strip. A narrow window loses the effect, not the point.
  const cap = mp ? mp.getBoundingClientRect().width * 0.6 : w;
  return { top: 0, bottom: 0, left: 0, right: Math.round(Math.min(w, cap)) };
}
function applyMapPad() {
  const pad = mapPad();
  if (map && mapReady) map.setPadding(pad);
  if (wbCmp.map) wbCmp.map.setPadding(pad);
}

function flyToPoint(p) {
  if (!mapReady) { pendingPoint = p; return; }
  const z = workZoom || CFG.pointZoom;
  map.jumpTo({ center: [p.lon, p.lat], zoom: z });
  setGeo('here', { type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: {} }] });
  setGeo('footprint', { type: 'FeatureCollection',
    features: [squareAround(p.lon, p.lat, p.cell_km || 5)] });
  setGeo('scalebox', { type: 'FeatureCollection',
    features: [squareAround(p.lon, p.lat, 0.1)] });
  setGeo('cell', { type: 'FeatureCollection', features: [cellFeature(p)] });
  ensureOthersLayer();
  if (wbCmp.map) wbCmpSync();
  // The point, not the last click. Everything the saved row says about imagery
  // provenance is looked up here.
  wb.pt = { lng: p.lon, lat: p.lat };
  wb.clickPt = null;
  if ($('wb-click')) $('wb-click').style.display = 'none';
  // A reading of somewhere else, left on screen under a new point, is the one
  // way this feature could put a wrong number in front of an interpreter.
  inspClear();
  if (wb.onPointChange) wb.onPointChange();
}

// ── Google Earth deep link ──────────────────────────────────────────────────
// Earth carries far denser historical imagery than the Wayback archive at most
// points, so it is where a hard call actually gets resolved -- which makes "how
// many clicks until they are looking at 2018" worth engineering. Three costs,
// two of them removable from here:
//
//  1. THE HISTORICAL IMAGERY PANEL, which the interpreter otherwise opens by
//     hand at every point. Earth encodes UI state in the opaque `/data=`
//     protobuf, and the toggle is ONE point-independent field -- 1.5 =
//     {1:1, 2:{}, 3:1}, eight bytes. Everything point-specific is in 1.3.2: the
//     two coordinate doubles and the literal "lat,lon" search string. The rest
//     is carried verbatim from a known-good URL, including the 1.4 box, which is
//     camera-derived rather than place-derived (it is identical in two URLs
//     captured at one point with the panel off and on) and so stays consistent
//     with the fixed camera below.
//  2. THE CAMERA. `search/lat,lon/` alone lands at Earth's default altitude for
//     a search hit; the `@...` segment pins the eye distance so every point
//     opens at the same scale as the last.
//  3. FLIGHT ANIMATION SPEED, which is a client-side preference this cannot
//     reach -- Settings > Flight animation speed, and on the default Earth
//     spends several seconds flying per point. The brief says to set it once.
//
// SAFE UNDER CHANGE. `search/` and `@camera` sit OUTSIDE the blob, so if Google
// alters the encoding the link still lands on the right point at the right
// scale and merely loses the panel. That is the whole reason not to put the
// position in `data=` alone. Verified against a hand-captured URL: the bytes
// match exactly but for one ULP in the longitude double, which is Google's own
// parse of the decimal string and is about a nanometre of ground.

//: Eye distance in metres, and the field of view Earth pairs with it. Roughly
//: the chip filmstrip's 640 m window, so the two show the same neighbourhood.
const GE_RANGE_D = 748.30423413;
const GE_FOV_Y = 35;
//: Field 1.4. Camera-derived, carried verbatim -- see above.
const GE_BOX = [20.473522761844194, -20.473522761844194,
                50.95188050468606, -51.15988050468607];

/** Just enough protobuf to build the blob above: varints, doubles and
 *  length-delimited submessages, as plain byte arrays. */
const PB = {
  varint(n) {
    const out = [];
    while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
    out.push(n);
    return out;
  },
  key(field, wire) { return PB.varint((field << 3) | wire); },
  vi(field, n) { return PB.key(field, 0).concat(PB.varint(n)); },
  dbl(field, v) {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setFloat64(0, v, true);                 // little-endian
    return PB.key(field, 1).concat([...new Uint8Array(buf.buffer)]);
  },
  ld(field, bytes) {
    return PB.key(field, 2).concat(PB.varint(bytes.length), bytes);
  },
  str(field, s) {
    return PB.ld(field, [...new TextEncoder().encode(s)]);
  },
  b64url(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
};

/** The `data=` blob for one point, with the historical imagery panel open. */
function googleEarthData(lat, lon) {
  // Encode the doubles from the SAME six-decimal values the search string
  // carries, so the two halves of 1.3.2 cannot disagree about where this is.
  const q = lat.toFixed(6) + ',' + lon.toFixed(6);
  const [qlat, qlon] = q.split(',').map(Number);

  const m132 = PB.dbl(3, qlat).concat(PB.dbl(4, qlon), PB.str(5, q));
  const m13 = PB.ld(2, m132).concat(PB.vi(3, 2), PB.vi(4, 1));
  const m14 = PB.ld(1, GE_BOX.reduce(
    (acc, v, i) => acc.concat(PB.dbl(i + 1, v)), []));
  const m15 = PB.vi(1, 1).concat(PB.ld(2, []), PB.vi(3, 1));   // history ON
  const m1 = PB.ld(3, m13).concat(PB.ld(4, m14), PB.ld(5, m15),
                                  PB.ld(8, PB.vi(1, 1)));
  // Field 9.1 is 2^64-1, past what the varint helper's arithmetic can carry,
  // and it is a constant -- so it is written out rather than computed.
  const u64max = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01];
  const tail9 = PB.key(1, 0).concat(u64max, PB.vi(2, 0));
  return PB.b64url(PB.ld(1, m1).concat(
    PB.ld(7, PB.str(1, '0')), PB.ld(8, PB.vi(1, 0)), PB.ld(9, tail9)));
}

function googleEarthUrl(lat, lon) {
  const at = lat.toFixed(6) + ',' + lon.toFixed(6);
  let data = '';
  // A failure here must cost the panel, never the link.
  try { data = '/data=' + googleEarthData(lat, lon); }
  catch (e) { console.warn('google earth data blob', e); }
  return 'https://earth.google.com/web/search/' + at + '/@' + at + ',0a,'
       + GE_RANGE_D + 'd,' + GE_FOV_Y + 'y,0h,0t,0r' + data;
}
// ── Justin Braaten's EO Time Series Explorer ────────────────────────────────
// https://github.com/jdbcode/ee-rgb-timeseries — an Earth Engine App that draws
// the per-scene RGB chip series and an index plot at a point. It answers the
// question this app's filmstrip and chart approximate: nine annual composites
// versus every scene, with a movable chip and a live index.
//
// Linked rather than rebuilt. It is somebody else's Earth Engine quota, it needs
// no sign-in from us, and §AL9 is explicit that the heavy per-scene diagnostics
// belong outside the labelling loop.
//
// THE LINK CARRIES THE INTERPRETER'S CURRENT SETTINGS, so arriving there is a
// continuation rather than a fresh start. Parameter names and the legal values
// below are read off the source, not guessed:
//   sensor  'Sentinel-2 SR' | 'Sentinel-2 TOA' | 'Landsat-8/9 SR' | '... TOA'
//   index   NBR | NDVI | Blue | Green | Red | NIR | SWIR1 | SWIR2
//   rgb     SWIR1/NIR/GREEN | RED/GREEN/BLUE | NIR/RED/GREEN | NIR/SWIR1/RED
// All four of our chip schemes are in that rgb list exactly. `index` has no
// NDMI — there is no moisture index on that side — so NDMI falls back to NDVI,
// the campaign default and the one with a cut the legend teaches.
const EXPLORER_URL = 'https://jstnbraaten.users.earthengine.app/view/eo-timeseries-explorer';
const EXPLORER_INDEX = { ndvi: 'NDVI', nbr: 'NBR', ndmi: 'NDVI' };

function explorerUrl(lat, lon) {
  const rgb = CHIP_RGB[chipVis.combo] ? chipVis.combo : 'SWIR1/NIR/GREEN';
  const params = {
    run: 'true',
    sensor: 'Sentinel-2 SR',
    lon: lon, lat: lat,
    index: EXPLORER_INDEX[evSeries] || 'NDVI',
    rgb: rgb,
    duration: 12,            // months of chips either side
    cloud: 30,
    chipwidth: 2             // km
  };
  // The app parses its own hash, so this is `#k=v;k=v;` and NOT a query string.
  return EXPLORER_URL + '#' + Object.entries(params)
    .map(([k, v]) => k + '=' + encodeURIComponent(v)).join(';') + ';';
}

function waybackSiteUrl(lat, lon) {
  return 'https://livingatlas.arcgis.com/wayback/#active=&mapCenter='
       + lon.toFixed(6) + '%2C' + lat.toFixed(6) + '%2C17';
}

// ════════════════════════════════════════════════════════════════════════════
// ONE IMAGERY SOURCE AT A TIME
//
// Three controls, in three separate cards, each of which puts imagery on the
// map: the **basemap** picker, the **Esri Wayback** switch, and the **Earth
// Engine** layer buttons. They were independent, and they are stacked in a
// fixed z-order (basemaps, then Wayback at `ANCHOR_IMAGERY`, then the Earth
// Engine raster at `ANCHOR_OVERLAY`), so turning one on could silently bury
// another:
//
//   * pick `Sentinel-2 cloudless 2018` while the archive is on and **nothing
//     visible happens** — Wayback is opaque and sits above every basemap, so
//     the picker that is meant to put the model's own sensor on screen appears
//     to be broken;
//   * turn the archive on under a 70%-opaque global class raster and the
//     sub-metre survey you turned on to look at is a wash of Dynamic World
//     colours.
//
// Neither says anything. That is the same silence as §AL9's chip fallbacks and
// §AL10's stale sprites, one panel over: the control reports success, the map
// shows something else, and the interpreter concludes the app is broken rather
// than that a layer is on top.
//
// So the three are now **mutually exclusive**, and every switch says what it
// turned off. One thing cannot be literally satisfied and is stated rather than
// hidden: there is no "no basemap" state, so an Earth Engine layer is drawn
// over the basemap — it is a semi-transparent, often masked prior (`dwbuilt`
// and `obtemporal` are transparent wherever nothing changed) and on a blank
// background it would be unreadable. What picking one DOES do is turn the
// archive off, so the ground under it is the 10 m basemap it can be compared
// against rather than a 0.5 m aerial survey at a scale it does not answer at.
//: 'base' | 'wayback' | 'ee' -- which control last claimed the map.
let mapSource = 'base';
//: Each of the three switches turns the other two off, and doing that fires
//: their own change handlers, which would claim the map straight back. One
//: claim at a time.
let mapSourceBusy = false;

/** Claim the map for one of the three controls, turning the other two off.
 *
 *  Every caller is a control the interpreter just operated, so this never
 *  guesses: the thing most recently switched on is the thing they want to see.
 */
function useMapSource(which) {
  if (mapSourceBusy) return;
  mapSourceBusy = true;
  try {
    if (which !== 'wayback' && wb.setOn) wb.setOn(false);
    if (which !== 'ee' && eeActive.key) eeDropLayers();
    mapSource = which;
  } finally { mapSourceBusy = false; }
}

function initLayerControls() {
  initLegendBox();
  // Built from EOX_YEARS rather than written out in the markup, so the year list
  // has one definition and the <select> cannot offer a year `BASES` has no
  // source for. The endpoints the campaign is about are marked, because nine
  // near-identical rows is a list you have to read rather than scan.
  const eox = $('base-eox');
  if (eox) eox.innerHTML = EOX_YEARS.map(y =>
    '<option value="s2c' + y + '">' + y
    + (SCHEME.dates.some(d => d.year === y) ? ' — a label date'
       : y === EOX_PARTIAL_YEAR ? ' — partial coverage' : '')
    + '</option>').join('');

  if (USER_BASEMAPS.length) $('base-user').innerHTML = USER_BASEMAPS.map(l =>
    '<option value="' + l.key + '">' + esc(l.name) + '</option>').join('');
  $('base-user').hidden = !USER_BASEMAPS.length;

  $('base-select').addEventListener('change', e => {
    const v = e.target.value;
    const base = v === 'esri-labels' ? 'esri' : v;
    for (const k of Object.keys(BASES))
      map.setLayoutProperty('base-' + k, 'visibility', k === base ? 'visible' : 'none');
    map.setLayoutProperty('labels', 'visibility',
      v === 'esri-labels' ? 'visible' : 'none');
    // Picking a basemap is asking to SEE it, and both of the layers above it
    // are opaque enough to make this control look broken otherwise. Wayback
    // especially: it covers every basemap completely, so choosing the 2018
    // Sentinel-2 mosaic under it changes nothing on screen at all.
    useMapSource('base');
  });
  const bind = (id, layer) => $(id).addEventListener('change', e =>
    map.setLayoutProperty(layer, 'visibility', e.target.checked ? 'visible' : 'none'));
  bind('ov-cell', 'cell');
  bind('ov-footprint', 'footprint');
  bind('ov-scalebox', 'scalebox');
  bind('ov-others', 'others');
  $('skip-others').addEventListener('change', () => { buildStrip(); });
  map.on('zoomend', () => { if (!fitting) workZoom = map.getZoom(); });
  $('btn-fit-cell').addEventListener('click', () => {
    const p = S.points[S.i];
    if (!p || !mapReady) return;
    const km = p.cell_km || 5;
    const dLat = km / 2 / 110.574;
    const dLon = km / 2 / (111.320 * Math.cos(p.lat * Math.PI / 180));
    // `fitting` keeps this out of workZoom: pulling back to see the cell is a
    // look, not a decision to label at 5 km.
    fitting = true;
    const pad = mapPad();
    map.fitBounds([[p.lon - dLon, p.lat - dLat], [p.lon + dLon, p.lat + dLat]],
                  { padding: { top: 40, bottom: 40, left: 40,
                               right: pad.right + 40 }, duration: 400 });
    setTimeout(() => { fitting = false; }, 700);
  });
}
