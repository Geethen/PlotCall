// Writes THIRD_PARTY_LICENSES.md: the licence of everything that ships in app/.
//
//   cd mapper && npm ci && cd .. && node tools/third_party_licenses.mjs
//
// Run it after changing mapper/package-lock.json or app/vendor/. It lists every
// package the map mode depends on, which is a little more than ends up in the build.
// `--check` only compares the package list, without node_modules.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'THIRD_PARTY_LICENSES.md');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'mapper/package-lock.json'), 'utf8'));

// Copied into the repository by hand rather than by npm.
const vendored = fs.readFileSync(path.join(ROOT, 'tools/vendored_licenses.md'), 'utf8').trim();

const packages = Object.entries(lock.packages)
  .filter(([where, p]) => where && !p.dev && !p.devOptional && !p.optional && !p.link)
  .map(([where, p]) => ({ where, name: where.split('node_modules/').pop(), version: p.version, licence: p.license }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'));
const row = (p) => `| ${p.name} | ${p.version} | ${p.licence ?? 'see text'} |`;
const table = [...new Set(packages.map(row))].join('\n');

if (process.argv.includes('--check')) {
  if (!fs.readFileSync(OUT, 'utf8').includes(`${table}\n`)) {
    console.error('THIRD_PARTY_LICENSES.md is out of date: run tools/third_party_licenses.mjs');
    process.exit(1);
  }
  process.exit(0);
}

const texts = new Map();          // text -> packages that carry it
const without = [];
for (const p of packages) {
  const dir = path.join(ROOT, 'mapper', p.where);
  const files = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|thirdparty)/i.test(f)
    && fs.statSync(path.join(dir, f)).isFile());
  if (!files.length) without.push(p);
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
    texts.set(text, [...(texts.get(text) ?? []), `${p.name} ${p.version}`]);
  }
}
const blocks = [...texts].map(([text, who]) =>
  `### ${[...new Set(who)].join(', ')}\n\n~~~text\n${text}\n~~~`);

fs.writeFileSync(OUT, `# Third-party licences

PlotCall itself is under the [MIT licence](LICENSE). It ships with the software below, under the
licences given here. Imagery and maps keep the terms of their providers.

Written by \`tools/third_party_licenses.mjs\`; do not edit by hand.

${vendored}

## Packages used by the map mode (\`app/map/\`)

| Package | Version | Licence |
| --- | --- | --- |
${table}

${without.length ? `These name their licence but include no licence file: ${without.map((p) => `${p.name} (${p.licence ?? 'unstated'})`).join(', ')}.\n\n` : ''}## Licence texts for those packages

${blocks.join('\n\n')}
`);
console.log(`${packages.length} packages; without a licence file: ${without.map((p) => `${p.name} ${p.licence}`).join(', ') || 'none'}`);
