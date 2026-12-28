"""app/apps_script/Code.gs against a stand-in for the Google Sheet, in node."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")

HARNESS = r"""
const fs = require('fs'), vm = require('vm');
const grids = {};
function makeSheet(grid) {
const cell = (r, c) => ((grid[r - 1] || [])[c - 1] === undefined ? '' : grid[r - 1][c - 1]);
const range = (r, c, h = 1, w = 1) => {
  const self = new Proxy({
    getValues: () => Array.from({length: h}, (_, i) => Array.from({length: w}, (_, j) => cell(r + i, c + j))),
    getValue: () => cell(r, c),
    setValues: v => { if (v.length !== h || v[0].length !== w) throw new Error('range size');
      v.forEach((row, i) => row.forEach((x, j) => { (grid[r - 1 + i] = grid[r - 1 + i] || [])[c - 1 + j] = x; })); return self; },
    setValue: v => { (grid[r - 1] = grid[r - 1] || [])[c - 1] = v; return self; },
  }, { get: (t, k) => t[k] || (() => self) });
  return self;
};
const sheet = new Proxy({
  getLastRow: () => grid.length,
  getLastColumn: () => Math.max(0, ...grid.map(r => (r || []).length)),
  getMaxColumns: () => 1000, getMaxRows: () => 1000,
  getRange: range,
  appendRow: r => grid.push(r),
}, { get: (t, k) => t[k] || (() => sheet) });
return sheet;
}
let main = null;                       // the first sheet asked for holds the labels
const named = name => { main = main || name;
  grids[name] = grids[name] || (name === main ? JSON.parse(process.argv[1]) : []);
  return makeSheet(grids[name]); };
const book = { getSheetByName: named, insertSheet: named };
const output = t => ({ text: t, setMimeType() { return this; } });
const ctx = vm.createContext({
  SpreadsheetApp: { getActiveSpreadsheet: () => book, getActive: () => book, openById: () => book, flush() {} },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {}, hasLock: () => true }) },
  ContentService: { createTextOutput: output, MimeType: { JSON: 'j', CSV: 'c' } },
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
  Utilities: {}, Logger: { log() {} }, console,
});
vm.runInContext(fs.readFileSync('app/apps_script/Code.gs', 'utf8'), ctx);
const out = JSON.parse(process.argv[2]).map(c => c.rows
  ? JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(c) }, parameter: {} }).text)
  : (t => { try { return JSON.parse(t); } catch (e) { return t; } })(ctx.doGet({ parameter: c }).text));
console.log(JSON.stringify({ out, grid: grids[main] }));
"""


def run(calls, grid=()):
    got = subprocess.run([NODE, "-e", HARNESS, json.dumps(list(grid)), json.dumps(calls)],
                         cwd=ROOT, capture_output=True, text=True)
    assert got.returncode == 0, got.stderr
    return json.loads(got.stdout)


def label(point="p1", **more):
    return {"campaign": "demo", "batch_id": "b1", "point_id": point, "expert_id": "e1", **more}


def test_ping_says_it_takes_any_date():
    assert run([{"action": "ping"}])["out"][0]["dynamic_columns"] is True


def test_a_new_date_gets_its_own_column_and_comes_back():
    got = run([{"rows": [label(class_2020="forest", evil="x")]},
               {"action": "mine", "batch": "b1", "expert": "e1"}])
    header = got["grid"][0]
    assert header[-1] == "class_2020" and "evil" not in header
    assert got["out"][0]["ok"] is True
    assert got["out"][1]["rows"][0]["class_2020"] == "forest"


def test_an_existing_sheet_keeps_every_column_where_it_was():
    first = run([{"rows": [label(class_2018="Nature", class_2024="Cropland")]}])["grid"]
    later = run([{"rows": [label("p2", class_2030="Nature")]},
                 {"rows": [label("p1", class_2018="Artificial", class_2024="Cropland")]}], first)["grid"]
    width = len(first[0])
    assert later[0][:width] == first[0] and later[0][width:] == ["class_2030"]
    assert len(later) == 3
    at = first[0].index("class_2018")
    assert later[1][at] == "Artificial" and later[2][width] == "Nature"
