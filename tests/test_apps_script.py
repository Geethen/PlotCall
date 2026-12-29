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
const ASKED = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const fs = require('fs'), vm = require('vm');
const grids = {}, marked = {};           // `marked`: cells written as text
const grids_name = g => Object.keys(grids).find(k => grids[k] === g);
function makeSheet(grid) {
const cell = (r, c) => ((grid[r - 1] || [])[c - 1] === undefined ? '' : grid[r - 1][c - 1]);
const range = (r, c, h = 1, w = 1) => {
  const self = new Proxy({
    getValues: () => Array.from({length: h}, (_, i) => Array.from({length: w}, (_, j) => cell(r + i, c + j))),
    getValue: () => cell(r, c),
    setValues: v => { if (v.length !== h || v[0].length !== w) throw new Error('range size');
      v.forEach((row, i) => row.forEach((x, j) => {
      if (typeof x === 'string' && x[0] === "'") {               // as Sheets does: "keep this as text"
        marked[r - 1 + i + ',' + (c - 1 + j) + ',' + grids_name(grid)] = x; x = x.slice(1); }
      (grid[r - 1 + i] = grid[r - 1 + i] || [])[c - 1 + j] = x; })); return self; },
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
  grids[name] = grids[name] || (name === main ? ASKED.grid : []);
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
const out = ASKED.calls.map(c => c.rows
  ? JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(c) }, parameter: {} }).text)
  : (t => { try { return JSON.parse(t); } catch (e) { return t; } })(ctx.doGet({ parameter: c }).text));
const asWritten = name => (grids[name] || []).map((r, i) => r.map((x, j) => marked[i + ',' + j + ',' + name] || x));
const raw = ASKED.raw;
console.log(JSON.stringify({ out, grid: raw ? asWritten(main) : grids[main], log: asWritten('activity') }));
"""


def run(calls, grid=(), raw=False):
    got = subprocess.run([NODE, "-e", HARNESS], cwd=ROOT,
                         # Not as arguments: Windows limits a command's length.
                         input=json.dumps({"grid": list(grid), "calls": calls, "raw": raw}),
                         capture_output=True, encoding="utf-8")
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


def drawn(point="m1", at="2026-01-01T10:00:00Z", **more):
    return label(point, batch_id="map", labelled_at=at, epsg=32632, geometry="POLYGON((1 2))", **more)


def mine(got):
    return {r["point_id"]: r for r in got["rows"]}


ASK = {"action": "mine", "campaign": "demo", "batch": "map", "expert": "e1"}


def test_a_long_outline_comes_back_whole():
    long = "7:" + ",".join(str(i) for i in range(15_000))
    out = run([{"rows": [drawn(cell_mask=long, notes="=1+1")]}, ASK, {"action": "export"}])["out"]
    row = mine(out[1])["m1"]
    assert row["cell_mask"] == long and row["notes"] == "=1+1" and row["geometry"] == "POLYGON((1 2))"
    assert long in out[2]


def test_the_newest_wins_and_a_deletion_travels():
    gone = {"campaign": "demo", "batch_id": "map", "point_id": "m1", "expert_id": "e1",
            "deleted_at": "2026-01-02T10:00:00Z"}
    late = drawn(at="2026-01-01T11:00:00Z", notes="late")
    out = run([{"rows": [drawn(), drawn("m2"), label("p9")]}, {"rows": [gone]}, {"rows": [late]}, ASK,
               {"action": "export"}, {"rows": [drawn(at="2026-01-03T10:00:00Z")]}, ASK])["out"]
    assert out[2]["accepted"] == ["m1"]                 # so it is not sent for ever
    assert mine(out[3])["m1"]["deleted_at"] and not mine(out[3])["m2"]["deleted_at"]
    assert "m1" not in out[4] and "m2" in out[4] and "p9" in out[4]
    assert not mine(out[6])["m1"]["deleted_at"]


def test_checked_marks_are_kept_per_campaign():
    mark = {"campaign": "demo", "patch": "a1", "expert_id": "e1", "checked_at": "2026-01-01T10:00:00Z"}
    out = run([{"rows": [label()]},                       # the harness takes the first sheet as the labels
               {"action": "checked", "rows": [mark, {**mark, "campaign": "other"}]}, ASK,
               {"action": "checked", "rows": [{**mark, "cleared_at": "2026-01-02T10:00:00Z"}]}, ASK])["out"]
    assert out[1]["accepted"] == ["a1", "a1"]
    assert len(out[2]["checked"]) == 1 and not out[2]["checked"][0]["cleared_at"]
    assert out[4]["checked"][0]["cleared_at"]


def test_a_points_text_is_stored_as_typed():
    """Sheets reads a bare "0012" as 12 and "=..." as a formula, unless told it is text."""
    sent = label("0012", batch_id="007", notes="=1+1", labeller="=2+2", confidence=2, lon=10.5)
    ask = {"action": "mine", "batch": "007", "expert": "e1"}
    got = run([{"rows": [sent], "labeller": "=2+2"}, {"rows": [sent]}, ask], raw=True)
    row = dict(zip(got["grid"][0], got["grid"][1]))
    assert len(got["grid"]) == 2                        # saved twice, one row
    assert (row["point_id"], row["notes"], row["labeller"]) == ("'0012", "'=1+1", "'=2+2")
    assert (row["confidence"], row["lon"], row["class_2018"]) == (2, 10.5, "")
    assert got["log"][1][2] == "'=2+2"
    assert run([{"rows": [sent]}, ask])["out"][1]["rows"][0]["point_id"] == "0012"


def test_audit_columns_never_land_on_a_campaigns_own_columns():
    """The class columns of an existing sheet start straight after COLS."""
    assert run([{"action": "ping"}])["out"][0]["audit_columns"] is True
    before = run([{"rows": [label(class_2020="forest")]}])["grid"]
    got = run([{"rows": [label("p2", class_2020="water", assigned="forest",
                               blind_transition="water", mismatch_reason="ambiguous")]},
               {"action": "mine", "batch": "b1", "expert": "e1"}], before)
    assert got["grid"][0][:len(before[0])] == before[0]
    old, new = got["out"][1]["rows"]
    assert old["class_2020"] == "forest" and old["blind_transition"] == ""
    assert (new["class_2020"], new["assigned"], new["blind_transition"],
            new["mismatch_reason"]) == ("water", "forest", "water", "ambiguous")


def test_labelled_answers_for_one_campaign():
    rows = [label("p1"), label("p2", campaign="other", expert_id="e2")]
    ask = {"action": "labelled", "batch": "b1"}
    out = run([{"rows": rows[:1]}, {"rows": rows[1:]}, {**ask, "campaign": "demo"}, ask])["out"]
    assert out[2]["labelled"] == [{"point_id": "p1", "expert_id": "e1"}]
    assert len(out[3]["labelled"]) == 2                 # an app from before this asks as it did


def test_an_empty_sheet_exports_its_header():
    assert run([{"action": "export"}])["out"][0].startswith("campaign,batch_id,point_id")


def test_the_calibration_stage_gets_a_column():
    got = run([{"rows": [label(calibration=1, stage="qualify")]}])["grid"]
    assert got[0][-1] == "stage" and got[1][-1] == "qualify"
