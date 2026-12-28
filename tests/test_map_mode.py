"""The map mode: draw on a model's map, in a real browser on the local server.

Only this computer is reachable in these tests, so what they also show is that the
page works, and labels are kept, when imagery and embeddings cannot be loaded.
"""
import csv

import pytest
from PIL import Image, TiffImagePlugin

pytest.importorskip("playwright.sync_api")
from test_configured_app import browser, plotcall, site  # noqa: E402, F401

MAP = """
project: {campaign: fjord, title: Fjord}
labelling: {mode: map, dates: [2019, 2023]}
classes:
  - {id: forest, name: Forest land, colour: "#1b7837", hint: trees}
  - {id: water, name: Open water, colour: "#1c7ed6", hint: wet}
model_map:
  url: layers/none.tif
  values:
    - {value: 3, label: "Forest land -> Forest land", colour: "#1b7837"}
    - {value: 8, label: "forest -> water", colour: "#d6336c"}
experts: [{id: e1, name: Ann}, {id: e2, name: Bo}]
"""
AREAS = "id,lon,lat\nnorth,10.40,59.95\nsouth,10.60,59.85\n"
#: UTM 32N, the 10 m grid. Point `north` is near its middle.
WEST, NORTH, SIZE = 576_000, 6_648_000, 300


def model_map(path, rows=SIZE, epsg=32632):
    """A class map as R or Earth Engine writes one: left half 3, right half 8,
    with a corner of 7, which the legend does not name."""
    image = Image.new("L", (rows, rows), 3)
    image.paste(8, (rows // 2, 0, rows, rows))
    image.paste(7, (0, 0, 10, 10))
    tags = TiffImagePlugin.ImageFileDirectory_v2()
    tags[33550] = (10.0, 10.0, 0.0)
    tags[33922] = (0.0, 0.0, 0.0, float(WEST), float(NORTH), 0.0)
    tags[34735] = (1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg)
    for t in (33550, 33922):
        tags.tagtype[t] = 12
    tags.tagtype[34735] = 3
    image.save(path, tiffinfo=tags)
    return path


def as_person(page, name):
    page.get_by_test_id("who").get_by_role("button", name=name, exact=True).click()
    page.wait_for_function("window.__labellerImagery")


@pytest.fixture
def ann(site):                                                     # noqa: F811
    site.configure(MAP, AREAS)
    page = site.open("label_app.html")
    as_person(page, "Ann")
    return page


def saved(site, name="fjord"):                                     # noqa: F811
    path = site.folder / "labels" / f"{name}.csv"
    return list(csv.DictReader(path.open(encoding="utf-8"))) if path.exists() else []


def at(page, lon, lat):
    p = page.evaluate("([x, y]) => window.__labellerMap.project([x, y])", [lon, lat])
    box = page.locator("canvas.maplibregl-canvas").bounding_box()
    return box["x"] + p["x"], box["y"] + p["y"]


def look_at(page, lon, lat, zoom=16):
    page.evaluate("([x, y, z]) => window.__labellerMap.jumpTo({center: [x, y], zoom: z})", [lon, lat, zoom])
    page.wait_for_timeout(300)


def answer(page, first="forest", second="water"):
    page.get_by_test_id(f"class-a-{first}").click()
    if second:
        page.get_by_test_id(f"class-b-{second}").click()
    page.keyboard.press("3")
    page.keyboard.press("Enter")


def exported(page, button, csv_file=None):
    if not page.get_by_test_id(button).is_visible() and not csv_file:
        page.get_by_text("Export, import and label colours").click()
    with page.expect_download() as got:
        if csv_file:
            page.get_by_test_id(button).set_input_files(csv_file)
        else:
            page.get_by_test_id(button).click()
    with open(got.value.path(), encoding="utf-8") as f:
        return list(csv.DictReader(f))


def until(page, check, what):
    for _ in range(80):
        if check():
            return
        page.wait_for_timeout(100)
    raise AssertionError(what)


def test_either_address_opens_the_mode_the_campaign_uses(site):    # noqa: F811
    site.configure(MAP, None)
    page = site.open("label_app.html")
    assert "/map_app.html" in page.url
    site.configure(MAP.replace("mode: map, ", ""), None)
    page.goto(page.url)
    page.wait_for_url("**/label_app.html")


def test_a_cell_is_labelled_deleted_and_stays_deleted(site, ann):  # noqa: F811
    ann.wait_for_selector("text=embeddings could not be reached")   # said, and nothing else stops
    assert ann.get_by_test_id("class-b-water").inner_text().startswith("Open water")
    look_at(ann, 10.40, 59.95)
    ann.mouse.click(*at(ann, 10.40, 59.95))
    answer(ann)
    until(ann, lambda: saved(site), "the label did not reach the file")
    row = saved(site)[0]
    assert (row["class_2019"], row["class_2023"]) == ("forest", "water")
    assert row["transition"] == "forest -> water" and row["is_change"] == "1"
    assert row["expert_id"] == "e1" and row["epsg"] == "32632" and row["batch_id"] == "map"
    assert "class_2018" not in row and row["app_version"].startswith("map-")

    ann.on("dialog", lambda d: d.accept())
    ann.mouse.click(*at(ann, 10.40, 59.95))
    ann.get_by_test_id("delete-label").click()
    until(ann, lambda: not saved(site), "the deletion did not reach the file")
    ann.reload()
    ann.wait_for_function("window.__labellerImagery")
    ann.wait_for_timeout(500)
    assert "0 saved" in ann.locator("body").inner_text()


def test_one_date_asks_one_question(site):                         # noqa: F811
    text = MAP.replace("[2019, 2023]", "[2023]")
    text = text[:text.index("model_map")] + text[text.index("experts"):]
    site.configure(text, None)
    page = site.open("map_app.html")
    as_person(page, "Bo")
    assert page.get_by_test_id("class-b-water").count() == 0
    look_at(page, 10.40, 59.95)
    page.mouse.click(*at(page, 10.40, 59.95))
    answer(page, "water", None)
    until(page, lambda: saved(site), "the label did not reach the file")
    row = saved(site)[0]
    assert row["class_2023"] == "water" and row["transition"] == row["is_change"] == ""
    cells = exported(page, "export-cells")
    assert [c["class_2023"] for c in cells] == ["water"] and "transition" not in cells[0]


def test_the_strip_steps_through_the_areas(site, ann):             # noqa: F811
    until(ann, lambda: ann.get_by_test_id("counts").count(), "no strip")
    assert "2 areas" in ann.get_by_test_id("counts").inner_text()
    centre = "() => { const c = window.__labellerMap.getCenter(); return [c.lng, c.lat]; }"
    first = ann.evaluate(centre)
    ann.keyboard.press("ArrowRight")
    ann.wait_for_timeout(300)
    second = ann.evaluate(centre)
    assert first[1] > 59.9 > second[1]
    ann.keyboard.press("y")
    path = site.folder / "labels" / "fjord_checked.csv"
    until(ann, path.exists, "the mark did not reach the file")
    assert list(csv.DictReader(path.open()))[0]["patch"] == "south"


def test_a_model_map_limits_what_a_shape_labels(site, ann):        # noqa: F811
    ann.get_by_test_id("map-files").set_input_files(model_map(site.folder / "model.tif"))
    ann.wait_for_function("window.__labellerPatch")
    assert "7" in ann.get_by_test_id("map-status").inner_text()     # not in the legend: said, not drawn
    got = ann.evaluate("""() => { const p = window.__labellerPatch;
        return { bounds: p.bounds, names: p.legend.names.filter(Boolean) }; }""")
    assert got["names"] == ["Forest land -> Forest land", "forest -> water"]
    w, s, e, n = got["bounds"]
    lon, lat = (w + e) / 2, (s + n) / 2
    look_at(ann, lon, lat, 15)
    ann.get_by_test_id("model-maps").get_by_text("forest -> water", exact=True).first.click()
    ann.get_by_test_id("tool-box").click()
    ann.get_by_test_id("box-commit").click()              # the box opens in the middle of the view
    answer(ann)
    until(ann, lambda: saved(site), "the label did not reach the file")
    row = saved(site)[0]
    assert row["geometry"].startswith("POLYGON") and row["cell_mask"]
    # Only the right half of the map, where it says water: columns from the middle on.
    columns = [int(c.split("-")[0]) for part in row["cell_mask"].split(";")
               for c in part.split(":")[1].split(",")]
    assert min(columns) == (WEST + SIZE * 5) // 10

    cells = exported(ann, "export-cells")
    assert {c["model_class"] for c in cells} == {"forest -> water"}
    assert {c["model_agrees"] for c in cells} == {"1"} and cells[0]["class_2023"] == "water"


def test_setup_makes_a_map_campaign_and_a_labeller_opens_its_file(site):  # noqa: F811
    site.configure(MAP.replace("mode: map, ", ""), None)
    setup = site.open("setup.html")
    setup.wait_for_selector("#problems >> text=Saved.")
    assert setup.locator("#model-url").count() == 0
    setup.click("label:has-text(\"Improve a map\")")
    assert setup.locator("#ev-sentinel2_chips").count() == 0 and setup.locator("#model-url").count() == 1
    setup.click("#save")
    setup.wait_for_selector("#problems >> text=Saved.")
    with setup.expect_download() as got:
        setup.click("#make-file")
    with open(got.value.path(), "rb") as f:
        body = f.read()

    page = site.open("open.html")
    page.set_input_files("#file", files=[{"name": "f.json", "mimeType": "application/json", "buffer": body}])
    page.click("text=Bo")
    page.wait_for_url("**/map_app.html?file=*")
    page.wait_for_function("window.__labellerImagery")
    assert page.get_by_test_id("who").count() == 0              # open.html has asked already
    look_at(page, 10.40, 59.95)
    page.mouse.click(*at(page, 10.40, 59.95))
    answer(page)
    page.wait_for_selector("text=1 saved label")
    page.get_by_text("Export, import and label colours").click()
    with page.expect_download() as got:
        page.get_by_test_id("export").click()
    assert saved(site) == []
    setup.set_input_files("#collect", got.value.path())
    setup.wait_for_selector("text=1 new and 0 updated labels, from 1 person")
    row = saved(site)[0]
    assert row["expert_id"] == "e2" and row["class_2023"] == "water" and row["epsg"] == "32632"
    assert page.problems == [] and setup.problems == []


def test_a_broken_map_config_stops_the_app(site):                 # noqa: F811
    site.configure(MAP.replace("value: 8", "value: 3"), None)
    page = site.open("map_app.html")
    page.wait_for_selector("text=3 is listed twice")
    assert page.locator("canvas").count() == 0


def test_everybodys_labels_become_one_training_table(site, ann):   # noqa: F811
    look_at(ann, 10.40, 59.95)
    ann.mouse.click(*at(ann, 10.40, 59.95))
    answer(ann)
    until(ann, lambda: saved(site), "the label did not reach the file")
    ann.get_by_test_id("expert").select_option(label="Bo")
    ann.mouse.click(*at(ann, 10.4003, 59.95))
    answer(ann, "water", "forest")
    until(ann, lambda: len(saved(site)) == 2, "the second label did not reach the file")
    file = site.folder / "labels" / "fjord.csv"
    cells = exported(ann, "cells-file", file)
    assert {(c["expert_id"], c["class_2019"]) for c in cells} == {("e1", "forest"), ("e2", "water")}
    # A Sheet's export can hold another campaign, with the same people's ids in it.
    rows = saved(site)
    other = [{**r, "campaign": "elsewhere", "point_id": f"32632_{WEST}_{NORTH - 10 * i}"} for i, r in enumerate(rows)]
    both = site.folder / "both.csv"
    with both.open("w", encoding="utf-8", newline="") as f:
        out = csv.DictWriter(f, rows[0])
        out.writeheader()
        out.writerows(other + rows)
    assert len(exported(ann, "cells-file", both)) == 2
    ann.get_by_test_id("import-file").set_input_files(both)
    ann.wait_for_selector("text=2 from other campaigns left out")
    # Restoring that file must not turn Ann's label into one of Bo's.
    ann.get_by_test_id("import-file").set_input_files(file)
    ann.wait_for_timeout(2500)
    assert sorted(r["expert_id"] for r in saved(site)) == ["e1", "e2"]


@pytest.mark.parametrize("across, down", [(10.0, 10.0), (-10.0, -10.0)])
def test_a_map_stored_the_wrong_way_round_is_refused(site, ann, across, down):  # noqa: F811
    path = model_map(site.folder / "flipped.tif")
    with Image.open(path) as image:
        tags = TiffImagePlugin.ImageFileDirectory_v2()
        tags[34264] = (across, 0, 0, float(WEST), 0, down, 0, float(NORTH), 0, 0, 0, 0, 0, 0, 0, 1.0)
        tags[34735] = image.tag_v2[34735]
        tags.tagtype[34264], tags.tagtype[34735] = 12, 3
        Image.new("L", image.size, 3).save(site.folder / "f2.tif", tiffinfo=tags)
    ann.get_by_test_id("map-files").set_input_files(site.folder / "f2.tif")
    ann.wait_for_selector("text=upside down")


def test_a_link_with_another_address_stops_the_map(site):          # noqa: F811
    site.configure(MAP, None)
    page = site.open("map_app.html?sheetUrl=https://evil.example/exec")
    page.wait_for_selector("text=asks for another address")
    assert page.locator("canvas").count() == 0
    assert not [u for u in site.asked if "evil.example" in u]
