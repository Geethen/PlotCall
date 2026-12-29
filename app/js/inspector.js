// Clicking the map to read values, and wiring up the Earth Engine panel.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ════════════════════════════════════════════════════════════════════════════
// The pixel inspector
//
// Everything else in the panel is baked AT THE PLOT CENTRE, which is the right
// default and the wrong instrument for the question an interpreter asks in
// front of a mixed cell: *that* field, not this one. This reads the same
// numbers at whatever pixel gets clicked.
//
// Four properties it has to keep.
//
//   * It is the SAME composite. `s2Chip` is the one definition of the
//     growing-season median, shared with the filmstrip and the chip ramp, so a
//     reflectance read here and a colour seen there cannot be two recipes. It
//     follows that the season is the CLICK's latitude, not the point's -- a
//     click across the equator from the point is a different window and the
//     read-out says which one it used.
//
//   * It is AT THE CLICK, never at the point. `imagery_a`/`imagery_b` on the
//     saved row describe the point whatever the interpreter last clicked on;
//     Wayback's own click read-out already draws that line and this is the same
//     line for the same reason. Nothing here is written anywhere.
//
//   * ONE round trip per click. Both reduceRegions are combined server-side
//     into a single dictionary and evaluated once, because the measured cost of
//     Earth Engine here is the request and not the computation (§AL9), and
//     because two evaluates would land out of order.
//
//   * A masked pixel is an ANSWER, not a failure. `dwbuilt`, `obtemporal`,
//     `hansen`, `dwchg` and the rest are masked differences: no value at a
//     stable point is the layer saying "nothing here", and it is reported as
//     that rather than as an error.
// ════════════════════════════════════════════════════════════════════════════

const INSP = { on: false, gen: 0, at: null };
const INSP_YEARS = [...new Set(SCHEME.dates.map(d => Math.max(2017, d.year)))];

const signed = (v, d, unit) => (v > 0 ? '+' : '') + v.toFixed(d) + ' ' + unit;

function inspMarker(lngLat) {
  if (!map || !map.getStyle) return;
  if (!map.getSource('inspect')) {
    if (!lngLat) return;              // nothing to clear, and no style needed
    try {
      map.addSource('inspect', { type: 'geojson', data: emptyFC() });
      map.addLayer({ id: 'inspect-halo', type: 'circle', source: 'inspect',
        paint: { 'circle-radius': 8, 'circle-color': 'rgba(0,0,0,0)',
                 'circle-stroke-width': 2, 'circle-stroke-color': '#22d3ee' } });
      map.addLayer({ id: 'inspect-dot', type: 'circle', source: 'inspect',
        paint: { 'circle-radius': 2.2, 'circle-color': '#22d3ee' } });
    } catch (e) { return; }          // style not up yet; the read-out still works
  }
  map.getSource('inspect').setData(lngLat
    ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
        geometry: { type: 'Point', coordinates: [lngLat.lng, lngLat.lat] } }] }
    : emptyFC());
}

function inspClear() {
  INSP.gen++;                      // any read still in flight is now stale
  INSP.at = null;
  inspMarker(null);
  const out = $('insp-out');
  if (out) { out.innerHTML = ''; out.style.display = 'none'; }
}

function inspHead(lat, lon) {
  return '<div class="insp-head"><b>' + lat.toFixed(5) + ', ' + lon.toFixed(5)
    + '</b><a href="#" id="insp-clear">clear</a></div>';
}

function inspBindClear() {
  const a = $('insp-clear');
  if (a) a.addEventListener('click', ev => { ev.preventDefault(); inspClear(); });
}

/** The active overlay's bands at the click, prefixed so they cannot collide
 *  with the Sentinel-2 keys in the one dictionary both go into. The rename is
 *  server-side because the band count is not known here. */
function inspOverlayDict(lat, lon) {
  const spec = EE_LAYERS[eeActive.key];
  if (!spec || !spec.build) return null;
  const p = S.points[S.i];
  // The layer's own build, but boxed on the CLICK: every one of them clips to
  // `eeBox`, and a box centred on the point can simply not contain the pixel
  // that was asked about.
  let built;
  try { built = spec.build({ lat, lon, id: 'insp', cell_km: (p && p.cell_km) || 5 }); }
  catch (e) { return null; }
  const img = built.image;
  const named = img.rename(
    img.bandNames().map(b => ee.String('ov_').cat(ee.String(b))));
  return named.reduceRegion({
    reducer: ee.Reducer.first(),
    geometry: ee.Geometry.Point([lon, lat]),
    scale: Math.max(parseFloat(spec.res) || 10, 1)
  });
}

function inspQuery(lngLat) {
  const out = $('insp-out');
  if (!out) return;
  const lat = lngLat.lat, lon = lngLat.lng;
  INSP.at = lngLat;
  inspMarker(lngLat);
  out.style.display = '';
  if (!EE.ready) {
    out.innerHTML = inspHead(lat, lon)
      + '<div class="insp-none">Earth Engine is not connected — the pixel value '
      + 'comes from it.</div>';
    inspBindClear();
    return;
  }
  const gen = ++INSP.gen;
  const active = EE_LAYERS[eeActive.key];
  const spec = active && active.build ? active : null;
  out.innerHTML = inspHead(lat, lon)
    + '<div class="insp-wait"><span class="ld">…</span> reading the pixel</div>';
  inspBindClear();

  let dict;
  try {
    const pt = ee.Geometry.Point([lon, lat]);
    // Big enough that the median has scenes to reduce, small enough that it is
    // one pixel's worth of work: `s2Chip` filters the collection by this box.
    const box = pt.buffer(400).bounds();
    const keys = SPEC_BANDS.map(b => b.key);
    const year = y => s2Chip({ lat, lon }, y, box, CHIP_SCENE_CAP)
      .rename(keys.map(k => 'y' + y + '_' + k));
    dict = ee.Dictionary(ee.Image.cat(INSP_YEARS.map(year)).reduceRegion({
      reducer: ee.Reducer.first(), geometry: pt, scale: 10 }));
    const ov = inspOverlayDict(lat, lon);
    if (ov) dict = dict.combine(ov, false);
  } catch (err) {
    out.innerHTML = inspHead(lat, lon) + '<div class="insp-none">Could not build '
      + 'the request: ' + esc(String(err && err.message || err)) + '</div>';
    inspBindClear();
    return;
  }

  dict.evaluate((d, failure) => {
    if (gen !== INSP.gen) { perfCount('stale'); return; }   // newer click, or cleared
    if (!d) {
      out.innerHTML = inspHead(lat, lon) + '<div class="insp-none">Earth Engine '
        + 'returned nothing' + (failure ? ' — ' + esc(String(failure)) : '')
        + '. ' + eeFailureAdvice(String(failure || ''),
                                 'It may simply be outside coverage here.')
        + '</div>';
      inspBindClear();
      return;
    }
    out.innerHTML = inspHead(lat, lon) + inspSeasonNote(lat)
      + inspS2Table(d) + inspOverlayHTML(spec, d);
    inspBindClear();
  });
}

function inspSeasonNote(lat) {
  const s2 = growingSeason(lat);
  return '<div class="insp-season">growing-season median, ' + esc(s2.name)
    + ' — cloud-masked, ' + CHIP_SCENE_CAP + ' clearest dates</div>';
}

/** Six bands, two years, the difference, and the three indices the chart and
 *  the chips already speak. The indices are computed HERE from the same six
 *  numbers rather than asked of Earth Engine separately, so the table cannot
 *  disagree with itself. */
function inspS2Table(d) {
  const got = k => (d[k] == null ? null : Number(d[k]));
  const [y0, y1] = INSP_YEARS;
  const two = y1 !== undefined;
  const rows = SPEC_BANDS.map(b => ({
    name: b.name, key: b.key,
    a: got('y' + y0 + '_' + b.key), c: two ? got('y' + y1 + '_' + b.key) : null
  }));
  if (!rows.some(r => r.a != null || r.c != null))
    return '<div class="insp-none">No cloud-free growing-season composite at '
         + 'this pixel for ' + INSP_YEARS.join(' or ') + '.</div>';
  // S2 SR is scaled by 10000, exactly as the baked timeline stores it.
  const ref = v => v == null ? '<td class="na">—</td>'
                             : '<td>' + (v / 10000).toFixed(3) + '</td>';
  const dref = (a, c) => (a == null || c == null) ? '<td class="na">—</td>'
    : '<td>' + signed((c - a) / 10000, 3, '').trim() + '</td>';
  const at = k => rows.find(r => r.key === k);
  const nd = (x, y) => (x == null || y == null || x + y === 0)
    ? null : (x - y) / (x + y);
  const idx = Object.entries(CHIP_INDEX).map(([name, spec]) => {
    const p = at(spec.bands[0]), q = at(spec.bands[1]);
    const a = nd(p && p.a, q && q.a), c = nd(p && p.c, q && q.c);
    const f = v => v == null ? '<td class="na">—</td>'
                             : '<td>' + v.toFixed(3) + '</td>';
    return '<tr class="idx"><td>' + esc(name) + '</td>' + f(a)
      + (!two ? '' : f(c) + ((a == null || c == null) ? '<td class="na">—</td>'
         : '<td>' + signed(c - a, 3, '').trim() + '</td>')) + '</tr>';
  }).join('');
  return '<table class="insp"><thead><tr><th>band</th><th>' + y0
    + '</th>' + (two ? '<th>' + y1 + '</th><th>Δ</th>' : '') + '</tr></thead><tbody>'
    + rows.map(r => '<tr><td>' + esc(r.name) + '</td>' + ref(r.a)
                  + (two ? ref(r.c) + dref(r.a, r.c) : '') + '</tr>').join('')
    + idx + '</tbody></table>';
}

/** The active overlay, decoded. Every value carries the layer's end year for
 *  the same reason the legend does: a 2021 dataset asked a 2024 question
 *  answers 2021. */
function inspOverlayHTML(spec, d) {
  if (!spec) return '';
  const keys = Object.keys(d).filter(k => k.indexOf('ov_') === 0);
  const said = keys.filter(k => d[k] != null);
  let body;
  if (!keys.length) {
    body = 'nothing came back for this layer here.';
  } else if (!said.length) {
    // The masked-difference case, and it is a reading rather than a fault.
    body = '<span class="ovv">no value</span> — masked here, which for this '
         + 'layer is its answer, not a gap.';
  } else {
    // Keyed off the LAYER THAT WAS READ, not off whatever is active when the
    // answer lands: switching layers mid-read does not bump `INSP.gen`, and a
    // Dynamic World code decoded against WorldCover's table is a wrong reading
    // that looks like a right one.
    const dec = spec.decode;
    body = said.map(k => {
      const v = Number(d[k]);
      const say = dec ? dec(v) : null;
      return '<span class="ovv">' + (say ? esc(String(say)) + ' (' + v + ')'
                                         : (Math.abs(v) >= 1000 || Number.isInteger(v)
                                            ? String(v) : v.toFixed(3)))
        + '</span>';
    }).join(', ');
  }
  return '<div class="insp-ov"><span class="ovl">' + esc(spec.label)
    + '</span> <span style="color:var(--muted)">· ' + (spec.end ? 'ends ' + spec.end + ' · ' : '')
    + esc(spec.res) + '</span><br>' + body + '</div>';
}

function initInspector() {
  const box = $('insp-on');
  if (!box) return;
  box.addEventListener('change', () => {
    INSP.on = box.checked;
    if (map && map.getCanvas)
      map.getCanvas().style.cursor = INSP.on ? 'crosshair' : '';
    if (!INSP.on) inspClear();
  });
}


function initEE() {
  eeLoadSaved();
  $('ee-project').value = CFG.eeProject || '';
  $('ee-client').value = CFG.eeClientId || '';
  $('ee-signin').addEventListener('click', () => {
    // Pinned to 'service' the button IS the campaign account and a press can
    // only mean "try again". Everywhere else it means "my own Google account"
    // -- including once the campaign account is already connected, which is
    // the only reason it is left enabled there.
    if ((eeMode() === 'service' || (CFG.localServer && eeMode() === 'auto')) && !EE.ready)
      return eeConnectService({ manual: true });
    eeSignIn();
  });

  // The preset buttons, built from EE_PRESETS so the panel cannot drift from
  // the layer table.
  const buttons = layers => layers.map(l =>
    '<button class="ee-layer" data-ee="' + esc(l.key) + '" title="'
    + esc([l.label, l.end && 'ends ' + l.end, l.res, l.cover].filter(Boolean).join(', '))
    + '">' + esc(l.label)
    + (l.end ? ' <span class="yr">→' + l.end + '</span>' : '') + '</button>').join('');
  $('ee-presets').innerHTML = Object.values(EE_PRESETS).map(preset =>
    '<div class="ee-group"><div class="ee-ask" title="' + esc(preset.ask) + '">'
    + esc(preset.name) + '</div>' + buttons(preset.layers) + '</div>').join('');
  $('user-layers').innerHTML = USER_LAYERS.length
    ? '<div class="ee-group"><div class="ee-ask">campaign layers</div>'
      + buttons(USER_LAYERS) + '</div>' : '';
  document.querySelectorAll('[data-ee]').forEach(b =>
    b.addEventListener('click', () => eeSelectLayer(b.dataset.ee)));

  for (const id of ['ee-project', 'ee-client'])
    $(id).addEventListener('change', () => {
      const was = CFG.eeProject + '\n' + CFG.eeClientId;
      eeReadFields();
      // The project is baked into the session by `ee.initialize`; editing it
      // afterwards has to send you back through sign-in or the layers keep
      // answering for the old one.
      // Only an OAuth session: on the campaign account the project comes
      // from the broker and these boxes are a read-out, not the setting.
      if (EE.ready && EE.mode === 'oauth'
          && was !== CFG.eeProject + '\n' + CFG.eeClientId) {
        EE.ready = false;
        clearTimeout(EE.timer);
        eeDropLayers();
        $('ee-layers').style.display = 'none';
        $('ee-signin').disabled = false;
        $('ee-signin').textContent = 'Connect Earth Engine';
        eeNote('Project changed — connect again to reload the layers.');
      }
      // A client id typed just now still has to reach requestAccessToken()
      // inside the gesture of the *next* click, so warm the libraries here too.
      if (CFG.eeClientId) eePrepare();
    });
  $('ee-console').addEventListener('click', () => {
    eeReadFields();
    window.open(eeConsoleUrl(), '_blank', 'noopener');
  });
  $('ee-copy-origin').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.origin);
      eeNote('Copied <code>' + esc(location.origin) + '</code>. Paste it into '
        + '<b>Authorised JavaScript origins</b> on the client id.');
    } catch (e) {
      eeNote('This browser would not copy it. The origin is <code>'
        + esc(location.origin) + '</code>.');
    }
  });

  // Opening the panel is the signal that this user intends to sign in. Fetching
  // the two libraries now is what lets the click reach the popup inside its own
  // user gesture; doing it in the handler is what broke it.
  document.querySelector('[data-toggle="b-ee"]').addEventListener('click', () => {
    if ($('b-ee').style.display === 'none') return;
    if (CFG.eeClientId) eePrepare();
  });
  $('ee-opacity').addEventListener('input', e => {
    if (map && map.getLayer(eeLayerId()))
      map.setPaintProperty(eeLayerId(), 'raster-opacity', e.target.value / 100);
  });
  // Before the `off` return below: the checkbox has to be inert rather than
  // unwired in a deployment with no Earth Engine.
  initInspector();

  // ── the campaign account ────────────────────────────────────────────────
  // Nothing is asked of the labeller and nothing waits for a click: a service
  // account needs no gesture, so the layers are simply there. A deployment
  // without one is left exactly where it was, with the button below.
  if (eeMode() === 'off' || !USES_EE) {
    $('ee-signin').style.display = 'none';
    $('ee-setup-wrap').style.display = 'none';
    if (!USES_EE) { $('ee-note').style.display = 'none'; return; }
    eeNote('Earth Engine is switched off for this deployment. Everything but '
      + 'the live imagery chips works without it.');
    return;
  }
  if (eeServiceWanted())
    idle(() => { if (!EE.ready && !EE.loading) eeConnectService(); });

  // ── auto-connect ────────────────────────────────────────────────────────
  // The session re-authorises silently every 50 minutes anyway, so a person who
  // has already consented on this browser gains nothing from a button that
  // makes them consent again on every reload. Only when both the project and
  // the client id are already known: without them the click is the only place
  // that can ask for them.
  if (CFG.eeClientId && CFG.eeProject && eeSaved().connected) {
    eePrepare();
    idle(() => { if (!EE.ready && !EE.loading) eeSignIn({ silent: true }); });
  }
}
