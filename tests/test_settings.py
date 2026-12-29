"""plotcall.yaml: what it accepts, what it refuses, and what one answer records.

Runs the app's own js/settings.js and js/scheme.js in node: there is one schema.
"""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")

MINIMAL = """
project: {campaign: demo}
labelling: {dates: [2024]}
classes: [{id: forest}, {id: other}]
"""


def node(script, *args):
    out = subprocess.run([NODE, "-e", script, *map(str, args)], cwd=ROOT,
                         capture_output=True, encoding="utf-8")
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


def parse(text):
    return node("""
const j = require('./app/vendor/js-yaml.min.js'), C = require('./app/js/settings.js');
console.log(JSON.stringify(C.parse(process.argv[1], j)));""", text)


def test_minimal_config():
    got = parse(MINIMAL)
    assert got["errors"] == []
    assert [d["col"] for d in got["config"]["dates"]] == ["class_2024"]
    assert "transient_change" not in got["config"]["flags"]


@pytest.mark.parametrize("text, says", [
    ("evidense: {wayback: true}", 'Did you mean "evidence"'),
    ("labelling: {dates: [2018, 2021, 2024]}", "one or two dates"),
    ("labelling: {dates: [2024, 2018]}", "earlier date first"),
    ("labelling: {dates: [2018-02-30]}", "is not a date"),
    ("map: {point_zoom: close}", "from 1 to 22"),
    ("experts: [{id: e1}, {id: e1}]", "used twice"),
    ("evidence: {time_series: weekly}", "off, annual or dense"),
    ("layers: [{name: a, type: xyz, url: 'https://x/y.png'}]", "{z}, {x} and {y}"),
    ("layers: [{name: a, type: xyz, url: 'http://x/{z}/{x}/{y}.png'}]", "https://"),
    ("layers: [{name: a, type: gee_image}]", "asset id"),
    ("layers: [{name: a, type: cog, url: 'gs://b/a.tif'}]", "https"),
    ("project: {campaign: a, cribsheet_url: 'javascript:alert(1)'}", "https://"),
    ("classes: [{id: a, colour: '\"><script>'}, {id: b}]", "#rrggbb"),
    ("a: [", "could not be read"),
])
def test_mistakes_are_reported(text, says):
    assert any(says in e for e in parse(text)["errors"]), parse(text)["errors"]


def test_evidence_not_listed_is_off():
    ev = parse(MINIMAL + "evidence: {wayback: true}\n")["config"]["evidence"]
    assert ev == {"wayback": True, "spectral": False, "series": "off",
                  "chips": False, "maps": []}


def test_no_evidence_block_keeps_everything():
    assert "evidence" not in parse(MINIMAL)["config"]


def test_per_date_layer_becomes_one_per_date():
    got = parse("""
labelling: {dates: [2019, 2023]}
layers: [{name: LC, type: gee_collection, asset: A/B, per_date: true}]""")
    assert [(x["name"], x["start"], x["end"]) for x in got["config"]["layers"]] == [
        ("LC 2019", "2019-01-01", "2020-01-01"), ("LC 2023", "2023-01-01", "2024-01-01")]


@pytest.mark.parametrize("path", ["app/plotcall.yaml", *sorted(
    str(p.relative_to(ROOT)) for d in ("examples", "app/demo") for p in (ROOT / d).glob("*.yaml"))])
def test_shipped_files_are_valid(path):
    assert parse((ROOT / path).read_text(encoding="utf-8"))["errors"] == []


def test_shipped_config_js_overrides_nothing():
    """A value left in config.js wins over the YAML, so editing the YAML would do
    nothing and say nothing."""
    got = node("global.window = {}; require('./app/config.js');"
               "console.log(JSON.stringify(window.LABEL_APP_CONFIG));")
    assert got == {}


def scheme(dates, expr):
    return node(f"""
const C = require('./app/js/settings.js'), make = require('./app/js/scheme.js');
const s = make(C.fromYaml({{labelling: {{dates: {json.dumps(dates)}}}}}).config.dates);
console.log(JSON.stringify({expr}));""")


def test_one_date_claims_nothing_about_change():
    assert scheme([2024], "s.toRecord({c2024: 'forest'}, true)") == {"class_2024": "forest"}
    columns = scheme([2024], "s.columns()")
    assert "class_2024" in columns
    assert not {"transition", "is_change", "change_year"} & set(columns)


def test_two_dates_record_the_transition():
    assert scheme([2019, 2023], "s.toRecord({c2019: 'a', c2023: 'b'}, true)") == {
        "class_2019": "a", "class_2023": "b", "transition": "a -> b", "is_change": 1}


def test_a_record_survives_a_round_trip_through_a_sheet():
    # A Sheet hands a class called `1` back as a number.
    assert scheme([2024], "s.fromRecord({class_2024: 1})") == {"c2024": "1"}
    assert scheme([2024], "s.fromRecord({class_2024: ''})") == {"c2024": None}


def test_only_the_original_dates_suit_an_old_sheet_script():
    assert scheme([2018, 2024], "s.legacyColumns()") is True
    assert scheme([2019, 2023], "s.legacyColumns()") is False


def test_a_demo_has_nowhere_to_send_a_label():
    got = node("""const C = require('./app/js/settings.js');
console.log(JSON.stringify(C.demoConfig({campaign: 'real', sheetUrl: 'https://s/exec',
  submitToken: 't', manifest: 'batches/index.json'}, 'preview')));""")
    assert (got["sheetUrl"], got["submitToken"], got["campaign"]) == ("", "", "preview")
    assert got["manifest"] == "demo/index.json" and got["eeTokenUrl"] == "https://s/exec"


HERE = "https://me.example/app/label_app.html"
SHEET = "https://script.google.com/macros/s/MINE/exec"


def from_link(query, here=HERE):
    return node("""const C = require('./app/js/settings.js');
const config = {campaign: 'real', sheetUrl: process.argv[2], manifest: 'batches/index.json'};
console.log(JSON.stringify([C.fromLink(config, process.argv[1]), config]));""", here + "?" + query, SHEET)


@pytest.mark.parametrize("query", [
    "sheetUrl=https://evil.example/exec",
    "sheetUrl=//evil.example/exec",
    "sheetUrl=%5C%5Cevil.example/exec",
    "sheetUrl=http://me.example/exec",
    "sheetUrl=https://script.google.com/macros/s/THEIRS/exec",
    "sheetUrl=data:text/plain,x",
    "eeTokenUrl=https://evil.example/t",
    "manifest=https://evil.example/index.json",
    "batch=https://evil.example/b.json",
    "campaign=other&sheetUrl=https://evil.example/exec",
])
def test_a_link_cannot_send_labels_elsewhere(query):
    errors, config = from_link(query)
    assert len(errors) == 1 and "another address" in errors[0]
    assert config == {"campaign": "real", "sheetUrl": SHEET, "manifest": "batches/index.json"}


def test_a_link_may_still_choose_within_the_site():
    errors, config = from_link(f"sheetUrl={SHEET}&campaign=north&zoom=12&ee_project_id=p"
                               "&batch=batches/b1.json&manifest=/other/index.json")
    assert errors == []
    assert (config["campaign"], config["pointZoom"], config["eeProject"]) == ("north", 12, "p")
    assert (config["sheetUrl"], config["manifest"]) == (SHEET, "/other/index.json")
