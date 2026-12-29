// @ts-check
// A campaign file: one campaign's settings, points and assignments in one JSON
// file, made by "Share with labellers" on the setup page (src/plotcall/server.py builds it)
// and opened by a labeller on open.html or by dropping it on the app.
//
//   { plotcall_file: 1, id, version, created, yaml, batches: [{…manifest entry, data}] }
//
// `id` says which campaign, and stays the same when a newer file is made, so a
// labeller's saved labels are still theirs. `version` says which contents.
//
// The settings go in localStorage, because js/settings.js has to read them before
// the page is parsed. The points can be megabytes, so they go in Cache Storage.
'use strict';
window.CampaignFile = (() => {
  const CACHE = 'plotcall-files';
  const KEY = id => 'plotcall:file:' + id;
  const ID = /^[a-z0-9]{8,40}$/;
  const address = (id, file) => new URL('campaign-file/' + id + '/' + encodeURIComponent(file),
                                        document.baseURI).href;

  /** The file's contents, or null when `text` is something else entirely. */
  function parse(text) {
    let f;
    try { f = JSON.parse(text); } catch (e) { return null; }
    if (!f || typeof f !== 'object' || !('plotcall_file' in f)) return null;
    if (f.plotcall_file !== 1) throw new Error('This file was made by a newer PlotCall. Reload this page and try again.');
    if (!ID.test(f.id) || typeof f.yaml !== 'string' || !Array.isArray(f.batches)
        || !f.batches.every(b => b && typeof b.file === 'string' && b.data))
      throw new Error('This campaign file is damaged. Ask for it again.');
    return f;
  }

  function held(id) {
    if (!ID.test(id)) return null;
    try { return JSON.parse(localStorage.getItem(KEY(id)) || 'null'); } catch (e) { return null; }
  }

  /** Keep it in this browser. Labels already made are stored apart and stay. */
  async function store(f) {
    if (!window.caches) throw new Error('This browser is not letting the page store files. Leave private browsing, and open PlotCall from an https:// address.');
    const cache = await caches.open(CACHE);
    for (const b of f.batches)
      await cache.put(address(f.id, b.file), new Response(JSON.stringify(b.data)));
    const batches = f.batches.map(b => { const e = Object.assign({}, b); delete e.data; return e; });
    localStorage.setItem(KEY(f.id), JSON.stringify({ id: f.id, version: f.version, created: f.created,
                                                     yaml: f.yaml, batches }));
  }

  /** Check a parsed file and keep it. False when the labeller would rather keep the newer one they have. */
  async function accept(f) {
    const bad = PlotCallConfig.parse(f.yaml, jsyaml).errors;
    if (bad.length) throw new Error('This campaign file has a problem: ' + bad[0]);
    const old = held(f.id);
    if (old && String(old.created) > String(f.created)
        && !confirm('You have already opened a newer version of this campaign, from '
          + String(old.created).slice(0, 10) + '. Go back to this older one?')) return false;
    await store(f);
    return true;
  }

  async function batch(id, file) {
    const hit = await (await caches.open(CACHE)).match(address(id, file));
    if (!hit) throw new Error('This browser no longer has these points. Open the campaign file again.');
    return hit.text();
  }

  /** Every campaign this browser has opened, newest file first. */
  function list() {
    return Object.keys(localStorage).filter(k => k.startsWith('plotcall:file:'))
      .map(k => held(k.slice('plotcall:file:'.length))).filter(Boolean)
      .sort((a, b) => String(b.created).localeCompare(String(a.created)));
  }

  return { parse, accept, store, batch, held, list };
})();
