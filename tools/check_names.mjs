// Every name the labelling app uses is defined in one of its files, once.
//
//   cd mapper && npm ci && cd .. && node tools/check_names.mjs
//
// The files in app/js/ share one global scope, so a misspelt or half-moved function
// is an error only when a reader reaches it. TypeScript (installed for mapper/) finds
// it here. Only names are checked; the app's types are not.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = fs.readFileSync(path.join(ROOT, 'app/label_app.html'), 'utf8');
const files = [...html.matchAll(/<script src="(js\/[^"]+)"/g)].map((m) => `app/${m[1]}`);
const tsc = spawnSync(process.execPath, [
  path.join(ROOT, 'mapper/node_modules/typescript/bin/tsc'), '--noEmit', '--allowJs', '--checkJs', '--strict', 'false',
  '--target', 'es2023', '--lib', 'es2023,dom,dom.iterable', '--types', '', '--pretty', 'false',
  'app/js/globals.d.ts', ...files], { cwd: ROOT, encoding: 'utf8' });
const lines = `${tsc.stdout}${tsc.stderr}`.split('\n');
// The app does not pass a full type check, so silence means that nothing ran.
if (!lines.some((l) => /error TS2339/.test(l))) {
  console.error('TypeScript did not check the app:\n' + lines.slice(0, 20).join('\n'));
  process.exit(2);
}
// Undefined names, and errors in the syntax (TS1064 is about types) or the command.
const bad = lines.filter((l) => /error TS(2304|2552|2503|1\d{3}|5\d{3}|6\d{3}|18003):/.test(l) && !/TS1064:/.test(l));
// A second function of the same name replaces the first without a word.
const seen = new Map();
for (const f of files) {
  for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8')
    .matchAll(/^(?:(?:async )?function\*? |const |let |var |class )([\w$]+)/gm)) {
    if (seen.has(m[1])) bad.push(`${f}: ${m[1]} is already defined in ${seen.get(m[1])}`);
    else seen.set(m[1], f);
  }
}
if (bad.length) {
  console.error(bad.join('\n'));
  process.exit(1);
}
console.log(`${files.length} files: every name is defined, once.`);
