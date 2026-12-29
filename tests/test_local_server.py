"""plotcall/server.py: labels are kept, points become batches, strangers are refused."""
import csv
import http.client
import json
import sys
import threading
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
from plotcall import server as plotcall  # noqa: E402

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
    reply, _ = ask(server, "/../pyproject.toml")
    assert reply.status == 404
    reply, _ = ask(server, "/../pyproject.toml", Range="bytes=0-9")
    assert reply.status == 404


@pytest.fixture
def points(tmp_path):
    (tmp_path / "plotcall.yaml").write_text(YAML, encoding="utf-8")
    config = plotcall.Config(tmp_path / "plotcall.yaml")

    def add(text, **options):
        out = plotcall.add_points("points.csv", text, config, outdir=tmp_path / "b", **options)
        index = json.loads((tmp_path / "b" / "index.json").read_text(encoding="utf-8"))["batches"]
        return out, index, tmp_path / "b"
    return add


def test_points_become_batches_and_a_second_file_adds(points):
    text = "id,lon,lat\n0012,10,60\n0013,11,61\n"
    out, index, folder = points(text, per_batch=1)
    assert out == {"points": 2, "batches": 2, "first": "demo-r1-001.json"}
    first = json.loads((folder / "demo-r1-001.json").read_text(encoding="utf-8"))
    assert first["points"][0]["id"] == "0012" and first["campaign"] == "demo"
    _, index, _ = points(text)
    assert [b["batch_id"] for b in index] == ["demo-r1-001", "demo-r1-002", "demo-r2-001"]
    _, index, _ = points(text, replace=True)
    assert [b["batch_id"] for b in index] == ["demo-r3-001"]


def test_european_csv(points):
    _, _, folder = points("id;lon;lat\na;10,5;60,25\n")
    point = json.loads((folder / "demo-r1-001.json").read_text(encoding="utf-8"))["points"][0]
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


def export(*labels):
    keys = sorted({k for r in labels for k in r})
    return "\ufeff" + ",".join(keys) + "\n" + "".join(
        ",".join(str(r.get(k, "")) for k in keys) + "\n" for r in labels)


def test_returned_exports_join_and_the_newest_wins(server):
    def send(text):
        return json.loads(ask(server, "/api/collect", {"files": [{"name": "a.csv", "text": text}]})[1])
    new, old = "2026-02-02T10:00:00Z", "2026-01-01T10:00:00Z"
    assert send(export(label("p1", labelled_at=new), label("p2", labelled_at=old)))["added"] == 2
    said = send(export(label("p1", labelled_at=old, class_2024="other"),
                       label("p2", labelled_at=new, class_2024="other")))
    assert (said["added"], said["updated"]) == (0, 1)
    assert {r["point_id"]: r["class_2024"] for r in rows(server)} == {"p1": "forest", "p2": "other"}
    # Later, though it sorts first as text; and an hour earlier, though it sorts last.
    assert send(export(label("p1", labelled_at="2026-02-02T10:00:00.500Z", class_2024="other")))["updated"] == 1
    assert send(export(label("p2", labelled_at="2026-02-02T11:00:00+02:00")))["updated"] == 0
    assert "not a label export" in send("id,lon\n1,2\n")["error"]
    assert "elsewhere" in send(export({**label("p3"), "campaign": "elsewhere"}))["error"]


def test_a_campaign_file_keeps_its_id_and_changes_its_version(tmp_path):
    path = tmp_path / "plotcall.yaml"
    path.write_text(YAML + "layers: [{name: Mine, type: cog, url: layers/m.tif}]\n", encoding="utf-8")
    config = plotcall.Config(path)
    with pytest.raises(plotcall.Problem, match="points"):
        plotcall.campaign_file(config, tmp_path, tmp_path)
    plotcall.add_points("p.csv", "id,lon,lat\n0012,10,60\n", config, outdir=tmp_path)
    first = plotcall.campaign_file(config, tmp_path, tmp_path)
    again = plotcall.campaign_file(config, tmp_path, tmp_path)
    assert first["file"]["version"] == again["file"]["version"]
    assert first["file"]["batches"][0]["data"]["points"][0]["id"] == "0012"
    assert any("Mine" in w for w in first["warnings"])
    assert any("Share them out" in w for w in first["warnings"])
    path.write_text(YAML, encoding="utf-8")
    later = plotcall.campaign_file(config, tmp_path, tmp_path)["file"]
    assert later["id"] == first["file"]["id"] and later["version"] != first["file"]["version"]


def drawn(point="m1", at="2026-01-01T10:00:00Z", **more):
    return label(point, batch_id="map", labelled_at=at, epsg="32632", geometry="POLYGON((1 2))", **more)


def on_map(server):
    _, data = ask(server, "/api/labels?action=mine&campaign=demo&batch=map&expert=e1")
    return json.loads(data)


def test_a_drawn_label_can_be_deleted_and_the_newest_wins(server):
    gone = {"campaign": "demo", "batch_id": "map", "point_id": "m1", "expert_id": "e1",
            "deleted_at": "2026-01-02T10:00:00Z"}
    long = "7:" + ",".join(map(str, range(60_000)))        # longer than csv allows by default
    ask(server, "/api/labels", {"rows": [drawn(cell_mask=long), drawn("m2")]})
    assert {r["point_id"]: r["cell_mask"] for r in rows(server)} == {"m1": long, "m2": ""}
    ask(server, "/api/labels", {"rows": [gone]})
    _, data = ask(server, "/api/labels", {"rows": [drawn(at="2026-01-01T11:00:00Z")]})   # sent late
    assert json.loads(data)["accepted"] == ["m1"]
    assert [r["point_id"] for r in rows(server)] == ["m2"]                   # what R reads
    assert {r["point_id"]: bool(r.get("deleted_at")) for r in on_map(server)["rows"]} == {"m2": False, "m1": True}
    ask(server, "/api/labels", {"rows": [drawn(at="2026-01-03T10:00:00Z")]})
    assert {r["point_id"] for r in rows(server)} == {"m1", "m2"}
    assert not any(r.get("deleted_at") for r in on_map(server)["rows"])


def test_labels_of_a_campaign_named_in_config_js_are_read_back(server):
    ask(server, "/api/labels", {"rows": [{**label(), "campaign": "other name"}]})
    _, data = ask(server, "/api/labels?action=mine&campaign=other%20name&batch=b1&expert=e1")
    assert [r["point_id"] for r in json.loads(data)["rows"]] == ["p1"]
    _, data = ask(server, "/api/labels?action=mine&batch=b1&expert=e1")
    assert json.loads(data)["rows"] == []


def test_checked_marks(server):
    mark = {"campaign": "demo", "patch": "a1", "expert_id": "e1", "checked_at": "2026-01-02T10:00:00Z"}
    ask(server, "/api/labels", {"action": "checked", "rows": [mark]})
    ask(server, "/api/labels", {"action": "checked", "rows": [{**mark, "checked_at": "2026-01-01T10:00:00Z"}]})
    assert [r["checked_at"] for r in on_map(server)["checked"]] == ["2026-01-02T10:00:00Z"]


def test_a_map_campaign_can_be_shared_without_areas(tmp_path):
    path = tmp_path / "plotcall.yaml"
    path.write_text(YAML.replace("{dates", "{mode: map, dates") + "model_map: {url: layers/m.tif}\n", encoding="utf-8")
    made = plotcall.campaign_file(plotcall.Config(path), tmp_path, tmp_path)
    assert made["file"]["batches"] == [] and any("model" in w for w in made["warnings"])


def test_audit_columns_are_kept_and_only_when_used(server):
    assert json.loads(ask(server, "/api/labels?action=ping")[1])["audit_columns"] is True
    ask(server, "/api/labels", {"rows": [label()]})
    assert "blind_transition" not in rows(server)[0]
    ask(server, "/api/labels", {"rows": [label("p2", assigned="A|B", blind_transition="C",
                                               mismatch_reason="ambiguous")]})
    first, second = rows(server)
    assert first["blind_transition"] == ""
    assert (second["assigned"], second["blind_transition"]) == ("A|B", "C")
