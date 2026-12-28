// Check configuration files with the app's own validator (app/js/settings.js).
//
//   node tools/check_config.js app/plotcall.yaml examples/*.yaml
//   node tools/check_config.js --deploy app/plotcall.yaml   also apply
//       app/config.js, and warn about what a published site is missing
'use strict';
const fs = require('fs');
const path = require('path');
const app = path.join(__dirname, '..', 'app');
const jsyaml = require(path.join(app, 'vendor', 'js-yaml.min.js'));
const Config = require(path.join(app, 'js', 'settings.js'));

const args = process.argv.slice(2);
const deploy = args.includes('--deploy');
let failed = false;
for (const file of args.filter(a => a !== '--deploy')) {
  const { config, errors } = Config.parse(fs.readFileSync(file, 'utf8'), jsyaml);
  if (!config.campaign && !errors.length) errors.push('project.campaign: required');
  for (const e of errors) console.log('::error::' + file + ': ' + e);
  failed = failed || errors.length > 0;
  if (!errors.length) console.log('ok  ' + file);
  if (deploy) warn(config);
}
process.exit(failed ? 1 : 0);

function warn(fromYaml) {
  global.window = {};
  require(path.join(app, 'config.js'));
  const c = Config.merge(fromYaml, window.LABEL_APP_CONFIG);
  const say = t => console.log('::warning::' + t);
  if (!c.sheetUrl)
    say('no backend.sheet_url: labels stay in each browser and have to be exported by hand');
  const e = c.evidence || Config.ALL_EVIDENCE;
  const mode = c.eeAuthMode || 'auto';
  const usesEe = e.spectral || e.chips || e.series !== 'off' || e.maps.length
    || (c.layers || []).some(l => l.type.startsWith('gee_'));
  if (!usesEe) return;
  if (mode === 'off') say('earth_engine.auth is off, but the evidence or layers need Earth Engine');
  else if (mode === 'oauth') say('earth_engine.auth is oauth: every interpreter signs in to Google');
  else if (!(c.eeTokenUrl || c.sheetUrl))
    say('Earth Engine layers have nothing to get a token from: set backend.sheet_url');
}
