"""plotcall.py: labels are kept, points become batches, strangers are refused."""
import csv
import http.client
import json
import sys
import threading
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import plotcall  # noqa: E402

YAML = """project: {campaign: demo}
labelling: {dates: [2024]}
classes: [{id: forest}, {id: other}]
experts: [{id: e1, name: A}, {id: e2, name: B}]
"""


@pytest.fixture
def server(tmp_path):
    config = tmp_path / "plotcall.yaml"
    config.write_text(YAML, encoding="utf-8")
    httpd = plotcall.make_server(config, 0, tmp_path / "labels")
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    httpd.folder = tmp_path
    yield httpd
    httpd.shutdown()
    httpd.server_close()


def ask(server, path, body=None, **headers):
    conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
    headers.setdefault("Host", f"localhost:{server.server_port}")
    conn.request("POST" if body is not None else "GET", path,
                 json.dumps(body) if body is not None else None, headers)
    reply = conn.getresponse()
    data = reply.read()
    conn.close()
    return reply, data


def label(point="p1", expert="e1", **more):
    return {"campaign": "demo", "batch_id": "b1", "point_id": point, "expert_id": expert,
            "class_2024": "forest", **more}


def rows(server):
    with (server.folder / "labels" / "demo.csv").open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def test_labels_are_saved_and_corrected_in_place(server):
    ask(server, "/api/labels", {"rows": [label(), label(expert="e2")]})
    _, data = ask(server, "/api/labels", {"rows": [label(class_2024="other", notes="é, \"x\"")]})
    assert json.loads(data) == {"ok": True, "accepted": ["p1"]}
    got = {r["expert_id"]: r for r in rows(server)}
    assert len(got) == 2
    assert got["e1"]["class_2024"] == "other" and got["e1"]["notes"] == 'é, "x"'
    assert got["e2"]["class_2024"] == "forest"


def test_an_unknown_column_is_not_stored(server):
    ask(server, "/api/labels", {"rows": [label(evil="x")]})
    assert "evil" not in rows(server)[0]


def test_labelled_never_says_what_was_answered(server):
    ask(server, "/api/labels", {"rows": [label()]})
    _, data = ask(server, "/api/labels?action=labelled&batch=b1")
    assert json.loads(data)["labelled"] == [{"point_id": "p1", "expert_id": "e1"}]
    _, data = ask(server, "/api/labels?action=mine&batch=b1&expert=e2")
    assert json.loads(data)["rows"] == []


@pytest.mark.parametrize("headers", [{"Origin": "https://evil.example"}, {"Origin": "null"},
                                     {"Host": "evil.example"},
                                     {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "no-cors"},
                                     {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate"}])
def test_other_websites_are_refused(server, headers):
    reply, _ = ask(server, "/api/labels", {"rows": [label()]}, **headers)
    assert reply.status == 403
    assert not (server.folder / "labels").exists()


def test_config_js_never_diverts_a_configured_sheet(server):
    _, data = ask(server, "/config.js")
    assert b'"sheetUrl": "api/labels"' in data
    ask(server, "/api/config", {"yaml": YAML + "backend: {sheet_url: 'https://x/exec'}\n"})
    _, data = ask(server, "/config.js")
    assert b"sheetUrl\"" not in data


def test_saving_keeps_the_previous_file(server):
    _, data = ask(server, "/api/config", {"yaml": YAML.replace("demo", "second")})
    assert json.loads(data)["ok"]
    assert (server.folder / "plotcall.yaml.bak").read_text(encoding="utf-8") == YAML
    _, data = ask(server, "/api/config", {"yaml": "a: ["})
    assert not json.loads(data)["ok"]
    assert "second" in (server.folder / "plotcall.yaml").read_text(encoding="utf-8")


def test_part_of_a_file(server):
    reply, data = ask(server, "/js/app.js", Range="bytes=5-9")
    assert reply.status == 206 and len(data) == 5
    assert data == (ROOT / "app/js/app.js").read_bytes()[5:10]


def test_nothing_outside_the_app_is_served(server):
    reply, _ = ask(server, "/../plotcall.py")
    assert reply.status == 404
    reply, _ = ask(server, "/../plotcall.py", Range="bytes=0-9")
    assert reply.status == 404


@pytest.fixture
def points(tmp_path):
    (tmp_path / "plotcall.yaml").write_text(YAML, encoding="utf-8")
    config = plotcall.Config(tmp_path / "plotcall.yaml")

    def add(text, **options):
        out = plotcall.add_points("points.csv", text, config, outdir=tmp_path / "b", **options)
        index = json.loads((tmp_path / "b" / "index.json").read_text())["batches"]
        return out, index, tmp_path / "b"
    return add


def test_points_become_batches_and_a_second_file_adds(points):
    text = "id,lon,lat\n0012,10,60\n0013,11,61\n"
    out, index, folder = points(text, per_batch=1)
    assert out == {"points": 2, "batches": 2, "first": "demo-r1-001.json"}
    first = json.loads((folder / "demo-r1-001.json").read_text())
    assert first["points"][0]["id"] == "0012" and first["campaign"] == "demo"
    _, index, _ = points(text)
    assert [b["batch_id"] for b in index] == ["demo-r1-001", "demo-r1-002", "demo-r2-001"]
    _, index, _ = points(text, replace=True)
    assert [b["batch_id"] for b in index] == ["demo-r3-001"]


def test_european_csv(points):
    _, _, folder = points("id;lon;lat\na;10,5;60,25\n")
    point = json.loads((folder / "demo-r1-001.json").read_text())["points"][0]
    assert (point["lon"], point["lat"]) == (10.5, 60.25)


@pytest.mark.parametrize("text, says", [
    ("lon,lat\n600000,6600000\n", "st_transform"),
    ("id,lon,lat\na,1,1\na,2,2\n", "more than once"),
    ("name,value\na,1\n", "lon/lat"),
    ("", "points.csv"),
])
def test_a_bad_points_file_says_why(points, text, says):
    with pytest.raises(plotcall.Problem, match=says):
        points(text)
