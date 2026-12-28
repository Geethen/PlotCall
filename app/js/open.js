// @ts-check
// open.html: a labeller's way in. Drop the campaign file, pick a name, label.
'use strict';
(() => {
  const C = window.PlotCallConfig, F = window.CampaignFile;
  const $ = id => document.getElementById(id);
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el[k] = v;
    }
    el.append(...kids.flat().filter(k => k !== null && k !== undefined));
    return el;
  }
  const say = t => { $('said').textContent = t; };
  const show = (...kids) => $('page').replaceChildren(h('div', {}, ...kids));
  const titleOf = config => config.title || config.campaign;

  function start() {
    const seen = F.list();
    show(
      h('h1', {}, 'Open your campaign'),
      h('p', { class: 'help' }, 'Use the file you were sent. Its name ends in .plotcall.json.'),
      h('label', { class: 'drop' }, h('b', {}, 'Choose the campaign file'), h('small', {}, 'or drop it here'),
        h('input', { type: 'file', id: 'file', accept: '.json', onchange: e => take(e.target.files[0]) })),
      seen.length ? h('h2', {}, 'Continue') : null,
      seen.map(f => h('button', { type: 'button', class: 'pick', onclick: () => who(f) },
        titleOf(C.parse(f.yaml, jsyaml).config) || 'Campaign',
        h('small', {}, 'file of ' + String(f.created).slice(0, 10)))));
  }

  async function take(file) {
    if (!file) return;
    say('');
    try {
      const f = F.parse(await file.text());
      if (!f) throw new Error(/\.ya?ml$/i.test(file.name)
        ? 'That is a settings file, without any points. Ask for the campaign file: its name ends in .plotcall.json.'
        : 'That is not a PlotCall campaign file.');
      if (await F.accept(f)) who(F.held(f.id));
    } catch (err) { say(err.message); }
  }

  function who(f) {
    say('');
    const { config } = C.parse(f.yaml, jsyaml);
    const go = (id, name) => {
      const key = 'recover-labels:expert:' + C.space(config.campaign, f.id);
      if (id) localStorage.setItem(key, JSON.stringify({ id, name }));
      else localStorage.removeItem(key);       // or the last person here would be taken for this one
      location.href = 'label_app.html?file=' + f.id;
    };
    const map = config.mode === 'map';
    const split = f.batches.some(b => Object.keys(b.assigned || {}).length);
    const total = f.batches.reduce((n, b) => n + (b.n || 0), 0);
    const count = id => split ? f.batches.reduce((n, b) => n + ((b.assigned || {})[id] || 0), 0) : total;
    show(
      h('h1', {}, titleOf(config)),
      h('p', { class: 'help' }, 'Who are you?'),
      (config.experts || []).map(e => h('button', { type: 'button', class: 'pick', onclick: () => go(e.id, e.name) },
        e.name, map && !total ? null : h('small', {}, count(e.id) + (map ? ' areas' : ' points')))),
      h('button', { type: 'button', class: 'add', onclick: () => go() },
        (config.experts || []).length ? 'My name is not here' : 'Start'), ' ',
      h('button', { type: 'button', class: 'add', onclick: start }, 'Open another file'));
  }

  for (const t of ['dragenter', 'dragover', 'dragleave', 'drop'])
    window.addEventListener(t, e => {
      e.preventDefault();
      document.body.classList.toggle('dragging', t === 'dragenter' || t === 'dragover');
    });
  window.addEventListener('drop', e => take(e.dataTransfer.files[0]));
  const asked = F.held(new URLSearchParams(location.search).get('file') || '');
  if (asked) who(asked); else start();
})();
