// @ts-check
// plotcall.yaml -> the flat `window.LABEL_APP_CONFIG` the app reads.
//
// THIS FILE IS THE ONE DEFINITION OF WHAT plotcall.yaml MAY CONTAIN. The app,
// the setup page (js/setup.js) and CI all validate through `fromYaml`, so there
// is no second schema to drift. docs/configuration.md is the prose version.
//
// WHY A SYNCHRONOUS REQUEST. core.js is a classic script that reads its config
// at the top level (`const CFG = …`, then `CLASSES`, `ROSTER`), and boot.js
// `document.write`s this file straight after config.js so it runs in that gap.
// A `fetch` would resolve after core.js had already run on the defaults. A
// same-origin synchronous XHR of a few KB keeps the order without a build step.
//
// PRECEDENCE. config.js loads first; a value it sets (non-empty) WINS over the
// YAML, because live deployments override config.js through the
// LABEL_APP_CONFIG_JS secret and a shipped plotcall.yaml must never re-file
// their labels under another campaign. That only works if the SHIPPED config.js
// sets nothing: tests/test_settings.py holds it to that.
//
// FAILURE IS LOUD. A YAML file that is present but wrong records its errors in
// `window.LABEL_APP_CONFIG_ERRORS` and the app refuses to start. Falling back to
// the built-in legend would let a whole round be labelled on the wrong classes.
// That includes a key this file does not know: `evidense:` must not read as
// "evidence left at its default". A missing file (404) is not an error.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.PlotCallConfig = api;
    // setup.html loads this file for its functions and must not boot on it.
    if (!root.PLOTCALL_NO_BOOT) api.boot(root);
  }
})(typeof self !== 'undefined' ? self : this, function () {
  //: The built-in flags and their keys -- MUST MATCH `ALL_FLAGS` in core.js.
  const FLAG_KEYS = { unsure: 'U', uninterpretable: 'K', mixed: 'M',
                      imagery_gap: 'G', transient_change: 'T', interesting: 'R' };
  //: Flags that only mean something when two dates are compared.
  const TWO_DATE_FLAGS = ['transient_change'];
  //: Keys the app binds to something other than a class or a flag.
  const RESERVED = ['1', '2', '3', 'P'];
  //: ...and what the map mode binds besides (mapper/src/label/keys.ts).
  const RESERVED_MAP = ['V', 'B', 'Y', 'L', 'O'];
  //: What a campaign labels: listed points one by one, or areas drawn on a map
  //: with a model's help. Each is a page of its own.
  const MODES = { points: 'label_app.html', map: 'map_app.html' };
  //: Home row for the first date, bottom row for the second, minus every flag
  //: key above -- G, K and M are flags, so they are not in either row.
  const AUTO_KEYS = ['ASDFHJL', 'ZXCVBN'];
  //: With one date there is no second row to keep apart, so a longer legend
  //: runs on into the rest of the keyboard.
  const AUTO_KEYS_ONE_DATE = 'ASDFHJLZXCVBNQWEYIO';

  //: Groups of built-in Earth Engine reference layers, by the id used in
  //: `evidence.reference_maps`. `layers` are key prefixes/keys in EE_PRESETS.
  const REFERENCE_MAPS = {
    dynamic_world:  { name: 'Dynamic World (10 m, 2015 on)' },
    worldcover:     { name: 'ESA WorldCover (10 m, 2021)' },
    esri_landcover: { name: 'Esri annual land cover (10 m, 2017 on)' },
    forest:         { name: 'Forest: Hansen loss year, JRC forest 2020' },
    built:          { name: 'Built-up: Open Buildings, GHSL' },
    terrain_water:  { name: 'Terrain and water: slope, bare ground, surface water' }
  };

  const DEFAULT_DATES = [
    { label: '2018', slug: '2018', col: 'class_2018', date: '2018-07-01', year: 2018, hint: '' },
    { label: '2024', slug: '2024', col: 'class_2024', date: '2024-07-01', year: 2024, hint: '' }
  ];
  //: What a config with no `evidence:` block gets: everything, as before the
  //: block existed.
  const ALL_EVIDENCE = { wayback: true, spectral: true, series: 'dense',
                         chips: true, maps: Object.keys(REFERENCE_MAPS) };

  const TOP_KEYS = {
    project: ['campaign', 'title', 'heading', 'cribsheet_url', 'manifest'],
    labelling: ['mode', 'dates', 'ask_change_year'],
    classes: null, rules: null, flags: null, layers: null, experts: null,
    evidence: ['wayback', 'spectral_signature', 'time_series', 'sentinel2_chips',
               'reference_maps', 'years'],
    model_map: ['url', 'values'],
    backend: ['sheet_url', 'submit_token'],
    earth_engine: ['auth', 'project', 'client_id', 'token_url'],
    map: ['point_zoom']
  };
  const DATE_KEYS = ['label', 'date', 'hint'];
  const CLASS_KEYS = ['id', 'name', 'colour', 'hint', 'key', 'key2'];
  const EXPERT_KEYS = ['id', 'name'];
  const LAYER_KEYS = ['name', 'type', 'asset', 'url', 'wms_layers', 'bands', 'min',
    'max', 'palette', 'values', 'start', 'end', 'reducer', 'per_date', 'basemap',
    'attribution', 'note', 'max_zoom'];
  const LAYER_TYPES = ['gee_image', 'gee_collection', 'xyz', 'wms', 'cog'];
  const REDUCERS = ['mosaic', 'median', 'mean', 'mode', 'min', 'max', 'first'];

  function filled(v) {
    return v !== undefined && v !== null && v !== ''
      && !(Array.isArray(v) && v.length === 0);
  }

  //: js-yaml turns an unquoted `2018-07-01` into a Date, which String() would
  //: print in the reader's own timezone and locale.
  function str(v) {
    if (v === undefined || v === null) return '';
    if (v instanceof Date) return isNaN(+v) ? '' : v.toISOString().slice(0, 10);
    return String(v);
  }

  function isMap(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
  }

  /** Every key the block does not define, each with the nearest one it might
   *  have meant. */
  function unknownKeys(block, known, at, errors) {
    for (const k of Object.keys(block)) {
      if (known.includes(k)) continue;
      const near = known.find(n => editDistance(n, k) <= 2)
        || known.find(n => n.startsWith(k) || k.startsWith(n));
      errors.push((at ? at + '.' : '') + k + ': not a setting PlotCall knows'
        + (near ? '. Did you mean "' + near + '"?' : ' (known: ' + known.join(', ') + ')'));
    }
  }

  function editDistance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++)
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1,
                           row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  }

  //: The three classes app.css styles by hand. Anything else is prefixed, so a
  //: class called `on` or `flag` cannot collide with the app's own CSS classes.
  const STYLED = ['nature', 'cropland', 'artificial'];

  /** CSS-safe name for a class id: `Nature` -> `nature`, `Bare rock` -> `cls-bare-rock`. */
  function cssName(id) {
    const slug = str(id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return STYLED.includes(slug) ? slug : 'cls-' + slug;
  }

  /**
   * The YAML document as the flat keys core.js reads, plus what is wrong with it.
   * `errors` stop the app. Only keys the document sets are returned, so the
   * app's own defaults still apply to everything else.
   */
  function fromYaml(doc) {
    const out = {};
    const errors = [];
    if (!isMap(doc))
      return { config: out, errors: ['plotcall.yaml: expected a mapping at the top level'] };

    unknownKeys(doc, Object.keys(TOP_KEYS), '', errors);
    const block = name => {
      const b = doc[name];
      if (b === undefined || b === null) return {};
      if (!isMap(b)) { errors.push(name + ': expected indented "key: value" lines'); return {}; }
      unknownKeys(b, TOP_KEYS[name], name, errors);
      return b;
    };
    const project = block('project'), backend = block('backend');
    const ee = block('earth_engine'), map = block('map');
    const labelling = block('labelling'), evidence = block('evidence');
    const modelMap = block('model_map');
    const set = (k, v) => { if (filled(v)) out[k] = v; };

    set('campaign', str(project.campaign).trim());
    set('title', str(project.title));
    set('heading', str(project.heading));
    set('cribsheetUrl', url(project.cribsheet_url, 'project.cribsheet_url', errors));
    set('manifest', str(project.manifest));
    set('sheetUrl', str(backend.sheet_url).trim());
    set('submitToken', str(backend.submit_token));
    set('eeAuthMode', str(ee.auth));
    if (filled(ee.auth) && !['auto', 'service', 'oauth', 'off'].includes(str(ee.auth)))
      errors.push('earth_engine.auth: "' + str(ee.auth) + '" is not one of auto, service, oauth, off');
    set('eeProject', str(ee.project));
    set('eeClientId', str(ee.client_id));
    set('eeTokenUrl', str(ee.token_url));
    if (filled(map.point_zoom)) {
      const z = Number(map.point_zoom);
      if (!(z >= 1 && z <= 22)) errors.push('map.point_zoom: expected a number from 1 to 22');
      else out.pointZoom = z;
    }

    if (filled(doc.experts)) out.experts = parseExperts(doc.experts, errors);

    out.mode = filled(labelling.mode) ? str(labelling.mode) : 'points';
    if (!(out.mode in MODES)) {
      errors.push('labelling.mode: "' + out.mode + '" is not one of ' + Object.keys(MODES).join(', '));
      out.mode = 'points';
    }
    if (filled(modelMap.url) || filled(modelMap.values)) out.modelMap = parseModelMap(modelMap, errors);
    out.dates = labelling.dates === undefined || labelling.dates === null
      ? DEFAULT_DATES : parseDates(labelling.dates, errors);
    const twoDates = out.dates.length > 1;
    if (labelling.ask_change_year !== undefined) {
      if (typeof labelling.ask_change_year !== 'boolean')
        errors.push('labelling.ask_change_year: expected true or false');
      out.askChangeYear = labelling.ask_change_year !== false;
    }

    let flagIds = Object.keys(FLAG_KEYS);
    if (doc.flags !== undefined && doc.flags !== null) {
      if (!Array.isArray(doc.flags)) errors.push('flags: expected a list of flag ids');
      else {
        for (const f of doc.flags)
          if (!(f in FLAG_KEYS)) errors.push('flags: unknown flag "' + f + '" (known: '
            + Object.keys(FLAG_KEYS).join(', ') + ')');
        flagIds = doc.flags.filter(f => f in FLAG_KEYS);
      }
    }
    if (!twoDates) flagIds = flagIds.filter(f => !TWO_DATE_FLAGS.includes(f));
    out.flags = flagIds;

    if (doc.rules !== undefined && doc.rules !== null) {
      if (!Array.isArray(doc.rules)) errors.push('rules: expected a list of sentences');
      else out.rules = doc.rules.map(str);
    }
    if (doc.classes !== undefined) {
      const classes = parseClasses(doc.classes, flagIds, twoDates, errors, out.mode);
      if (classes) out.classes = classes;
    }
    if (doc.evidence !== undefined && doc.evidence !== null)
      Object.assign(out, parseEvidence(evidence, errors));
    if (doc.layers !== undefined && doc.layers !== null)
      out.layers = parseLayers(doc.layers, out.dates, errors);
    return { config: out, errors };
  }

  function url(v, at, errors) {
    const u = str(v).trim();
    // These become an href; `javascript:` must not.
    if (u && !/^https?:\/\//i.test(u)) { errors.push(at + ': expected a web address starting with https://'); return ''; }
    return u;
  }

  function parseExperts(list, errors) {
    if (!Array.isArray(list)) { errors.push('experts: expected a list'); return []; }
    const seen = new Set(), out = [];
    list.forEach((e, i) => {
      const at = 'experts[' + i + ']';
      if (!isMap(e)) { errors.push(at + ': expected {id: …, name: …}'); return; }
      unknownKeys(e, EXPERT_KEYS, at, errors);
      const id = str(e.id).trim();
      if (!id) { errors.push(at + '.id: required'); return; }
      // Two people under one id are one person in the agreement measurement.
      if (seen.has(id)) errors.push(at + '.id: "' + id + '" is used twice');
      seen.add(id);
      out.push({ id, name: str(e.name) || id });
    });
    return out;
  }

  /** `2018`, `2018-07` or `2018-07-01` as {iso, year}, or null. A bare year is
   *  mid-year: imagery "from 2018" should not favour January. */
  function parseWhen(v) {
    const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(str(v).trim());
    if (!m) return null;
    const iso = m[1] + '-' + (m[2] || '07') + '-' + (m[3] || (m[2] ? '15' : '01'));
    const d = new Date(iso + 'T00:00:00Z');
    // `2018-02-30` parses and rolls over to March; that is a typo, not a date.
    if (isNaN(+d) || d.toISOString().slice(0, 10) !== iso) return null;
    return { iso, year: Number(m[1]) };
  }

  function parseDates(list, errors) {
    if (!Array.isArray(list) || !list.length) {
      errors.push('labelling.dates: expected a list with one or two dates, e.g. [2024] or [2018, 2024]');
      return DEFAULT_DATES;
    }
    if (list.length > 2) {
      errors.push('labelling.dates: PlotCall labels one or two dates per sample, and '
        + list.length + ' are listed. For a longer series, run one campaign per pair of dates');
      return DEFAULT_DATES;
    }
    const out = [];
    list.forEach((raw, i) => {
      const at = 'labelling.dates[' + i + ']';
      const d = isMap(raw) ? raw : { date: raw };
      if (isMap(raw)) unknownKeys(raw, DATE_KEYS, at, errors);
      const when = parseWhen(d.date !== undefined ? d.date : d.label);
      if (!when) {
        errors.push(at + ': "' + str(d.date !== undefined ? d.date : d.label)
          + '" is not a date. Write 2018, 2018-07 or 2018-07-01');
        return;
      }
      const label = str(d.label).trim() || str(d.date);
      const slug = label.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (!slug) { errors.push(at + '.label: needs at least one letter or digit'); return; }
      if (slug.length > 40) { errors.push(at + '.label: use 40 characters or fewer'); return; }
      out.push({ label, slug, col: 'class_' + slug, date: when.iso, year: when.year,
                 hint: str(d.hint) });
    });
    if (out.length === 2) {
      if (out[0].slug.toLowerCase() === out[1].slug.toLowerCase())
        errors.push('labelling.dates: both dates are called "' + out[0].label
          + '", so their answers would share one column. Give them different labels');
      if (out[0].date >= out[1].date)
        errors.push('labelling.dates: list the earlier date first');
    }
    return out.length ? out : DEFAULT_DATES;
  }

  function parseEvidence(ev, errors) {
    const bool = k => {
      if (ev[k] === undefined || ev[k] === null) return false;
      if (typeof ev[k] !== 'boolean') errors.push('evidence.' + k + ': expected true or false');
      return ev[k] === true;
    };
    const e = { wayback: bool('wayback'), spectral: bool('spectral_signature'),
                series: 'off', chips: bool('sentinel2_chips'), maps: [] };
    // YAML 1.1 readers turn `off` into false, so both spellings are accepted.
    const ts = ev.time_series;
    if (ts === false || ts === undefined || ts === null) e.series = 'off';
    else if (['off', 'annual', 'dense'].includes(ts)) e.series = ts;
    else errors.push('evidence.time_series: expected off, annual or dense');

    const maps = ev.reference_maps;
    if (maps === true) e.maps = Object.keys(REFERENCE_MAPS);
    else if (Array.isArray(maps)) {
      for (const m of maps) if (!(m in REFERENCE_MAPS))
        errors.push('evidence.reference_maps: unknown map "' + m + '" (known: '
          + Object.keys(REFERENCE_MAPS).join(', ') + ')');
      e.maps = maps.filter(m => m in REFERENCE_MAPS);
    } else if (maps !== undefined && maps !== null && maps !== false)
      errors.push('evidence.reference_maps: expected true, false or a list of map ids');

    const out = { evidence: e };
    if (filled(ev.years)) {
      const m = /^(\d{4})\s*-\s*(\d{4})$/.exec(str(ev.years));
      const a = m ? Number(m[1]) : 0, b = m ? Number(m[2]) : 0;
      if (!m || a > b) errors.push('evidence.years: expected a range such as 2017-2025');
      else if (a < 2017) errors.push('evidence.years: Sentinel-2 surface reflectance starts in 2017');
      else if (b - a > 20) errors.push('evidence.years: at most 20 years');
      else out.evidenceYears = Array.from({ length: b - a + 1 }, (_, i) => a + i);
    }
    return out;
  }

  /** `#1a9850`, `1a9850` or a plain CSS colour name; anything else is refused,
   *  because legends write it into a style attribute. */
  function colour(v) {
    const s = str(v).trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(s)) return '#' + s.replace('#', '').toLowerCase();
    if (/^[a-zA-Z]{3,24}$/.test(s)) return s.toLowerCase();
    return null;
  }

  function parseLayers(list, dates, errors) {
    if (!Array.isArray(list)) { errors.push('layers: expected a list'); return []; }
    const out = [];
    list.forEach((l, i) => {
      const at = 'layers[' + i + ']';
      const before = errors.length;
      if (!isMap(l)) { errors.push(at + ': expected a mapping with name and type'); return; }
      unknownKeys(l, LAYER_KEYS, at, errors);
      const name = str(l.name).trim();
      if (!name) errors.push(at + '.name: required');
      if (!LAYER_TYPES.includes(l.type)) {
        errors.push(at + '.type: expected one of ' + LAYER_TYPES.join(', '));
        return;
      }
      const gee = l.type.startsWith('gee_');
      const layer = { key: 'user' + i, name, type: l.type, note: str(l.note),
                      attribution: str(l.attribution) };
      if (gee) {
        layer.asset = str(l.asset).trim();
        if (!/^[A-Za-z0-9_\-/.:]+$/.test(layer.asset))
          errors.push(at + '.asset: needs an Earth Engine asset id, e.g. ESA/WorldCover/v200');
      } else {
        layer.url = str(l.url).trim();
        checkLayerUrl(layer, l, at, errors);
      }
      layer.bands = (Array.isArray(l.bands) ? l.bands : str(l.bands).split(','))
        .map(b => str(b).trim()).filter(Boolean);
      if (layer.bands.length && layer.bands.length !== 1 && layer.bands.length !== 3)
        errors.push(at + '.bands: use one band, or three for red, green, blue');
      for (const k of ['min', 'max']) {
        if (!filled(l[k])) continue;
        layer[k] = Number(l[k]);
        if (!isFinite(layer[k])) errors.push(at + '.' + k + ': expected a number');
      }
      if (filled(l.palette)) {
        const pal = (Array.isArray(l.palette) ? l.palette : str(l.palette).split(','));
        layer.palette = pal.map(colour);
        if (layer.palette.includes(null))
          errors.push(at + '.palette: every entry must be a #rrggbb colour. Quote it: "#1a9850"');
      }
      if (filled(l.values)) layer.values = parseValues(l.values, at, errors);
      if (l.type === 'cog' && layer.palette
          && (layer.min === undefined || layer.max === undefined))
        errors.push(at + ': a cog layer with a palette also needs min and max');
      for (const k of ['start', 'end']) {
        if (!filled(l[k])) continue;
        const w = parseWhen(l[k]);
        if (!w) errors.push(at + '.' + k + ': write 2024 or 2024-06-01');
        // `end: 2024` means the whole of 2024; Earth Engine's end is exclusive.
        else if (/^\d{4}$/.test(str(l[k]).trim()))
          layer[k] = (k === 'start' ? w.year : w.year + 1) + '-01-01';
        else layer[k] = w.iso;
      }
      if (layer.start && layer.end && layer.start >= layer.end)
        errors.push(at + ': start must be before end');
      layer.reducer = str(l.reducer) || 'mosaic';
      if (!REDUCERS.includes(layer.reducer))
        errors.push(at + '.reducer: expected one of ' + REDUCERS.join(', '));
      if (filled(l.max_zoom)) {
        layer.maxZoom = Number(l.max_zoom);
        if (!(layer.maxZoom >= 1 && layer.maxZoom <= 24))
          errors.push(at + '.max_zoom: expected a number from 1 to 24');
      }
      layer.basemap = l.basemap === true;
      if (layer.basemap && !['xyz', 'wms'].includes(l.type))
        errors.push(at + '.basemap: only xyz and wms layers can be a basemap');

      if (l.per_date === true) {
        const template = /\{year\}/.test(layer.url || '');
        if (l.type !== 'gee_collection' && !template)
          errors.push(at + '.per_date: needs a gee_collection, or {year} in the url');
        if (errors.length > before) return;
        dates.forEach((d, j) => out.push(Object.assign({}, layer, {
          key: layer.key + '_' + j, name: name + ' ' + d.label, endYear: d.year,
          url: layer.url && layer.url.replace(/\{year\}/g, String(d.year)),
          start: d.year + '-01-01', end: (d.year + 1) + '-01-01' })));
        return;
      }
      if (/\{year\}/.test(layer.url || ''))
        errors.push(at + '.url: {year} needs per_date: true');
      if (errors.length > before) return;
      if (layer.end)
        layer.endYear = new Date(+new Date(layer.end + 'T00:00:00Z') - 86400000).getUTCFullYear();
      out.push(layer);
    });
    return out;
  }

  function checkLayerUrl(layer, l, at, errors) {
    const u = layer.url;
    if (!u) { errors.push(at + '.url: required'); return; }
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(u);
    if (absolute && !/^https:\/\//i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(u))
      errors.push(at + '.url: must start with https:// (browsers block http:// tiles, '
        + 'and gs:// or s3:// addresses need their https form)');
    if (l.type === 'xyz' && !(/\{z\}/.test(u) && /\{x\}/.test(u) && /\{-?y\}/.test(u)))
      errors.push(at + '.url: an xyz layer needs {z}, {x} and {y} in its url');
    if (/\{-y\}/.test(u))
      errors.push(at + '.url: {-y} (TMS order) is not supported; use the {y} version');
    if (l.type === 'wms') {
      layer.wmsLayers = str(l.wms_layers).trim();
      if (!layer.wmsLayers) errors.push(at + '.wms_layers: required, the layer name(s) on the WMS server');
    }
  }

  /** The model's own map in the map mode: where it is, and what its values mean. */
  function parseModelMap(m, errors) {
    const out = { url: str(m.url).trim(), values: [] };
    if (/^[a-z][a-z0-9+.-]*:/i.test(out.url) && !/^https:\/\//i.test(out.url)
        && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(out.url))
      errors.push('model_map.url: must start with https://, or be a file beside the app');
    if (filled(m.values)) {
      out.values = parseValues(m.values, 'model_map', errors);
      const seen = new Set();
      for (const v of out.values) {
        if (v.value < 0 || v.value > 254) errors.push('model_map.values: ' + v.value + ' is outside 0 to 254');
        if (seen.has(v.value)) errors.push('model_map.values: ' + v.value + ' is listed twice');
        seen.add(v.value);
      }
    }
    return out;
  }

  function parseValues(list, at, errors) {
    if (!Array.isArray(list)) { errors.push(at + '.values: expected a list'); return []; }
    return list.map((v, i) => {
      const here = at + '.values[' + i + ']';
      if (!isMap(v)) { errors.push(here + ': expected {value, label, colour}'); return null; }
      unknownKeys(v, ['value', 'label', 'colour'], here, errors);
      const n = Number(v.value), c = colour(v.colour);
      if (!filled(v.value) || !Number.isInteger(n)) errors.push(here + '.value: expected a whole number');
      if (!c) errors.push(here + '.colour: expected "#rrggbb"');
      return { value: n, label: str(v.label) || str(v.value), colour: c };
    }).filter(Boolean);
  }

  function parseClasses(list, flagIds, twoDates, errors, mode) {
    if (!Array.isArray(list) || list.length < 2) {
      errors.push('classes: expected a list of at least 2 classes');
      return null;
    }
    const taken = new Map();   // KEY -> what holds it
    for (const r of mode === 'map' ? RESERVED.concat(RESERVED_MAP) : RESERVED) taken.set(r, 'a built-in shortcut');
    for (const f of flagIds) taken.set(FLAG_KEYS[f], 'the "' + f + '" flag');
    const ids = new Set(), css = new Set();
    const out = [];
    list.forEach((c, i) => {
      const at = 'classes[' + i + ']';
      if (!isMap(c)) { errors.push(at + ': expected a mapping'); return; }
      unknownKeys(c, CLASS_KEYS, at, errors);
      const id = str(c.id).trim();
      if (!id) { errors.push(at + '.id: required'); return; }
      if (ids.has(id)) errors.push(at + '.id: duplicate class id "' + id + '"');
      // `transition` joins two ids with this, and it has to split back apart.
      if (id.includes('->')) errors.push(at + '.id: must not contain "->"');
      ids.add(id);
      if (filled(c.colour) && !/^#[0-9a-fA-F]{6}$/.test(str(c.colour)))
        errors.push(at + '.colour: "' + str(c.colour) + '" is not a #rrggbb colour');
      if (c.colour === null)
        errors.push(at + '.colour: is empty. YAML reads an unquoted # as a comment; write "#2f9e44" in quotes');
      // `Grass (wet)` and `Grass wet` are two classes and one slug.
      let name = cssName(id);
      if (name === 'cls-' || css.has(name)) name = 'cls-n' + i;
      css.add(name);
      out.push({ key: id, name: str(c.name) || id, hint: str(c.hint),
                 css: name, colour: filled(c.colour) ? str(c.colour) : '',
                 k: claim(c.key, at + '.key'),
                 k2: twoDates ? claim(c.key2, at + '.key2') : '' });
    });

    function claim(key, at) {
      if (!filled(key)) return '';
      const k = str(key).toUpperCase();
      if (!/^[A-Z]$/.test(k)) { errors.push(at + ': "' + str(key) + '" must be a single letter'); return ''; }
      if (taken.has(k)) { errors.push(at + ': "' + k + '" is already used by ' + taken.get(k)); return ''; }
      taken.set(k, at);
      return k;
    }
    // Then the automatic keys, in order, skipping anything already taken. A
    // legend longer than the keyboard row is not an error: the classes past the
    // end are chosen with the mouse and simply show no key.
    const pools = twoDates ? [['k', AUTO_KEYS[0]], ['k2', AUTO_KEYS[1]]]
                           : [['k', AUTO_KEYS_ONE_DATE]];
    for (const [slot, pool] of pools) {
      const free = pool.split('').filter(k => !taken.has(k));
      for (const c of out) {
        if (c[slot] || !free.length) continue;
        c[slot] = free.shift();
        taken.set(c[slot], c.key);
      }
    }
    return out;
  }

  /** YAML first, then every value config.js actually sets. See PRECEDENCE above. */
  function merge(fromYamlConfig, legacy) {
    const out = Object.assign({}, fromYamlConfig);
    for (const [k, v] of Object.entries(legacy || {})) if (filled(v)) out[k] = v;
    return out;
  }

  /** The YAML text through a parser and `fromYaml`; a syntax error is one more
   *  error rather than an exception. */
  function parse(text, jsyaml) {
    // CORE_SCHEMA leaves dates as the text that was typed. The default turns
    // 2018-02-30 into the 2nd of March before `parseWhen` can refuse it.
    try { return fromYaml(jsyaml.load(text, { schema: jsyaml.CORE_SCHEMA })); }
    catch (err) {
      return { config: {}, errors: ['plotcall.yaml could not be read: '
        + (err && err.message ? err.message : err)] };
    }
  }

  //: Where setup.html leaves the settings its "Try it" button opens.
  const PREVIEW_KEY = 'plotcall:preview';

  /** `?demo=<name>` runs app/demo/<name>.yaml; `?preview=1` runs what the setup
   *  page is holding, unsaved. Neither can reach a campaign: see `demoConfig`. */
  function demoSource(search) {
    const q = new URLSearchParams(search);
    if (q.get('preview') === '1') return { preview: true };
    if (/^[a-z0-9]{8,40}$/.test(q.get('file') || '')) return { file: q.get('file') };
    const name = q.get('demo') || '';
    return /^[a-z0-9-]{1,40}$/.test(name) ? { url: 'demo/' + name + '.yaml', name } : null;
  }

  //: Settings a link may set, `?zoom=14`, so one deployed page can serve several
  //: campaigns. The second list is GeoLibre's and older spellings of the same.
  const LINK_KEYS = ['sheetUrl', 'manifest', 'campaign', 'eeProject', 'eeClientId',
                     'submitToken', 'eeAuthMode', 'eeTokenUrl'];
  const LINK_ALSO = { eeAuth: 'eeAuthMode', ee_project_id: 'eeProject', ee_client_id: 'eeClientId' };
  //: Where labels are sent and points are read from. Anybody can write a link, so
  //: these may only name this same site, or exactly what is configured. (Not "the
  //: same host": everybody's Google Sheet script is on script.google.com.)
  const LINK_PLACES = ['sheetUrl', 'eeTokenUrl', 'manifest', 'batch'];

  /** Apply the page's own address to `config`.
   *  @return {string[]} what it asked for and may not have; then nothing is applied */
  function fromLink(config, href) {
    const here = new URL(href), q = here.searchParams;
    const at = v => { try { return new URL(v, here); } catch (e) { return null; } };
    const allowed = k => {
      const to = at(q.get(k));
      if (!to) return false;
      if (to.protocol === here.protocol && to.host === here.host) return true;
      if (k !== 'batch') return !!config[k] && to.href === (at(config[k]) || {}).href;
      const list = config.manifest && at(config.manifest);
      return !!list && to.href.startsWith(new URL('.', list).href);
    };
    const refused = LINK_PLACES.filter(k => q.get(k) && !allowed(k));
    if (refused.length)
      return refused.map(k => 'The link that opened this page asks for another address (' + k + '='
        + q.get(k) + '), which could send your labels to somebody else. Open the page without it, '
        + 'or ask your coordinator for a new link');
    for (const k of LINK_KEYS) if (q.get(k)) config[k] = q.get(k);
    for (const k of Object.keys(LINK_ALSO)) if (q.get(k)) config[LINK_ALSO[k]] = q.get(k);
    if (q.get('zoom')) config.pointZoom = Number(q.get('zoom'));
    return [];
  }

  /** The same configuration with nowhere to send a label: its own campaign name,
   *  the bundled points, and no backend. Earth Engine keeps its token source. */
  function demoConfig(config, name) {
    return Object.assign({}, config, {
      demo: true, campaign: name, manifest: 'demo/index.json',
      eeTokenUrl: config.eeTokenUrl || config.sheetUrl || '',
      sheetUrl: '', submitToken: '' });
  }

  /** The name a campaign's labels are stored under in this browser. Two studies
   *  sent out as files may both be called "forest", on one site. */
  function space(campaign, fileId) {
    return fileId ? campaign + '~' + fileId : campaign;
  }

  /** A campaign opened from a file (js/campaign_file.js). Nothing of the site it
   *  is opened on applies: not its Sheet, its people or its batches. */
  function bootFile(win, id) {
    let f = null;
    try { f = JSON.parse(win.localStorage.getItem('plotcall:file:' + id) || 'null'); } catch (e) { /* below */ }
    if (!f) {
      win.LABEL_APP_CONFIG = {};
      win.LABEL_APP_CONFIG_ERRORS = ['This browser does not have that campaign. Open its file again at '
        + new URL('open.html', win.location.href).href];
      return;
    }
    const parsed = parse(f.yaml, win.jsyaml);
    win.LABEL_APP_CONFIG = Object.assign(parsed.config, { fileId: f.id, fileVersion: f.version,
                                                          fileBatches: f.batches });
    win.LABEL_APP_CONFIG_ERRORS = parsed.errors;
  }

  /** Each mode has its page, and a link to either opens the right one: the Setup
   *  page, open.html and old bookmarks need not know which it is.
   *  @return {boolean} true when the browser is on its way to the other page */
  function toItsPage(win, mode) {
    const here = /(label|map)_app\.html$/.exec(win.location.pathname);
    const page = MODES[mode] || MODES.points;
    if (!here || here[0] === page) return false;
    win.location.replace(page + win.location.search + win.location.hash);
    return true;
  }

  function boot(win) {
    read(win);
    // Nothing on this page may start on settings meant for the other one.
    if (toItsPage(win, win.LABEL_APP_CONFIG.mode)) win.PLOTCALL_LEAVING = true;
  }

  function read(win) {
    const legacy = win.LABEL_APP_CONFIG || {};
    const demo = demoSource(win.location.search);
    if (demo && demo.file) return bootFile(win, demo.file);
    const errors = [];
    let parsed = { config: {}, errors: [] };
    try {
      const xhr = new XMLHttpRequest();
      if (demo && demo.preview) {
        const held = win.localStorage.getItem(PREVIEW_KEY);
        if (!held) errors.push('Nothing to preview. Open the setup page and press "Try it"');
        else parsed = parse(held, win.jsyaml);
      } else {
        xhr.open('GET', (demo ? demo.url : 'plotcall.yaml') + '?v=' + Date.now(), false);
        xhr.send();
      }
      if (demo && demo.preview) { /* read above */ } else if (xhr.status === 200) {
        if (!win.jsyaml) errors.push('plotcall.yaml found, but vendor/js-yaml.min.js did not load');
        else parsed = parse(xhr.responseText, win.jsyaml);
      } else if (demo) {
        errors.push('There is no demo called "' + demo.name + '"');
      } else if (xhr.status !== 404 && xhr.status !== 0) {
        errors.push('plotcall.yaml: the server answered ' + xhr.status);
      }
    } catch (err) {
      errors.push('plotcall.yaml: ' + (err && err.message ? err.message : err));
    }
    // A demo takes only the connection from config.js, never a campaign's
    // name, people or legend.
    const merged = demo
      ? demoConfig(merge(parsed.config, { eeTokenUrl: legacy.eeTokenUrl, sheetUrl: legacy.sheetUrl,
                                          localServer: legacy.localServer }),
                   demo.preview ? 'preview' : 'demo-' + demo.name)
      : merge(parsed.config, legacy);
    // Without a name the labels would be filed under the app's fallback, beside
    // whatever other campaign forgot too.
    if (parsed.config.dates && !merged.campaign && !parsed.errors.length)
      errors.push('project.campaign: required, a short name stored on every label');
    // Nothing in a link may re-point a demo or a campaign file.
    if (!demo) errors.push(...fromLink(merged, win.location.href));
    win.LABEL_APP_CONFIG = merged;
    win.LABEL_APP_CONFIG_ERRORS = errors.concat(parsed.errors);
  }

  return { fromYaml, parse, merge, boot, fromLink, demoSource, demoConfig, space, PREVIEW_KEY, cssName, parseWhen, MODES, FLAG_KEYS, AUTO_KEYS,
           STYLED, DEFAULT_DATES, ALL_EVIDENCE, REFERENCE_MAPS, LAYER_TYPES, REDUCERS };
});
