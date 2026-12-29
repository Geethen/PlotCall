// @ts-check
// The campaign's own map layers, from `layers:` in plotcall.yaml.
//
// js/settings.js has already checked them. This turns each into the shape
// the app's built-in reference layers have, so one set of buttons, one opacity
// slider, one legend and one error message serve both:
//
//   build(p) -> {image, vis}   drawn by Earth Engine, minted per sample
//   source() -> raster source  drawn by the browser, no Earth Engine at all
//
// A CLASSIC SCRIPT, loaded before core.js. `ee`, `eeBox`, `esc`, `swatchLegend`
// and `rampLegend` are globals of the app, used only when a layer is drawn.

/** RGB triples for the palette, for the pixel function a COG needs. */
function paletteRgb(palette) {
  // The canvas is what understands colour NAMES; hex would not need it.
  const ctx = document.createElement('canvas').getContext('2d');
  return palette.map(c => {
    ctx.fillStyle = '#000'; ctx.fillStyle = c;
    const n = parseInt(String(ctx.fillStyle).slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  });
}

/** value -> [r,g,b,a] for a COG's pixels, or null to use the file's own colours. */
function cogColourFunction(l) {
  const bands = l.bands.map(Number);
  const at = i => (bands[i] >= 1 ? bands[i] - 1 : i);       // bands are 1-based, as in GDAL and R
  const none = (v, meta) => v === meta.noData || !isFinite(v);
  if (l.values) {
    const rgb = paletteRgb(l.values.map(v => v.colour));
    const table = new Map(l.values.map((v, i) => [v.value, rgb[i]]));
    return (px, out, meta) => {
      const c = none(px[at(0)], meta) ? null : table.get(px[at(0)]);
      out.set(c ? [c[0], c[1], c[2], 255] : [0, 0, 0, 0]);
    };
  }
  if (l.min === undefined || l.max === undefined) return null;
  const scale = (v, meta) => {
    const real = v * (meta.scale === undefined ? 1 : meta.scale) + (meta.offset || 0);
    return Math.max(0, Math.min(1, (real - l.min) / ((l.max - l.min) || 1)));
  };
  if (bands.length === 3)
    return (px, out, meta) => {
      const v = [0, 1, 2].map(i => px[at(i)]);
      out.set(v.some(x => none(x, meta)) ? [0, 0, 0, 0]
        : [...v.map(x => 255 * scale(x, meta)), 255]);
    };
  const stops = paletteRgb(l.palette || ['#000000', '#ffffff']);
  return (px, out, meta) => {
    if (none(px[at(0)], meta)) { out.set([0, 0, 0, 0]); return; }
    const t = scale(px[at(0)], meta) * (stops.length - 1);
    const i = Math.min(Math.floor(t), Math.max(0, stops.length - 2)), f = t - i;
    const a = stops[i], b = stops[Math.min(i + 1, stops.length - 1)];
    out.set([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f,
             a[2] + (b[2] - a[2]) * f, 255]);
  };
}

/** The Earth Engine image and its display settings, clipped to the sample. */
function geeLayerImage(l, box) {
  let img;
  if (l.type === 'gee_collection') {
    let col = ee.ImageCollection(l.asset).filterBounds(box);
    if (l.start || l.end) col = col.filterDate(l.start || '1970-01-01', l.end || '2100-01-01');
    if (l.bands.length) col = col.select(l.bands);
    img = l.reducer === 'first' ? ee.Image(col.first()) : col[l.reducer]();
  } else {
    img = ee.Image(l.asset);
    if (l.bands.length) img = img.select(l.bands);
  }
  const vis = {};
  if (l.values) {
    // Class codes are rarely contiguous, and a palette stretched across the
    // gaps paints one class in another's colour. Remapped to 0..n-1 instead.
    img = img.select(0).remap(l.values.map(v => v.value), l.values.map((_, i) => i));
    vis.min = 0; vis.max = Math.max(1, l.values.length - 1);
    // Earth Engine stretches a one-colour palette over nothing.
    vis.palette = l.values.map(v => v.colour);
    if (vis.palette.length === 1) vis.palette.push(vis.palette[0]);
  } else {
    if (l.min !== undefined) vis.min = l.min;
    if (l.max !== undefined) vis.max = l.max;
    if (l.palette) vis.palette = l.palette;
  }
  return { image: img.clip(box), vis };
}

function tileUrl(l) {
  if (l.type !== 'wms')
    // A path beside the page. Not `new URL()`: it would escape the braces.
    return /^[a-z][a-z0-9+.-]*:/i.test(l.url) ? l.url
      : new URL('.', location.href).href + l.url.replace(/^\.?\//, '');
  const sep = l.url.includes('?') ? (/[?&]$/.test(l.url) ? '' : '&') : '?';
  return l.url + sep + 'service=WMS&request=GetMap&version=1.1.1&srs=EPSG:3857'
    + '&format=image/png&transparent=true&styles=&width=256&height=256'
    + '&layers=' + encodeURIComponent(l.wmsLayers) + '&bbox={bbox-epsg-3857}';
}

/** A MapLibre raster source for a layer the browser draws itself. */
function browserSource(l) {
  // Attribution is rendered as HTML by MapLibre.
  const src = { type: 'raster', tileSize: 256, attribution: esc(l.attribution || '') };
  if (l.maxZoom) src.maxzoom = l.maxZoom;
  if (l.type === 'cog') return Object.assign(src, {
    url: 'cog://' + new URL(l.url, location.href).href });
  return Object.assign(src, { tiles: [tileUrl(l)] });
}

let cogReady = null;
/** The COG reader is 580 KB and most campaigns have no COG, so it is fetched
 *  the first time one is switched on. */
function prepareCog(l) {
  cogReady = cogReady || loadScript('vendor/maplibre-cog-protocol.js').then(() =>
    maplibregl.addProtocol('cog', MaplibreCOGProtocol.cogProtocol));
  cogReady.catch(() => { cogReady = null; });
  return cogReady.then(() => {
    const fn = cogColourFunction(l);
    if (fn) MaplibreCOGProtocol.setColorFunction(new URL(l.url, location.href).href, fn);
  });
}

const LAYER_SOURCE_NAMES = { gee_image: 'Earth Engine', gee_collection: 'Earth Engine',
  xyz: 'map tiles', wms: 'WMS', cog: 'cloud-optimised GeoTIFF' };

/** One configured layer as a reference-layer spec. */
function userLayerSpec(l) {
  const spec = {
    key: l.key, label: l.name, user: true, end: l.endYear || null,
    res: LAYER_SOURCE_NAMES[l.type], cover: l.note || '',
    legend: () => l.values
      ? swatchLegend(l.values.map(v => [v.label, v.colour]))
      : (l.palette && l.min !== undefined && l.max !== undefined
         ? rampLegend(l.palette.length > 1 ? l.palette : [l.palette[0], l.palette[0]], l.min, l.max)
         : ''),
    decode: l.values ? v => (l.values[v] || {}).label : null
  };
  if (l.type.startsWith('gee_')) spec.build = p => geeLayerImage(l, eeBox(p));
  else {
    spec.source = () => browserSource(l);
    if (l.type === 'cog') spec.prepare = () => prepareCog(l);
  }
  return spec;
}
