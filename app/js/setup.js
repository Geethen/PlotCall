// @ts-check
// The setup page: a form over plotcall.yaml.
//
// `doc` is the YAML document itself, and every control edits it in place, so a
// setting this form does not show survives a round trip. What is valid is
// decided only by `PlotCallConfig.fromYaml` (js/settings.js).
'use strict';
(() => {
  const C = window.PlotCallConfig;
  const DOCS = 'https://github.com/Geethen/PlotCall/blob/main/docs/';
  const $ = id => document.getElementById(id);
  let doc = {};
  let status = { local: false, labels: 0 };
  let savedText = null;
  let showCodes = false;

  // ── small DOM helpers ─────────────────────────────────────────────────────
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k.startsWith('aria-') || k === 'for') el.setAttribute(k, v);
      else el[k] = v;
    }
    el.append(...kids.flat().filter(k => k !== null && k !== undefined));
    return el;
  }
  const text = v => (v === undefined || v === null ? '' : String(v));

  /** Set `obj[key]`, or remove it when it is empty: an absent line is how the
   *  file says "default". */
  function put(obj, key, value) {
    if (value === '' || value === undefined) delete obj[key];
    else obj[key] = value;
    refresh();
  }
  const input = (obj, key, props) => h('input', Object.assign(
    { value: text(obj[key]), oninput: e => put(obj, key, e.target.value.trim()) }, props));
  const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
  const number = (obj, key, props) => input(obj, key, Object.assign({
    inputMode: 'decimal',
    oninput: e => {
      const t = e.target.value.trim();
      put(obj, key, t !== '' && isFinite(Number(t)) ? Number(t) : t);
    } }, props));
  const check = (label, note, checked, onchange, props) => h('label', { class: 'check' },
    h('input', Object.assign({ type: 'checkbox', checked, onchange: e => onchange(e.target.checked) }, props)),
    h('span', {}, label, note ? h('small', {}, note) : null));
  const select = (options, value, onchange) => h('select', { onchange: e => onchange(e.target.value) },
    options.map(([v, name]) => h('option', { value: v, selected: v === value }, name)));
  const removeButton = (what, onclick, disabled = false) => h('button',
    { disabled, type: 'button', class: 'remove', 'aria-label': 'Remove ' + what, title: 'Remove', onclick }, '✕');
  const block = name => (doc[name] = doc[name] || {});

  // ── reading a document ────────────────────────────────────────────────────
  function load(yamlText) {
    // CORE_SCHEMA leaves 2018-07-01 as the text somebody typed.
    const read = yamlText ? jsyaml.load(yamlText, { schema: jsyaml.CORE_SCHEMA }) : {};
    if (!read || typeof read !== 'object' || Array.isArray(read))
      throw new Error('this is not a PlotCall settings file');
    doc = read;
    const lab = block('labelling');
    if (!Array.isArray(lab.dates) || !lab.dates.length) lab.dates = [2018, 2024];
    if (!Array.isArray(doc.classes)) doc.classes = [{ id: 'class-1', name: '' }, { id: 'class-2', name: '' }];
    if (!doc.evidence) doc.evidence = { wayback: true, spectral_signature: true, time_series: 'dense',
                                        sentinel2_chips: true, reference_maps: true };
    pointsSection = shareSection = null;        // they speak of points in one mode, areas in the other
    for (const k of ['layers', 'experts', 'rules']) if (!Array.isArray(doc[k])) doc[k] = [];
    draw();
  }

  // ── the form ──────────────────────────────────────────────────────────────
  //: Dates and class ids are column names and values in the labels already
  //: saved, so once there are some they are locked.
  const locked = () => status.labels > 0 && text(block('project').campaign) === status.campaign;

  function draw() {
    // A redraw must not close what somebody has open.
    const open = new Set([...document.querySelectorAll('details[id][open]')].map(d => d.id));
    $('form').replaceChildren(...overridden(), ...[question(), classes(), modelMap(), evidence(), layers(),
                              people(), points(), share(), advanced()].filter(Boolean));
    for (const d of document.querySelectorAll('details[id]')) if (open.has(d.id)) d.open = true;
    refresh();
  }
  const section = (title, note, ...kids) => h('section', {},
    h('h2', {}, title, note ? h('small', {}, note) : null), ...kids);
  const help = (...kids) => h('p', { class: 'help' }, ...kids);
  const addButton = (label, id, onclick) => h('button', { type: 'button', class: 'add', id, onclick }, '+ ' + label);

  /** config.js wins over this file. Say so, or an edit here looks ignored. */
  function overridden() {
    const NAMES = { campaign: 'campaign name', title: 'title', heading: 'heading', experts: 'interpreters',
      manifest: 'batch list', sheetUrl: 'Google Sheet address', submitToken: 'submit token',
      eeAuthMode: 'Earth Engine connection', eeProject: 'Earth Engine project', eeClientId: 'OAuth client id',
      pointZoom: 'map zoom', cribsheetUrl: 'guidelines address' };
    const set = Object.entries(window.LABEL_APP_CONFIG || {})
      .filter(([k, v]) => k in NAMES && v !== 'api/labels' && v !== '' && !(Array.isArray(v) && !v.length));
    return set.length ? [h('p', { class: 'notice' }, 'config.js also sets the '
      + set.map(([k]) => NAMES[k]).join(', ') + ', and it wins. Changing '
      + (set.length > 1 ? 'those' : 'that') + ' here has no effect until you empty config.js.')] : [];
  }

  const onMap = () => block('labelling').mode === 'map';

  /** Which of the two apps this campaign opens. */
  function mode() {
    const lab = block('labelling');
    const kind = (value, label, note) => h('label', {},
      h('input', { type: 'radio', name: 'mode', value, checked: onMap() === (value === 'map'), disabled: locked(),
        onchange: () => {
          if (value === 'map') lab.mode = 'map'; else delete lab.mode;
          pointsSection = shareSection = null;            // it asks for areas in one, points in the other
          draw();
          document.querySelector('[name="mode"]:checked').focus();
        } }), h('b', {}, label), h('small', {}, note));
    return h('div', { class: 'choice' },
      kind('points', 'Label points', 'For validation and area estimates. One sampled point at a time'),
      kind('map', 'Improve a map', 'For training a model. Correct its map by drawing where it is wrong'));
  }

  /** One line per class of a raster: "10, Tree cover, #006400". */
  const valuesField = (label, obj) => field(label, h('textarea', {
    value: (Array.isArray(obj.values) ? obj.values : []).map(v => [v.value, text(v.label), v.colour].join(', ')).join('\n'),
    placeholder: '10, Tree cover, #006400',
    oninput: e => {
      const rows = e.target.value.split('\n').filter(s => s.trim()).map(line => {
        const p = line.split(',').map(s => s.trim());
        return { value: p[0] === '' ? '' : Number(p[0]), label: p.slice(1, -1).join(', '),
                 colour: p.length > 1 ? p[p.length - 1] : '' };
      });
      put(obj, 'values', rows.length ? rows : '');
    } }));

  function modelMap() {
    if (!onMap()) return null;
    const m = block('model_map');
    return section('The model’s map', 'optional',
      help('A GeoTIFF with one class per 10 m pixel, in a UTM projection. To open it for everyone on this computer, put it in '
        + 'app/layers/ and write layers/map.tif. Leave the address empty, and each person opens the file themselves.'),
      field('Address', input(m, 'url', { id: 'model-url', placeholder: 'layers/map.tif or https://…/map.tif' })),
      valuesField('What its values mean, one line per class: value, name, #colour. Not needed with a QGIS style file (.qml), chosen together with the map', m));
  }

  function question() {
    const p = block('project'), lab = block('labelling');
    const count = lab.dates.length;
    const kind = (n, label, note) => h('label', {},
      h('input', { type: 'radio', name: 'dates', value: String(n), checked: count === n, disabled: locked(),
        onchange: () => {
          lab.dates = n === 1 ? lab.dates.slice(-1) : ['', lab.dates[0]];
          draw();
          $('date0').focus();
        } }), h('b', {}, label), h('small', {}, note));
    const one = i => {
      const d = lab.dates[i];
      const isMap = d && typeof d === 'object';
      const value = isMap ? text(d.date !== undefined ? d.date : d.label) : text(d);
      return field(count === 1 ? 'Year or date' : i ? 'Now' : 'Before', h('input', {
        value, disabled: locked(), placeholder: 'e.g. 2018 or 2018-07-01', id: 'date' + i,
        oninput: e => {
          const t = e.target.value.trim();
          const v = /^\d{4}$/.test(t) ? Number(t) : t;
          if (isMap) {
            // The label names the column. Left as "2019" beside a new date it
            // would file 2020's answers under class_2019.
            if (/^\d{4}(-\d{2}){0,2}$/.test(text(d.label))) {
              delete d.label;
              const old = $('date-label' + i); if (old) old.closest('label').remove();
            }
            d.date = v;
          } else lab.dates[i] = v;
          refresh();
        } }));
    };
    return section('Your study', null,
      locked() ? h('p', { class: 'notice' }, 'This campaign already has ' + status.labels
        + (status.labels === 1 ? ' label' : ' labels') + ', so its name, dates and class codes are locked. '
        + 'To change them, start from an example.') : null,
      h('div', { class: 'grid' },
        field('Short name, no spaces', input(p, 'campaign', { id: 'campaign', disabled: locked(), placeholder: 'oslo-2024' })),
        field('Title', input(p, 'title', { placeholder: 'Land cover in Oslo' }))),
      mode(),
      h('div', { class: 'choice' }, kind(1, 'One date', 'What is here?'),
        kind(2, 'Two dates', 'What changed?')),
      h('div', { class: 'grid' }, lab.dates.map((d, i) => one(i))),
      lab.dates.map((d, i) => d && typeof d === 'object' && text(d.label)
        ? field((count === 1 ? 'Date' : i ? '"Now"' : '"Before"') + ' is called',
                input(d, 'label', { id: 'date-label' + i, disabled: locked() })) : null),
      count > 1 ? check('Also ask which year it changed', '', lab.ask_change_year !== false,
        on => put(lab, 'ask_change_year', on)) : null);
  }

  const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const PALETTE = ['#1b7837', '#f0a30a', '#d6336c', '#1c7ed6', '#a6761d', '#0ca678', '#7048e8', '#868e96'];

  //: app.css draws these three itself when the file names no colour.
  const BUILT_IN = { nature: '#2f9e44', cropland: '#f0a30a', artificial: '#d6336c' };
  const colourOf = c => /^#[0-9a-f]{6}$/i.test(text(c.colour)) ? c.colour
    : BUILT_IN[text(c.id).toLowerCase()] || '#888888';

  function classes() {
    const list = doc.classes;
    const plainCode = c => [c.name || c.id, slug(text(c.name || c.id))].includes(c.id);
    // A Sheet may hold labels this page cannot count.
    const follows = c => 'auto' in c ? c.auto
      : !locked() && !text(block('backend').sheet_url) && plainCode(c);
    const row = (c, i) => {
      const note = h('span', { class: 'code', hidden: plainCode(c) }, 'saved as ' + text(c.id));
      const id = h('input', { class: 'short', value: text(c.id), disabled: locked() && !('auto' in c), 'aria-label': 'Code',
        oninput: e => { c.auto = false; put(c, 'id', e.target.value.trim()); } });
      return h('div', { class: 'row' },
        h('input', { type: 'color', value: colourOf(c),
          'aria-label': 'Colour', oninput: e => put(c, 'colour', e.target.value) }),
        h('input', { class: 'mid', value: text(c.name || c.id), placeholder: 'Name', 'aria-label': 'Name',
          oninput: e => {
            // The code follows the name until labels depend on it. Otherwise
            // renaming "Nature" to "Bog" would go on writing Nature.
            if (follows(c)) c.id = slug(e.target.value);
            c.name = e.target.value;
            id.value = text(c.id);
            note.hidden = plainCode(c); note.textContent = 'saved as ' + text(c.id);
            refresh();
          } }),
        h('input', { class: 'long', value: text(c.hint), placeholder: 'What belongs in it',
          'aria-label': 'Description', oninput: e => put(c, 'hint', e.target.value) }),
        showCodes ? id : note, removeButton('class', () => { list.splice(i, 1); draw(); },
          locked() && !('auto' in c)));
    };
    return section('Classes', null,
      list.filter(c => c && typeof c === 'object').map(row),
      h('div', { class: 'row' }, addButton('Add a class', 'add-class', () => {
        const c = { id: '', name: '', colour: PALETTE[list.length % PALETTE.length] };
        // Not enumerable, so it never reaches the file.
        Object.defineProperty(c, 'auto', { value: true, writable: true });
        list.push(c); draw();
        const names = document.querySelectorAll('[aria-label="Name"].mid');
        names[names.length - 1].focus();
      })),
      doc.rules.length || text(block('project').cribsheet_url) ? h('p', { class: 'help', id: 'has-rules' },
        'Interpreters also see ' + [doc.rules.length ? doc.rules.length + ' written rules' : '',
          text(doc.project.cribsheet_url) ? 'a link to full guidelines' : ''].filter(Boolean).join(' and ')
          + ', made for the classes this file came with. ',
        h('button', { type: 'button', class: 'add', id: 'edit-rules', onclick: () => {
          $('advanced').open = true; $('rules').focus(); } }, 'Edit'), ' ',
        h('button', { type: 'button', class: 'add', id: 'drop-rules', onclick: () => {
          doc.rules = []; delete doc.project.cribsheet_url; draw(); } }, 'Remove')) : null,
      check('Show the codes written in the results', '', showCodes, v => { showCodes = v; draw(); }));
  }

  /** Whether this computer can reach Earth Engine, in the server's own words. */
  function eeStatus() {
    const e = status.earth_engine;
    if (!status.local) return 'Needs an Earth Engine account.';
    if (!e || (!e.ok && !e.error)) return 'Checking this computer’s Earth Engine login…';
    return e.ok ? 'Connected with this computer’s login.' : 'Not connected: ' + e.error;
  }

  function evidence() {
    const ev = doc.evidence;
    const maps = ev.reference_maps;
    const on = new Set(maps === true ? Object.keys(C.REFERENCE_MAPS) : Array.isArray(maps) ? maps : []);
    const series = ev.time_series === false || !ev.time_series ? 'off' : ev.time_series;
    const tile = (label, note, checked, onchange, props, extra) => h('label', { class: 'tile' },
      h('span', { class: 'head' }, h('input', Object.assign({ type: 'checkbox', checked,
        onchange: e => onchange(e.target.checked) }, props)), h('b', {}, label)),
      h('small', {}, note), extra);
    const toggle = (key, label, note) =>
      tile(label, note, ev[key] === true, v => put(ev, key, v), { id: 'ev-' + key });
    const fixed = tile('High-resolution imagery', 'Always there', true, () => {}, { disabled: true });
    fixed.classList.add('fixed');
    return section('Evidence', null,
      h('div', { class: 'tiles' }, fixed,
        toggle('wayback', 'Imagery archive', 'High-resolution, by date')),
      h('h3', {}, 'From Earth Engine'),
      h('p', { class: 'help', id: 'ee-status' }, eeStatus()),
      h('div', { class: 'tiles' },
        onMap() ? null : toggle('sentinel2_chips', 'Sentinel-2 chips', 'One small image a year'),
        onMap() ? null : toggle('spectral_signature', 'Spectral signature', 'Reflectance by band'),
        onMap() ? null : tile('Time series', 'NDVI, NDMI and NBR', series !== 'off',
          v => { ev.time_series = v ? 'annual' : 'off'; draw(); }, { id: 'ev-series' },
          series === 'off' ? null : select([['annual', 'One value a year'], ['dense', 'Every clear image']],
            series, v => put(ev, 'time_series', v))),
        tile('Reference maps', 'Existing land-cover maps', on.size > 0, v => {
          ev.reference_maps = v ? true : false; draw(); }, { id: 'ev-maps' })),
      h('details', { class: 'more', id: 'ev-more' }, h('summary', {}, 'Choose maps and years'),
        Object.entries(C.REFERENCE_MAPS).map(([id, m]) => check(m.name, '', on.has(id), v => {
          if (v) on.add(id); else on.delete(id);
          ev.reference_maps = on.size === 0 ? false : [...on];
          $('ev-maps').checked = on.size > 0;
          refresh();
        })),
        onMap() ? null : field('Years covered by the Sentinel-2 evidence', input(ev, 'years', { placeholder: '2017-2025' }))));
  }

  const LAYER_NAMES = { gee_image: 'Earth Engine image', gee_collection: 'Earth Engine collection',
    cog: 'Cloud-optimised GeoTIFF', xyz: 'Map tiles (XYZ)', wms: 'WMS server' };

  /** Change a layer's kind and drop what the new kind has no field for: a
   *  leftover the form does not show is an error nobody can clear. */
  function setKind(l, type) {
    const gee = type.startsWith('gee_');
    const keep = ['name', 'note', 'attribution', 'max_zoom'].concat(
      gee ? ['asset', 'bands'] : ['url'],
      gee || type === 'cog' ? ['min', 'max', 'palette', 'values'] : ['basemap'],
      type === 'gee_collection' ? ['reducer', 'start', 'end', 'per_date'] : [],
      type === 'wms' ? ['wms_layers'] : []);
    for (const k of Object.keys(l)) if (!keep.includes(k)) delete l[k];
    l.type = type;
    if (/\{year\}/.test(text(l.url))) l.per_date = true;
  }

  function layers() {
    const list = doc.layers;
    const card = (l, i) => {
      const gee = text(l.type).startsWith('gee_');
      const raster = gee || l.type === 'cog';
      const palette = Array.isArray(l.palette) ? l.palette.join(', ') : text(l.palette);
      return h('div', { class: 'layer' },
        h('div', { class: 'row' },
          input(l, 'name', { class: 'long', placeholder: 'Name', 'aria-label': 'Layer name' }),
          removeButton('layer', () => { list.splice(i, 1); draw(); })),
        h('div', { class: 'grid' },
          field('Kind', select(Object.entries(LAYER_NAMES), l.type, v => { setKind(l, v); draw(); })),
          gee ? field('Asset id', input(l, 'asset', { placeholder: 'ESA/WorldCover/v200' }))
              : field('Address', input(l, 'url', { oninput: e => {
                  // {year} means one layer per label date; nothing else to ask.
                  if (/\{year\}/.test(e.target.value)) l.per_date = true; else delete l.per_date;
                  put(l, 'url', e.target.value.trim());
                }, placeholder: l.type === 'xyz'
                  ? 'https://…/{z}/{x}/{y}.png' : l.type === 'cog' ? 'https://…/map.tif' : 'https://…/wms' })),
          l.type === 'wms' ? field('Layer name on the server', input(l, 'wms_layers')) : null,
          gee ? field('Band, or three for RGB', h('input', {
            value: Array.isArray(l.bands) ? l.bands.join(', ') : text(l.bands),
            oninput: e => put(l, 'bands', e.target.value.trim()) })) : null,
          l.type === 'gee_collection' ? field('Combine images by',
            select(C.REDUCERS.map(r => [r, r]), l.reducer || 'mosaic', v => put(l, 'reducer', v))) : null),
        raster ? h('div', { class: 'grid' },
          field('Minimum', number(l, 'min')), field('Maximum', number(l, 'max')),
          field('Palette', h('input', { value: palette, placeholder: '#ffffe5, #004529',
            oninput: e => put(l, 'palette', e.target.value.split(',').map(s => s.trim()).filter(Boolean).length
              ? e.target.value.split(',').map(s => s.trim()).filter(Boolean) : '') }))) : null,
        raster ? valuesField('Or, for a class map, one line per class: value, name, #colour', l) : null,
        l.type === 'gee_collection'
          ? check('One layer for each label date', 'Uses the images from that year', l.per_date === true,
              v => put(l, 'per_date', v || '')) : null,
        l.type === 'xyz' || l.type === 'wms'
          ? check('Offer it as a background map', '', l.basemap === true, v => put(l, 'basemap', v || '')) : null,
        l.type === 'cog' ? h('p', { class: 'help' },
          'In Web Mercator (EPSG:3857). On this computer, put the file in app/layers/ and write layers/map.tif. '
          + 'On another server, that server must allow other websites to read it.') : null);
    };
    return section('Your own maps', 'optional',
      list.length ? null : help('An Earth Engine asset, map tiles, WMS or a GeoTIFF, shown next to the point.'),
      list.filter(l => l && typeof l === 'object').map(card),
      addButton('Add a map', 'add-layer', () => { list.push({ name: '', type: 'gee_image' }); draw(); }));
  }

  function people() {
    const list = doc.experts;
    return section('Interpreters', null,
      list.filter(e => e && typeof e === 'object').map((e, i) => h('div', { class: 'row' },
        input(e, 'name', { class: 'long', placeholder: 'Name', 'aria-label': 'Name' }),
        showCodes ? input(e, 'id', { class: 'short', 'aria-label': 'Code' }) : null,
        removeButton('person', () => { list.splice(i, 1); draw(); }))),
      addButton('Add a person', 'add-person', () => {
        const used = new Set(list.map(e => text(e.id)));
        let n = 1; while (used.has('e' + n)) n++;
        list.push({ id: 'e' + n, name: '' }); draw(); }));
  }



  let pointsSection = null;

  /** Kept across redraws, which would otherwise drop the file just chosen. */
  function points() {
    return pointsSection || (pointsSection = makePoints());
  }

  function makePoints() {
    const map = onMap(), what = map ? 'Areas to look over' : 'Points', note = map ? 'optional' : null;
    if (!status.local) return section(what, note,
      help('This page cannot store points. ',
        h('a', { href: DOCS + 'guides/run-locally.md' }, 'Run PlotCall on your computer'),
        ' to add your own. "Try it" uses example points.'));
    const file = h('input', { type: 'file', id: 'points', accept: '.csv,.tsv,.geojson,.json' });
    const size = h('input', { type: 'number', value: '100', min: '1' });
    const split = h('input', { type: 'checkbox' }), replace = h('input', { type: 'checkbox' });
    const said = h('p', { role: 'status', id: 'points-said' });
    const add = h('button', { type: 'button', id: 'add-points', onclick: async () => {
      const f = file.files[0];
      const tell = (t, cls) => { said.textContent = t; said.className = cls; };
      if (!f) return tell('Choose a file first.', 'bad');
      add.disabled = true; tell('Adding…', '');
      // The points join whatever campaign is saved, so save this one first.
      if (yaml() !== savedText && !(await save())) {
        add.disabled = false;
        return tell('Fix the settings listed at the bottom first.', 'bad');
      }
      const r = await post('api/points', { name: f.name, text: await f.text(),
        per_batch: Number(size.value) || 100, split: split.checked, double_frac: 0.1, replace: replace.checked });
      add.disabled = false;
      if (!r.ok) return tell(r.error, 'bad');
      tell(r.points + (map ? ' areas' : ' points') + ' added in ' + r.batches + (r.batches === 1 ? ' batch. ' : ' batches. '), 'good');
      said.append(h('a', { href: 'label_app.html?batch=' + encodeURIComponent('batches/' + r.first) }, map ? 'Open the map' : 'Label them'));
    } }, map ? 'Add areas' : 'Add points');
    return section(what, note,
      map ? help('Each point is the middle of a 5 km square that people step through. Without any, they move around freely.') : null,
      help('A CSV with columns ', h('code', {}, 'id, lon, lat'), ' in degrees, or GeoJSON. From R: ',
        h('code', {}, 'st_transform(x, 4326)'), ', then ', h('code', {}, 'write.csv(…, row.names = FALSE)'), '.'),
      h('div', { class: 'row' }, file, add), said,
      h('details', { class: 'more', id: 'points-more' }, h('summary', {}, 'Batches and sharing'),
        map ? null : field('Points per batch', size),
        h('label', { class: 'check' }, split, h('span', {}, 'Share them out between interpreters',
          h('small', {}, 'One in ten is read twice, to measure agreement. Otherwise everyone labels all of them'))),
        h('label', { class: 'check' }, replace, h('span', {}, 'Hide this campaign’s earlier batches'))));
  }

  let shareSection = null;

  /** Kept across redraws for the same reason as the points. */
  function share() {
    if (!status.local) return null;
    return shareSection || (shareSection = makeShare());
  }

  const OPEN_PAGE = 'https://geethen.github.io/PlotCall/open.html';

  function makeShare() {
    const said = h('div', { role: 'status', id: 'share-said' });
    const tell = (...kids) => said.replaceChildren(...kids);
    const make = h('button', { type: 'button', id: 'make-file', onclick: async () => {
      if (yaml() !== savedText && !(await save()))
        return tell(h('p', { class: 'bad' }, 'Fix the settings listed at the bottom first.'));
      const r = await fetch('api/share').then(x => x.json())
        .catch(() => ({ ok: false, error: 'PlotCall is not answering. Is it still running in the terminal?' }));
      if (!r.ok) return tell(h('p', { class: 'bad' }, r.error[0].toUpperCase() + r.error.slice(1) + '.'));
      download(JSON.stringify(r.file), r.name, 'application/json');
      tell(h('p', { class: 'good' }, r.name + ' is in your downloads. Send it with this address:'),
        h('p', {}, h('a', { href: OPEN_PAGE, target: '_blank', rel: 'noopener' }, OPEN_PAGE)),
        h('p', { class: 'help' }, 'They open the page, choose the file and pick their name. '
          + (r.collects ? 'Labels go to your Google Sheet.' : 'When done, they press Export and send you the CSV.')
          + ' Anyone with the file can open the campaign.'),
        r.warnings.length ? h('ul', { class: 'help' }, r.warnings.map(w => h('li', {}, w + '.'))) : '');
    } }, 'Make the campaign file');
    const back = h('input', { type: 'file', id: 'collect', accept: '.csv', multiple: true, onchange: async e => {
      const files = await Promise.all([...e.target.files].map(async f => ({ name: f.name, text: await f.text() })));
      e.target.value = '';
      if (!files.length) return;
      const r = await post('api/collect', { files });
      if (!r.ok) return tell(h('p', { class: 'bad' }, r.error + '.'));
      await readStatus(); draw();
      tell(h('p', { class: 'good' }, r.added + ' new and ' + r.updated + ' updated labels, from '
        + r.people.length + (r.people.length === 1 ? ' person' : ' people') + '.'),
        h('p', { class: 'help' }, 'All labels are in ' + status.labels_file));
    } });
    return section('Share with labellers', 'optional',
      help('One file with these settings, the ' + (onMap() ? 'areas' : 'points') + ' and who labels which. Labellers skip this page.'),
      h('div', { class: 'row' }, make,
        h('label', { class: 'link' }, 'Add the labels they send back', back)), said);
  }

  function advanced() {
    const p = block('project'), b = block('backend'), ee = block('earth_engine'), m = block('map');
    const flags = Array.isArray(doc.flags) ? new Set(doc.flags) : new Set(Object.keys(C.FLAG_KEYS));
    return h('section', {}, h('details', { id: 'advanced' }, h('summary', {}, 'More settings'),
      field('Labelling rules, separated by an empty line. **bold**, *italic* and [links](https://…) work',
        h('textarea', { id: 'rules', value: doc.rules.map(text).join('\n\n'), rows: 8, oninput: e => {
          doc.rules = e.target.value.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean); refresh(); } })),
      field('Web address of your full guidelines', input(p, 'cribsheet_url')),
      h('h3', {}, 'Flags an interpreter can tick'),
      Object.keys(C.FLAG_KEYS).map(f => check(f.replace(/_/g, ' '), '', flags.has(f), v => {
        if (v) flags.add(f); else flags.delete(f);
        doc.flags = Object.keys(C.FLAG_KEYS).filter(x => flags.has(x)); refresh(); })),
      h('h3', {}, 'Collecting labels from several computers'),
      field('Google Sheet script address. Empty: labels stay on this computer', input(b, 'sheet_url')),
      field('Submit token, if the script has one', input(b, 'submit_token')),
      h('h3', {}, 'Earth Engine'),
      field('How to connect', select([['auto', 'Automatically'], ['service', 'The campaign’s service account only'],
        ['oauth', 'Each interpreter signs in'], ['off', 'Do not use Earth Engine']], text(ee.auth) || 'auto',
        v => put(ee, 'auth', v))),
      field('Google Cloud project', input(ee, 'project')),
      field('OAuth client id', input(ee, 'client_id')),
      field('Map zoom at each point, 1 to 22', number(m, 'point_zoom', { placeholder: '15' })),
      h('h3', {}, 'The file these settings make'), h('pre', { id: 'yaml' })));
  }

  // ── writing it back ───────────────────────────────────────────────────────
  function yaml() {
    const out = {};
    for (const [k, v] of Object.entries(doc)) {
      // An empty `evidence` means imagery only; no `evidence` means everything.
      if (k === 'evidence') { out[k] = v; continue; }
      const empty = v === null || (Array.isArray(v) ? !v.length && k !== 'flags'
        : typeof v === 'object' && !Object.keys(v).length);
      if (!empty) out[k] = v;
    }
    return '# plotcall.yaml, written by the setup page. Every setting: docs/configuration.md\n'
      + jsyaml.dump(out, { lineWidth: 88, noRefs: true });
  }

  /** The call panel, in miniature, from the same validated config the app uses. */
  function drawPreview(config) {
    const say = (tag, t) => h(tag, {}, t);
    const bar = colour => {
      // An attribute, not a style: the page's policy allows no inline styles.
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      for (const [k, v] of [['width', '100%'], ['height', '4'], ['rx', '2'], ['fill', colour]]) rect.setAttribute(k, v);
      svg.append(rect); return svg;
    };
    const dates = config.dates || [], cls = config.classes || [];
    const e = config.evidence || C.ALL_EVIDENCE;
    const points = config.mode !== 'map';
    const shown = ['High-resolution', !points && 'Model map', !points && 'Satellite embeddings', e.wayback && 'Archive', points && e.chips && 'Sentinel-2 chips',
      points && e.spectral && 'Spectral signature', points && e.series !== 'off' && (e.series === 'dense' ? 'Dense time series' : 'Annual time series'),
      e.maps.length && (e.maps.length + (e.maps.length === 1 ? ' reference map' : ' reference maps'))]
      .concat((config.layers || []).map(l => l.name)).filter(Boolean);
    $('preview').replaceChildren(...dates.flatMap((d, i) => [say('h4', 'Land cover in ' + d.label),
      h('div', { class: 'classes' }, cls.map(c => h('span', {}, bar(colourOf({ colour: c.colour, id: c.key })),
        c.name || '…', say('kbd', (i ? c.k2 : c.k) || '\u00a0'))))]),
      say('h4', 'Evidence'), h('ul', {}, shown.map(t => say('li', t))));
  }

  /** The validator speaks in setting names, for people editing the file. */
  const plain = e => e
    .replace(/^labelling\.dates\[(\d)\]: "" is not a date.*/, (m, i) =>
      doc.labelling.dates.length === 1 ? 'Fill in the date' : i === '0' ? 'Fill in the "Before" date' : 'Fill in the "Now" date')
    .replace(/^classes\[(\d+)\]\.id: required/, (m, i) => 'Class ' + (Number(i) + 1) + ' needs a name')
    .replace(/^layers\[(\d+)\]\.?(\w*): /, (m, i, k) => 'Map ' + (Number(i) + 1) + (k ? ', ' + k.replace('_', ' ') : '') + ': ')
    .replace(/^experts\[(\d+)\]\.?(\w*): /, (m, i) => 'Interpreter ' + (Number(i) + 1) + ': ');

  function refresh() {
    const t = yaml();
    const parsed = C.parse(t, jsyaml);
    const errors = parsed.errors.map(plain);
    if (!text(block('project').campaign)) errors.unshift('Give the study a short name');
    $('yaml').textContent = t;
    drawPreview(parsed.config);
    const saved = t === savedText;
    $('problems').replaceChildren(errors.length
      ? h('ul', { class: 'bad' }, errors.map(e => h('li', {}, e)))
      : h('p', { class: saved && status.local ? 'good' : '' }, !status.local ? 'Ready to try or download.'
          : saved ? 'Saved.' : 'Not saved yet.'));
    for (const id of ['save', 'download', 'try']) $(id).disabled = errors.length > 0;
    $('save').hidden = !status.local || saved;
    $('label').hidden = !status.local || !saved;
    return errors.length === 0;
  }

  async function post(path, body) {
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify(body) });
      return await r.json();
    } catch (err) { return { ok: false, error: 'PlotCall is not answering. Is it still running in the terminal?' }; }
  }

  async function save() {
    if (!refresh()) return false;
    const t = yaml();
    const r = await post('api/config', { yaml: t });
    if (!r.ok) { $('problems').replaceChildren(h('p', { class: 'bad' }, r.error)); return false; }
    savedText = t;
    await readStatus();
    draw();                        // the label count may lock another campaign
    return true;
  }
  $('save').addEventListener('click', () => save());
  $('try').addEventListener('click', () => {
    // The last preview's answers may be for other classes.
    for (const k of Object.keys(localStorage)) if (/:preview(:|$)/.test(k) && k !== C.PREVIEW_KEY) localStorage.removeItem(k);
    localStorage.setItem(C.PREVIEW_KEY, yaml());
    window.open('label_app.html?preview=1', 'plotcall-preview');
  });
  function download(contents, name, type) {
    const a = h('a', { href: URL.createObjectURL(new Blob([contents], { type })), download: name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('download').addEventListener('click', () => download(yaml(), 'plotcall.yaml', 'text/yaml'));
  function tryLoad(t) {
    try { load(t); } catch (err) {
      $('problems').replaceChildren(h('ul', {}, h('li', {}, 'Could not read that file: ' + err.message)));
    }
  }
  $('open').addEventListener('change', async e => { if (e.target.files[0]) tryLoad(await e.target.files[0].text()); });
  $('example').addEventListener('change', async e => {
    const name = e.target.value;
    e.target.value = '';
    if (!name) return;
    const r = await fetch(name); if (r.ok) tryLoad(await r.text());
  });
  window.addEventListener('beforeunload', e => {
    if (status.local && savedText !== null && yaml() !== savedText) e.preventDefault();
  });

  async function readStatus() {
    try {
      const r = await fetch('api/status');
      // Keep the slower Earth Engine answer this quick one does not have.
      if (r.ok) status = Object.assign(await r.json(), { earth_engine: status.earth_engine });
    } catch (err) { /* a published site: no local server, so no saving */ }
  }
  (async () => {
    await readStatus();
    const offer = [['plotcall.yaml', status.local ? 'The saved settings' : 'The standard settings']].concat(
      status.local ? status.examples.map(n => ['api/example?name=' + encodeURIComponent(n), 'Example: ' + n.replace(/-/g, ' ')])
                   : [['demo/one-date.yaml', 'Example: one date'], ['demo/change.yaml', 'Example: change']]);
    for (const [value, name] of offer) $('example').append(h('option', { value }, name));
    const r = await fetch('plotcall.yaml').catch(() => null);
    const t = r && r.ok ? await r.text() : '';
    tryLoad(t);
    savedText = yaml();
    refresh();
    if (status.local) {
      const ee = await fetch('api/status?ee=1').then(r => r.json()).catch(() => null);
      if (ee) { status.earth_engine = ee.earth_engine; $('ee-status').textContent = eeStatus(); }
    }
  })();
})();
