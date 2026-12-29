"""The Esri Wayback capture-date lookup, which was returning no date at all.

WHAT WAS WRONG, measured against the live service on 2026-09-11

`_wbFetchMeta` probed the metadata sublayers `[L0, L0+1, L0+2, L0+3, 13]` --
the band matched to the working zoom, the three next-coarser, and the base that
bounds the walk -- and then took `hits.find(Boolean)`: the first band that
returned a FEATURE, dated or not.

Band 13 (and 12) is Esri's 15 m TerraColor global base. It answers at *every*
point on Earth, with `SRC_DATE` and `SRC_DATE2` both null. So:

  * a point with no footprint in the four bands around the working zoom picked
    up the base-map row and reported the literal string "unknown date", and
  * nothing FINER than the matched band was ever requested. Band coverage is
    patchy in both directions -- Oslo under the 2018-07-25 release carries
    DigitalGlobe footprints at bands 4-9 and nothing at all at 10-11 -- so a
    point one notch less covered has only finer bands to offer. NB: no such
    point turned up in the 120 reads below; that half is a hole closed by
    argument and by the `OSLO_2018_FINER_ONLY` fixture, not an observed
    failure.

On one campaign's draw, 5 of 120 (point, side) reads came back without a date,
every one of them an Arctic point (79.07N -31.74, 66.55N -45.66, 66.31N 178.16)
where no band carries a date because there genuinely is no dated survey -- only
the 15 m base. That is an ANSWER about the point and it reads completely
differently from a failed lookup, which is what "unknown date" sounded like.

The fixtures below are recorded from the live service. The test runs the app's
own JavaScript in node against them, rather than re-implementing it in Python:
A Python double cannot police a contract the JavaScript may
not have signed.

Skips cleanly where there is no node, so `pytest -q` stays green on a bare
checkout.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[1]
PAGE = (ROOT / "app" / "label_app.html").read_text(encoding="utf-8")
#: The labelling app's files, joined in the order the page loads them.
APP_SOURCE = "\n".join(
    (ROOT / "app" / f).read_text(encoding="utf-8")
    for f in re.findall(r'<script src="(js/[^"]+)"', PAGE))
NODE = shutil.which("node") or shutil.which("nodejs")

pytestmark = pytest.mark.skipif(NODE is None, reason="node not installed")


# ---------------------------------------------------------------------------
# Loading the real functions into node
# ---------------------------------------------------------------------------
def _fn(name: str) -> str:
    """One top-level function declaration, by brace matching.

    `_js_block`'s "first line that is just `}`" trick in test_chip_ramp does
    not work here: `_wbFetchMeta` contains a `};` at column 2 and the arrow
    functions inside it close at other depths. Counting braces outside strings,
    comments and regexes is overkill for hand-written source, so this counts
    braces and skips line comments and string literals, which is all this file
    needs.
    """
    text = APP_SOURCE
    m = re.search(rf"^(?:async )?function {re.escape(name)}\(", text, re.M)
    assert m, f"{name} not found in app/js"
    i = text.index("{", m.start())
    depth, j, n = 0, i, len(text)
    while j < n:
        c = text[j]
        if c == "/" and text[j:j + 2] == "//":
            j = text.index("\n", j)
        elif c == "/" and text[j:j + 2] == "/*":
            j = text.index("*/", j) + 1
        elif c in "'\"`":
            q, j = c, j + 1
            while j < n and text[j] != q:
                j += 2 if text[j] == "\\" else 1
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return text[m.start():j + 1]
        j += 1
    raise AssertionError(f"no closing brace for {name}")


#: Everything `_wbFetchMeta` reaches for that lives elsewhere in the app. The
#: query itself is the seam: the test hands it recorded rows.
HARNESS = """
const wbMetaCache = {};
const wbMetaCtl = { signal: {} };
function wbMetaZoom() { return ZOOM; }
function AnySignal(a, b) { return a || b; }
function wbTimeoutSignal(ms, outer) { return { signal: outer, done: () => {} }; }
const ASKED = [];
function wbAbortError() { return new DOMException('Aborted', 'AbortError'); }
async function _wbQueryLayer(rel, pt, layerId, signal) {
  ASKED.push(layerId);
  const row = ROWS[String(layerId)];
  // "FAIL" is a band that did not answer: a timeout, a 5xx, an error body.
  if (row === 'FAIL') throw new Error('Esri metadata HTTP 504');
  if (row === 'ABORT') { wbMetaCtl.signal.aborted = true; throw wbAbortError(); }
  return row || null;
}
"""


def _run(rows: dict, zoom: int = 15) -> dict:
    """Run `_wbFetchMeta` over recorded `rows` and return its answer.

    Also returns which sublayers were asked for, because the number of requests
    per (release, point) is the cost this lookup is budgeted on -- §AL9's
    fan-out note is about exactly this function.
    """
    code = "\n".join([
        f"const ROWS = {json.dumps(rows)};",
        f"const ZOOM = {zoom};",
        HARNESS,
        _fn("wbRowDate"),
        _fn("wbRowInfo"),
        _fn("wbIso"),
        _fn("wbDateWords"),
        _fn("_wbFetchMeta"),
        "(async () => {",
        "  let out = null, error = null;",
        "  try {",
        "    out = await _wbFetchMeta({ num: 1, metaUrl: 'x' },"
        "                             { lng: 10.75, lat: 59.91 }, 'k');",
        "  } catch (e) { error = e.name === 'AbortError' ? 'abort' : e.message; }",
        "  console.log(JSON.stringify({ out: out, asked: ASKED, error: error,",
        "                               cached: 'k' in wbMetaCache }));",
        "})();",
    ])
    run = subprocess.run([NODE, "-e", code], capture_output=True, encoding="utf-8",
                         check=False)
    assert run.returncode == 0, run.stderr.strip()[:3000]
    return json.loads(run.stdout)


# ---------------------------------------------------------------------------
# Recorded from the live service, 2026-09-11
# ---------------------------------------------------------------------------
#: The 15 m global base. Present at every point on Earth, with NO date -- which
#: is the row the old code reported as "unknown date".
BASE = {"SRC_DATE": None, "SRC_DATE2": None, "NICE_DESC":
        "Earthstar Geographics", "SRC_DESC": None, "SRC_RES": 15,
        "SAMP_RES": 15}

#: Oslo, 59.9139 10.7522, Wayback release 2024-08-15. Note bands 10 and 11
#: carry the same Maxar footprint as 8-9 here, and 4-7 a DIFFERENT, earlier
#: scene -- so "which band answered" is a real choice and not a formality.
OSLO_2024 = {
    **{str(L): {"SRC_DATE": 20230822, "SRC_DATE2": 1692662400000,
                "NICE_DESC": "Maxar", "SRC_DESC": None, "SRC_RES": 0.46,
                "SAMP_RES": 0.3} for L in (4, 5, 6, 7)},
    **{str(L): {"SRC_DATE": 20230610, "SRC_DATE2": 1686355200000,
                "NICE_DESC": "Maxar", "SRC_DESC": None, "SRC_RES": 0.31,
                "SAMP_RES": 0.6} for L in (8, 9, 10, 11)},
    "12": BASE, "13": BASE,
}

#: Oslo under release 2018-07-25. The shape the old band set could not see:
#: 10 and 11 answer with NOTHING, so at the working zoom's L0=8 a point one
#: notch less well covered than this has only finer bands to offer.
OSLO_2018_FINER_ONLY = {
    **{str(L): {"SRC_DATE": 20170715, "SRC_DATE2": 1500076800000,
                "NICE_DESC": "DigitalGlobe", "SRC_DESC": None,
                "SRC_RES": 0.46, "SAMP_RES": 0.46} for L in (4, 5, 6, 7)},
    "12": BASE, "13": BASE,
}

#: cov001/c026832 at 79.071 -31.740, and the other two Arctic points behave
#: identically: not one of the fourteen sublayers carries a date.
ARCTIC = {"12": BASE, "13": BASE}


# ---------------------------------------------------------------------------
# The fault
# ---------------------------------------------------------------------------
def test_the_global_base_map_is_not_reported_as_a_capture_date():
    """The whole bug, in one assertion.

    5 of 120 reads on round one's draw hit this. `hits.find(Boolean)` took the
    base-map row because it was the only row, and the app said "unknown date"
    -- indistinguishable from a lookup that broke.
    """
    r = _run(ARCTIC)["out"]
    assert r["date"] is None, r
    assert r["base"] is True, r
    assert r["res"] == 15
    # and it says so in words, rather than as an absence
    assert "no dated survey" in _words(r)


def test_a_footprint_finer_than_the_working_zoom_is_found():
    """Nothing finer than the matched band was ever requested.

    At the configured zoom 15 the matched band is 8, and this point's only
    footprints are at 4-7. The old set -- 8, 9, 10, 11, 13 -- could only reach
    the base map, so a dated 0.46 m DigitalGlobe scene became "unknown date".
    """
    got = _run(OSLO_2018_FINER_ONLY)
    assert got["out"]["date"] == "2017-07-15", got["out"]
    assert got["out"].get("base") is not True
    assert got["out"]["provider"] == "DigitalGlobe"
    # it took a second wave to get there, and the finer bands were in it
    assert set(got["asked"]) >= {4, 5, 6, 7}, got["asked"]


def test_band_12_is_no_longer_skipped():
    """`L0..L0+3` then a jump to 13 left band 12 out of the walk entirely."""
    asked = _run({"12": BASE, "13": BASE})["asked"]
    assert 12 in asked, asked


# ---------------------------------------------------------------------------
# What it must not cost
# ---------------------------------------------------------------------------
def test_the_common_case_still_costs_one_wave():
    """§AL9's fan-out note is about this function: it opened ~40 requests per
    point. A well-covered point -- 115 of 120 on round one's draw -- must
    resolve in the same five requests it always did, with the finer bands never
    asked for."""
    got = _run(OSLO_2024)
    assert got["out"]["date"] == "2023-06-10", got["out"]
    assert sorted(got["asked"]) == [8, 9, 10, 11, 13], got["asked"]


def test_the_band_matched_to_the_working_zoom_wins():
    """Oslo 2024 carries two different Maxar scenes: 2023-08-22 in bands 4-7
    and 2023-06-10 in 8-11. A tile at zoom 15 is drawn from band 8, so 8's date
    is the one that describes what is on screen -- picking the finest available
    would caption the picture with a scene the interpreter is not looking at."""
    assert _run(OSLO_2024)["out"]["band"] == 8


# ---------------------------------------------------------------------------
# A FAILED lookup is not an answer (2026-11-17)
#
# "no imagery metadata here" at 79.775E 15.975N, where every 2018 release's
# band 8 carries 2011-05-05. The service is slow there (9-24 s cold on the 2018
# releases, ~1 s on 2024), the old 12 s budget covered the whole lookup
# including the queue, and every failure -- timeout, abort, error body -- was
# read as "no feature in this band" and CACHED. So a slow lookup became a
# permanent "no metadata" for the session.
# ---------------------------------------------------------------------------
INDIA_2018 = {"8": {"SRC_DATE": 20110505, "SRC_DATE2": None,
                    "NICE_DESC": "DigitalGlobe", "SRC_DESC": None,
                    "SRC_RES": 0.5, "SAMP_RES": 0.5},
              "9": {"SRC_DATE": 20110505, "SRC_DATE2": None,
                    "NICE_DESC": "DigitalGlobe", "SRC_DESC": None,
                    "SRC_RES": 0.5, "SAMP_RES": 0.5},
              "12": BASE, "13": BASE}


def test_a_complete_answer_is_cached():
    got = _run(INDIA_2018)
    assert got["out"]["date"] == "2011-05-05"
    assert got["cached"] is True


def test_a_lookup_where_every_band_failed_is_an_error_and_not_cached():
    """The exact shape of the report: nothing answered, and the app said there
    was no metadata -- for the rest of the session."""
    rows = {str(L): "FAIL" for L in range(14)}
    got = _run(rows)
    assert got["out"] is None and got["error"], got
    assert got["cached"] is False


def test_the_base_map_is_not_reported_when_the_dated_band_failed():
    """Band 13 answering is only "no dated survey" if the finer bands answered
    too. Here band 8 -- the one that holds the date -- timed out."""
    got = _run({**INDIA_2018, "8": "FAIL", "9": "FAIL"})
    assert got["error"], got
    assert got["out"] is None
    assert got["cached"] is False


def test_a_failed_band_that_could_have_won_blocks_the_cache():
    """Band 8 is the matched band and failed; band 9 answered. 9's date is
    shown, but 8 might have carried a different scene, so it is not kept."""
    got = _run({**INDIA_2018, "8": "FAIL"})
    assert got["out"]["date"] == "2011-05-05" and got["out"]["band"] == 9
    assert got["cached"] is False


def test_a_failed_band_that_could_not_have_won_does_not():
    """Band 11 failing is irrelevant once band 8 -- which beats it -- is dated."""
    got = _run({**INDIA_2018, "11": "FAIL"})
    assert got["out"]["band"] == 8
    assert got["cached"] is True


def test_an_abort_is_an_abort_and_is_not_cached():
    """Leaving the point aborts its lookups. They used to resolve as null and
    write that null to the cache, so coming BACK showed "no metadata"."""
    got = _run({**INDIA_2018, "8": "ABORT"})
    assert got["error"] == "abort", got
    assert got["cached"] is False
    # and no second wave went out on a dead signal
    assert not set(got["asked"]) & {0, 1, 2, 3, 4, 5, 6, 7}, got["asked"]


def _node(code: str) -> str:
    run = subprocess.run([NODE, "-e", code], capture_output=True, encoding="utf-8",
                         check=False)
    assert run.returncode == 0, run.stderr.strip()[:3000]
    return run.stdout.strip()


@pytest.mark.parametrize("status,body,want", [
    (200, {"features": [{"attributes": {"SRC_DATE": 20110505}}]}, "row"),
    (200, {"features": []}, "none"),
    (200, {"error": {"code": 500, "message": "Unable to complete operation."}},
     "throw"),
    (504, {}, "throw"),
])
def test_error_bodies_and_http_errors_are_failures(status, body, want):
    """ArcGIS reports its own failures as HTTP 200 with an `error` body."""
    code = "\n".join([
        f"globalThis.fetch = async () => ({{ ok: {str(status < 400).lower()},"
        f" status: {status}, json: async () => ({json.dumps(body)}) }});",
        _fn("wbMercator"), _fn("_wbQueryLayerNow"),
        "(async () => {",
        "  try {",
        "    const a = await _wbQueryLayerNow({ metaUrl: 'x' },"
        "      { lng: 1, lat: 2 }, 8, undefined);",
        "    console.log(a ? 'row' : 'none');",
        "  } catch (e) { console.log('throw'); }",
        "})();",
    ])
    assert _node(code) == want


def test_queue_time_does_not_count_against_the_timeout():
    """The budget is per request and starts when the request holds a slot.
    One slot, three 40 ms requests, a 60 ms budget: 120 ms in the queue, but no
    single request is slow, so all three must answer. Under the old whole-lookup
    budget the third would have been aborted while still waiting."""
    src = _fn("_wbQueryLayer")
    assert src.index("wbMetaSlot(") < src.index("wbTimeoutSignal"), src
    assert "wbTimeoutSignal" not in _fn("_wbFetchMeta")
    code = "\n".join([
        "const WB_META_CONCURRENCY = 1, WB_META_LOW_MAX = 1;",
        "const WB_META_QUERY_MS = 60;",
        "let wbMetaActive = 0, wbMetaActiveLow = 0; const wbMetaQueue = [];",
        _fn("wbMetaCanRun"), _fn("wbMetaPump"), _fn("wbMetaSlot"),
        _fn("AnySignal"),
        _fn("wbTimeoutSignal"), _fn("wbAbortError"),
        "async function _wbQueryLayerNow(rel, pt, L, signal) {",
        "  await new Promise((ok, no) => {",
        "    const t = setTimeout(ok, 40);",
        "    signal.addEventListener('abort', () => { clearTimeout(t);",
        "      no(new Error('timed out')); });",
        "  });",
        "  return { L };",
        "}",
        _fn("_wbQueryLayer"),
        "Promise.allSettled([8, 9, 13].map(L => _wbQueryLayer({}, {}, L)))",
        "  .then(r => console.log(r.map(x => x.status).join(',')));",
    ])
    assert _node(code) == "fulfilled,fulfilled,fulfilled"


def test_one_callers_abort_does_not_cancel_the_shared_lookup():
    """The read-out aborts its previous ask on every refresh. The shared lookup
    used to carry that caller's signal, so the refine waiting on the SAME
    lookup got the cancelled answer too."""
    code = "\n".join([
        "const wbMetaCache = {}; const wbMetaInflight = {};",
        "const wbMetaCtl = new AbortController(), wbPrefetchCtl = new AbortController();",
        "function wbMetaPump() {}",
        _fn("wbAbortError"), _fn("wbMetaKey"),
        "let opened = 0;",
        "function _wbFetchMeta(rel, pt, key, ctx) { opened++;",
        "  return new Promise(ok => setTimeout(() => ok({ date: '2011-05-05' }), 30)); }",
        _fn("wbFetchMeta"),
        "(async () => {",
        "  const rel = { num: 1, metaUrl: 'x' }, pt = { lng: 79.7754, lat: 15.9753 };",
        "  const ctl = new AbortController();",
        "  const first = wbFetchMeta(rel, pt, ctl.signal).then(() => 'ok', e => e.name);",
        "  const second = wbFetchMeta(rel, pt);",
        "  ctl.abort();",
        "  console.log(JSON.stringify([await first, await second, opened]));",
        "})();",
    ])
    assert json.loads(_node(code)) == ["AbortError", {"date": "2011-05-05"}, 1]


def test_the_readout_says_failed_rather_than_no_metadata():
    assert "failed" in _words({"failed": True, "date": None})
    assert _words(None) == "no imagery metadata here"


# ---------------------------------------------------------------------------
# Date parsing: the service does not only issue YYYYMMDD
# ---------------------------------------------------------------------------
def _words(meta) -> str:
    code = "\n".join([
        _fn("wbDateWords"),
        f"console.log(wbDateWords({json.dumps(meta)}));",
    ])
    run = subprocess.run([NODE, "-e", code], capture_output=True, encoding="utf-8",
                         check=False)
    assert run.returncode == 0, run.stderr.strip()[:2000]
    return run.stdout.strip()


def _row_date(row):
    code = "\n".join([
        _fn("wbRowDate"),
        f"console.log(JSON.stringify(wbRowDate({json.dumps(row)})));",
    ])
    run = subprocess.run([NODE, "-e", code], capture_output=True, encoding="utf-8",
                         check=False)
    assert run.returncode == 0, run.stderr.strip()[:2000]
    return json.loads(run.stdout)


@pytest.mark.parametrize("raw,date,precision", [
    (20230610, "2023-06-10", "day"),
    ("20230610", "2023-06-10", "day"),
    (201907, "2019-07", "month"),          # a month is still provenance
    (2014, "2014", "year"),                # and so is a year
    ("", None, None),
    (None, None, None),
    (20239999, None, None),                # not a date, whatever it is
])
def test_partial_dates_survive(raw, date, precision):
    """`/^\\d{8}$/` was the only accepted form, and a month or a year fell
    through to `SRC_DATE2`, which on those same rows is null. A 2019 date is a
    perfectly good note on a 2018-vs-2024 call and was being discarded."""
    got = _row_date({"SRC_DATE": raw, "SRC_DATE2": None})
    if date is None:
        assert got is None
    else:
        assert got == {"date": date, "precision": precision}


def test_epoch_milliseconds_are_still_the_fallback():
    """SRC_DATE2 is epoch ms and carries the date on rows where SRC_DATE does
    not. `new Date(str)` on a numeric string is not the same parse, so it is
    coerced."""
    assert _row_date({"SRC_DATE": None, "SRC_DATE2": 1686355200000}) == {
        "date": "2023-06-10", "precision": "day"}
    assert _row_date({"SRC_DATE": None, "SRC_DATE2": "1686355200000"}) == {
        "date": "2023-06-10", "precision": "day"}


# ---------------------------------------------------------------------------
# Downstream: a null date must not reach the record or the read-out as "null"
# ---------------------------------------------------------------------------
def test_partial_dates_are_usable_downstream():
    """The gap warning and the release snap both tested for a full ISO day and
    threw a month or a year away. `wbIso` is the one place that decides."""
    code = "\n".join([
        _fn("wbIso"),
        "const t = m => wbIso(m);",
        "console.log(JSON.stringify(["
        "t({date:'2023-06-10'}), t({date:'2019-07'}), t({date:'2014'}),"
        "t({date:null, base:true}), t(null), t({date:'unknown date'})]));",
    ])
    run = subprocess.run([NODE, "-e", code], capture_output=True, encoding="utf-8",
                         check=False)
    assert run.returncode == 0, run.stderr.strip()[:2000]
    assert json.loads(run.stdout) == [
        "2023-06-10", "2019-07", "2014", None, None, None]


def test_the_readout_never_interpolates_a_null_date():
    """`'<b>' + m.date + '</b>'` printed the string "null" for the base-map
    case, which is what the report of this bug looked like on screen."""
    src = APP_SOURCE
    i = src.index("const fmtM = m =>")
    fmt = src[i:src.index("\n\n", i)]
    assert "wbDateWords" in fmt, "fmtM no longer routes through wbDateWords"
    assert "'<b>' + m.date" not in fmt


def test_the_record_distinguishes_absent_from_unknown():
    """`imagery_a`/`imagery_b` are the provenance of a call. "no dated survey"
    and "we could not find out" are different facts about a point and an
    interpreter comparing two calls needs to know which it was."""
    src = _fn("wbCaptureNote")
    assert "m.base" in src, "wbCaptureNote cannot tell the base map apart"
    assert "no dated survey" in src
