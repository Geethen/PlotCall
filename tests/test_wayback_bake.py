"""The Wayback capture-date bake and the look-ahead (2026-11-18).

`src/plotcall/build_batch_wayback.py` re-implements five app functions in Python so a
batch can carry the answers the app would otherwise wait 10-60 s per query for.
A bake that disagrees with the app is worse than none: it is trusted, cached,
and never re-asked. So every one of those functions is checked here against the
app's own JavaScript, run in node -- a Python double
cannot police a contract the JS has not signed.

Also here: the two live-path speed-ups, which are the other half of the same
change -- the lookup settling on the matched band without waiting for the
slowest, and the slot queue that lets the look-ahead run without ever taking
the point on screen's slots.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "tests"))

from plotcall import build_batch_wayback as bw  # noqa: E402
from test_wayback_meta import (BASE, INDIA_2018, NODE, OSLO_2018_FINER_ONLY,  # noqa: E402
                               OSLO_2024, ARCTIC, _fn, _run)

pytestmark = pytest.mark.skipif(NODE is None, reason="node not installed")


def _node(code: str) -> str:
    run = subprocess.run([NODE, "-e", code], capture_output=True, encoding="utf-8",
                         check=False)
    assert run.returncode == 0, run.stderr.strip()[:3000]
    return run.stdout.strip()


# ---------------------------------------------------------------------------
# Which points: "first" is the first point THAT EXPERT opens
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("expert", ["e1", "e2", "s1", "Øyvind"])
def test_expert_order_matches_the_app(expert):
    ids = [f"p{i:04d}" for i in range(40)]
    js = _node("\n".join([
        _fn("seedFrom"), _fn("rngFrom"),
        "const CFG = { campaign: 'my-study' };",
        "const Expert = { id: () => null };",
        _fn("orderedForExpert"),
        f"console.log(JSON.stringify(orderedForExpert({json.dumps(ids)},"
        f" 'b003', {json.dumps(expert)})));",
    ]))
    py = bw.ordered_for_expert(ids, "b003", expert, "my-study")
    assert py == json.loads(js)


def _batch(readers) -> dict:
    return {"campaign": "my-study", "batch_id": "b003", "experts": ["e1", "e2"],
            "points": [{"id": f"p{i:03d}", "lon": 10.0, "lat": 60.0,
                        "primary_expert": readers(i)[0], "required_readers": readers(i)}
                       for i in range(40)]}


def test_first_points_follow_each_experts_walk():
    batch = _batch(lambda i: ["e1", "e2"])
    chosen = {p["id"] for p in bw.first_points(batch, 3, "my-study")}
    for e in batch["experts"]:
        walk = bw.ordered_for_expert(batch["points"], "b003", e, "my-study")
        assert {p["id"] for p in walk[:3]} <= chosen
    # split between two: file order, each one's own
    split = _batch(lambda i: [["e1"], ["e2"]][i % 2])
    assert [p["id"] for p in bw.first_points(split, 2, "my-study")] == [
        "p000", "p001", "p002", "p003"]


# ---------------------------------------------------------------------------
# Which dates: the campaign's own, read as the app reads them
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("dates", ["[2021]", "[2019-03, 2023-06-10]",
                                   "[{label: before, date: 2020}, {label: after, date: 2022-02}]"])
def test_the_targets_are_the_campaigns_dates(tmp_path, dates):
    text = (f"project: {{campaign: my-study}}\nlabelling: {{dates: {dates}}}\n"
            "map: {point_zoom: 16}\n")
    path = tmp_path / "plotcall.yaml"
    path.write_text(text, encoding="utf-8")
    js = _node(f"const C = require({json.dumps(str(ROOT / 'app/js/settings.js'))}),"
               f" y = require({json.dumps(str(ROOT / 'app/vendor/js-yaml.min.js'))});"
               f"const c = C.parse({json.dumps(text)}, y).config;"
               "console.log(JSON.stringify([c.dates.map(d => d.date), c.pointZoom]));")
    targets, zoom = bw.configured("my-study", path)
    assert [list(targets), zoom] == json.loads(js)
    assert bw.configured("another", path) == (bw.TARGETS, bw.ZOOM)


def test_candidates_are_near_the_targets_asked_for():
    got = bw.candidate_releases(RELEASES, None, ("2019-01-01",))
    assert RELEASES[got[0]]["num"] == 2 and len(got) == 4


# ---------------------------------------------------------------------------
# Which releases
# ---------------------------------------------------------------------------
RELEASES = [{"num": n, "date": d} for n, d in [
    (5, "2025-01-30"), (4, "2024-08-15"), (3, "2024-06-27"), (9, "2024-06-27"),
    (2, "2019-01-01"), (8, "2018-07-25"), (1, "2018-06-27"), (7, "2017-12-01"),
    (6, "release 6")]]


@pytest.mark.parametrize("target", bw.TARGETS)
@pytest.mark.parametrize("view", [None, [0, 2, 3, 5, 7, 8]])
def test_nearest_releases_match_the_app(target, view):
    v = list(range(len(RELEASES))) if view is None else view
    js = _node("\n".join([
        f"const wb = {{ releases: {json.dumps(RELEASES)}, view: {json.dumps(v)} }};",
        _fn("wbNearestReleases"),
        f"console.log(JSON.stringify(wbNearestReleases({json.dumps(target)}, 4)));",
    ]))
    assert bw.nearest_releases(RELEASES, v, target, 4) == json.loads(js)


def test_the_tile_matches_the_app():
    for lon, lat in [(79.77538499964362, 15.975255000404779),
                     (10.7522, 59.9139), (-71.5896, -33.5787)]:
        js = _node("\n".join([
            "const WB_LOCAL_Z = 15;", _fn("wbLocalKey"),
            f"const k = wbLocalKey({{lng: {lon}, lat: {lat}}});",
            "console.log(JSON.stringify([k.row, k.col]));",
        ]))
        assert list(bw.tile_of(lon, lat)) == json.loads(js)


# ---------------------------------------------------------------------------
# One release at one point: the bake must give the app's answer
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("rows", [OSLO_2024, OSLO_2018_FINER_ONLY, ARCTIC,
                                  INDIA_2018, {"13": BASE},
                                  {**INDIA_2018, "8": None}])
def test_resolve_matches_the_apps_lookup(rows):
    js = _run(rows)["out"]
    py = bw.resolve_meta(lambda L: rows.get(str(L)), zoom=15)
    assert py == js


def test_a_failed_band_is_not_baked():
    rows = {**INDIA_2018, "8": "FAIL"}

    def q(L):
        if rows.get(str(L)) == "FAIL":
            raise bw.LookupFailed("504")
        return rows.get(str(L))
    with pytest.raises(bw.LookupFailed):
        bw.resolve_meta(q, zoom=15)


def test_the_query_point_matches_the_app():
    js = _node("\n".join([
        _fn("wbMercator"),
        "const m = wbMercator({lng: 79.77538499964362, lat: 15.975255000404779});",
        "console.log(m.x.toFixed(2) + ',' + m.y.toFixed(2));",
    ]))
    import math
    R = 6378137
    lon, lat = 79.77538499964362, 15.975255000404779
    x = R * lon * math.pi / 180
    y = R * math.log(math.tan(math.pi / 4 + lat * math.pi / 360))
    assert f"{x:.2f},{y:.2f}" == js
    assert "inSR: '102100'" in _fn("_wbQueryLayerNow")
    assert "where" not in _fn("_wbQueryLayerNow").split("URLSearchParams")[1]


# ---------------------------------------------------------------------------
# The app reads the bake
# ---------------------------------------------------------------------------
SEED = """
const CFG = { pointZoom: 15 };
const WB_BAKE_VERSION = 'wbm1', WB_LOCAL_Z = 15, WB_LOCAL_HOPS = 14;
const wbMetaCache = {}, wbLocalCache = {};
"""


def _seed(points) -> dict:
    return json.loads(_node("\n".join([
        SEED, _fn("wbMetaZoom"), _fn("wbMetaKey"), _fn("wbLocalKey"),
        _fn("wbSeedBaked"),
        f"const n = wbSeedBaked({json.dumps(points)});",
        "const local = {};",
        "for (const k of Object.keys(wbLocalCache)) local[k] = [...wbLocalCache[k]];",
        "console.log(JSON.stringify({ n, meta: wbMetaCache, local }));",
    ])))


def test_a_bake_seeds_the_live_caches_under_the_live_keys():
    meta = {"date": "2011-05-05", "precision": "day", "band": 8,
            "provider": "DigitalGlobe", "res": 0.5}
    p = {"lon": 79.77538499964362, "lat": 15.975255000404779,
         "wayback": {"v": "wbm1", "z": 15, "meta": {"11334": meta},
                     "local": [32553, 2168], "local_z": 15, "local_hops": 14}}
    got = _seed([p])
    assert got["n"] == 1
    assert got["meta"] == {"11334|79.7754,15.9753": meta}
    row, col = bw.tile_of(p["lon"], p["lat"])
    assert got["local"] == {f"15/{row}/{col}": [32553, 2168]}


@pytest.mark.parametrize("change", [{"v": "wbm0"}, {"z": 16}])
def test_a_bake_of_another_recipe_is_ignored(change):
    p = {"lon": 1.0, "lat": 2.0,
         "wayback": {"v": "wbm1", "z": 15, "meta": {"1": None}, **change}}
    assert _seed([p])["n"] == 0


def test_the_batch_parser_keeps_the_bake():
    """`normalisePoints` and `KNOWN` are allow-lists: a key not named is dropped
    without a word, and the bake would silently do nothing."""
    assert "wayback:" in _fn("normalisePoints")
    src = (ROOT / "app" / "js" / "app.js").read_text(encoding="utf-8")
    known = src[src.index("const KNOWN = new Set("):]
    assert "'wayback'" in known[:known.index(");")]
    assert bw.VERSION in src, "WB_BAKE_VERSION and VERSION must agree"
    assert "wbSeedBaked(batch.points)" in _fn("adoptBatch")


# ---------------------------------------------------------------------------
# Live: settle on the matched band, and the look-ahead's slot budget
# ---------------------------------------------------------------------------
def test_the_lookup_answers_on_the_matched_band_without_waiting():
    """Band 8 answers at once with a date; every other band would never answer.
    The lookup must return on band 8 alone and cancel the rest -- it used to
    wait for the slowest of five."""
    out = _node("\n".join([
        "const wbMetaCache = {};",
        "const wbMetaCtl = new AbortController();",
        "function wbMetaZoom() { return 15; }",
        _fn("AnySignal"), _fn("wbAbortError"), _fn("wbRowDate"),
        _fn("wbRowInfo"),
        "const aborted = [];",
        "function _wbQueryLayer(rel, pt, L, signal) {",
        "  if (L === 8) return Promise.resolve({ SRC_DATE: 20110505, SRC_RES: 0.5 });",
        "  return new Promise((ok, no) => signal.addEventListener('abort',",
        "    () => { aborted.push(L); no(new Error('aborted')); }));",
        "}",
        _fn("_wbFetchMeta"),
        "const t = setTimeout(() => { console.log('HUNG'); process.exit(0); }, 2000);",
        "_wbFetchMeta({ num: 1 }, { lng: 0, lat: 0 }, 'k').then(m => {",
        "  clearTimeout(t);",
        "  setTimeout(() => console.log(JSON.stringify({ m, cached: 'k' in wbMetaCache,",
        "    aborted: aborted.sort((a, b) => a - b) })), 0);",
        "});",
    ]))
    got = json.loads(out)
    assert got["m"]["date"] == "2011-05-05" and got["m"]["band"] == 8
    assert got["cached"] is True
    assert got["aborted"] == [9, 10, 11, 13]


def test_the_look_ahead_never_takes_the_point_on_screens_slots():
    """Six slots; the look-ahead may hold three. Queue five low then two high:
    three low start, both high start next, and the remaining low wait."""
    out = _node("\n".join([
        "const WB_META_CONCURRENCY = 6, WB_META_LOW_MAX = 3;",
        "let wbMetaActive = 0, wbMetaActiveLow = 0; const wbMetaQueue = [];",
        _fn("wbMetaCanRun"), _fn("wbMetaPump"), _fn("wbMetaSlot"),
        "const started = [];",
        "const go = (name, ctx) => wbMetaSlot(ctx).then(rel => { started.push(name); });",
        "for (let i = 0; i < 5; i++) go('lo' + i, { high: false });",
        "go('hi0', { high: true }); go('hi1', { high: true });",
        "setTimeout(() => console.log(JSON.stringify({ started, active: wbMetaActive,",
        "  low: wbMetaActiveLow, queued: wbMetaQueue.length })), 10);",
    ]))
    got = json.loads(out)
    assert got["started"] == ["lo0", "lo1", "lo2", "hi0", "hi1"]
    assert got["low"] == 3 and got["active"] == 5 and got["queued"] == 2


def test_catching_up_with_the_look_ahead_promotes_it():
    """A queued low lookup the interpreter now wants is dispatched ahead of
    other low ones, and is allowed past the low cap."""
    out = _node("\n".join([
        "const WB_META_CONCURRENCY = 6, WB_META_LOW_MAX = 1;",
        "let wbMetaActive = 0, wbMetaActiveLow = 0; const wbMetaQueue = [];",
        _fn("wbMetaCanRun"), _fn("wbMetaPump"), _fn("wbMetaSlot"),
        "const started = [];",
        "const a = { high: false }, b = { high: false }, c = { high: false };",
        "wbMetaSlot(a).then(() => started.push('a'));",
        "wbMetaSlot(b).then(() => started.push('b'));",
        "wbMetaSlot(c).then(() => started.push('c'));",
        "c.high = true; wbMetaPump();",
        "setTimeout(() => console.log(JSON.stringify(started)), 10);",
    ]))
    assert json.loads(out) == ["a", "c"]


def test_the_point_change_does_not_cancel_the_look_ahead():
    src = _fn("wbMetaCancelPending")
    assert ".ctx.fg" in src, "point change must only drop the point's own lookups"
    assert "wbPrefetchCtl" not in src


def test_the_look_ahead_walks_what_the_point_change_will_ask_for():
    pre = _fn("wbPrefetchPoint")
    assert "wbLocalReleases(pt" in pre and "wbBestRelease(view" in pre
    assert "{ low: true }" in pre
    assert "wbBestRelease(wb.view" in (ROOT / "app" / "js" / "app.js").read_text(encoding="utf-8")
    assert "wbPrefetchQueue(nextOutstandingPoints(WB_PREFETCH_AHEAD))" in \
        _fn("prefetchAhead")
