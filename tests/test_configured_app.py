"""The app and the setup page in a browser, on the local server, as configured.

test_label_app.py covers the app on its built-in legend; this covers what
plotcall.yaml changes. Everything off this machine is blocked.
"""
import csv
import json
import sys
import threading
from pathlib import Path

import pytest

sync_api = pytest.importorskip("playwright.sync_api")
ROOT = Path(__file__).resolve().parent.parent
from plotcall import server as plotcall  # noqa: E402

ONE_DATE = """
project: {campaign: demo, title: Demo}
labelling: {dates: [2021]}
classes:
  - {id: forest, name: Forest land, colour: "#1b7837", hint: trees}
  - {id: water, name: Open water, colour: "#1c7ed6", hint: wet}
evidence: {}
layers:
  - {name: My tiles, type: xyz, url: "https://tiles.example/{z}/{x}/{y}.png"}
experts: [{id: e1, name: Ann}]
"""
POINTS = "id,lon,lat\n001,10.0,60.0\n002,10.1,60.1\n"


@pytest.fixture(scope="module")
def browser():
    with sync_api.sync_playwright() as pw:
        try:
            b = pw.chromium.launch(args=["--no-sandbox"])
        except Exception as err:
            pytest.skip(f"chromium unavailable: {err}")
        yield b
        b.close()


@pytest.fixture
def site(tmp_path, browser, monkeypatch):
    """A running server on its own config, batches and labels; and a page opener."""
    config = tmp_path / "plotcall.yaml"
    batches = tmp_path / "batches"
    monkeypatch.setattr(plotcall.EarthEngine, "token",
                        lambda self: self.missing("not in this test"))
    real = plotcall.add_points
    monkeypatch.setattr(plotcall, "add_points",
                        lambda *a, **k: real(*a, **{**k, "outdir": batches}))
    share = plotcall.campaign_file
    monkeypatch.setattr(plotcall, "campaign_file",
                        lambda config, labels: share(config, labels, batches))
    httpd = plotcall.make_server(config, 0, tmp_path / "labels")
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = f"http://localhost:{httpd.server_port}"
    contexts = []

    class Site:
        folder = tmp_path
        asked = []

        def configure(self, text, points=POINTS):
            config.write_text(text, encoding="utf-8")
            if points:
                plotcall.add_points("p.csv", points, plotcall.Config(config))

        def open(self, page_name):
            ctx = browser.new_context(bypass_csp=page_name.startswith(("label_app", "map_app", "open")),
                                      viewport={"width": 1400, "height": 900})
            contexts.append(ctx)

            def route(r):
                url = r.request.url
                if url.startswith(base + "/batches/"):
                    path = batches / url.split("/batches/")[1].split("?")[0]
                    return r.fulfill(status=200 if path.exists() else 404,
                                     content_type="application/json",
                                     body=path.read_text(encoding="utf-8") if path.exists() else "")
                if url.startswith((base, "blob:", "data:")):
                    return r.continue_()
                self.asked.append(url)
                return r.abort()
            ctx.route("**/*", route)
            page = ctx.new_page()
            page.problems = []
            page.on("pageerror", lambda e: page.problems.append(str(e)))
            page.goto(f"{base}/{page_name}")
            return page

        def labels(self):
            path = tmp_path / "labels" / "demo.csv"
            return list(csv.DictReader(path.open(encoding="utf-8"))) if path.exists() else []

    yield Site()
    for ctx in contexts:
        ctx.close()
    httpd.shutdown()
    httpd.server_close()


def start(site, text=ONE_DATE, extra=""):
    site.configure(text)
    page = site.open("label_app.html?batch=batches/demo-r1-001.json&expert=e1" + extra)
    page.wait_for_function("typeof S !== 'undefined' && S.points.length > 0")
    page.evaluate("hideLoading()")
    page.wait_for_timeout(600)
    return page


def test_a_broken_config_stops_the_app_and_says_why(site):
    site.configure("project: {campaign: demo}\nevidense: {}\n", points=None)
    page = site.open("label_app.html")
    page.wait_for_selector("text=evidense")


def test_setup_page_writes_a_config_the_app_accepts(site):
    site.configure(ONE_DATE, points=None)
    page = site.open("setup.html")
    page.wait_for_selector("#problems :text('aved')")
    page.click("text=Two dates")
    page.wait_for_selector("text=Fill in the \"Before\" date")
    assert page.is_disabled("#save")
    page.fill("#date0", "2016")
    page.click("#add-class")
    page.locator("[placeholder=Name][aria-label=Name]").nth(2).fill("Bare rock")
    page.check("#ev-sentinel2_chips")
    page.click("#save")
    page.wait_for_selector("#problems >> text=Saved.")
    text = (site.folder / "plotcall.yaml").read_text(encoding="utf-8")
    assert "id: bare-rock" in text and "sentinel2_chips: true" in text
    page.set_input_files("#points", files=[{
        "name": "p.csv", "mimeType": "text/csv", "buffer": POINTS.encode()}])
    page.click("#add-points")
    page.wait_for_selector("text=2 points added in 1 batch")
    assert page.problems == []
    app = site.open("label_app.html")
    app.wait_for_function("typeof SCHEME !== 'undefined' && S.manifest && S.manifest.length === 1")
    assert app.evaluate("SCHEME.keys") == ["c2016", "c2021"]
    assert app.evaluate("CLASSES.map(c => c.key)") == ["forest", "water", "bare-rock"]


def test_one_date_is_labelled_and_saved_to_disk(site):
    page = start(site)
    assert page.locator("#date-calls").inner_text().count("2021") >= 1
    page.keyboard.press("a")
    page.keyboard.press("2")
    page.keyboard.press("Enter")
    page.wait_for_function("Outbox.size() === 0 && SYNC.state === 'accepted'", timeout=15000)
    [row] = site.labels()
    assert row["point_id"] == "001" and row["class_2021"] == "forest"
    assert row["expert_id"] == "e1" and row["campaign"] == "demo"
    assert row["transition"] == "" and row["is_change"] == ""
    # Another browser, same person: the answer comes back from the file.
    again = site.open("label_app.html?batch=batches/demo-r1-001.json&expert=e1")
    again.wait_for_function("typeof S !== 'undefined' && S.labels && Object.keys(S.labels).length === 1")
    assert page.problems == [] and again.problems == []


def test_nothing_from_the_built_in_legend_is_left(site):
    page = start(site)
    text = page.evaluate("document.body.textContent")
    for word in ("2018", "Cropland", "Artificial"):
        shown = page.evaluate("""w => [...document.querySelectorAll('body *')]
            .filter(e => !['SCRIPT', 'STYLE', 'OPTION'].includes(e.tagName) && !e.children.length
                         && e.textContent.includes(w)).map(e => e.id + ': ' + e.textContent.slice(0, 80))""", word)
        assert shown == [], (word, shown)
    assert "Forest land" in text


def test_evidence_that_is_off_is_not_offered(site):
    page = start(site)
    for sel in ("#ev-mod-spectral", "#ev-mod-series", "#ev-off"):
        assert not page.is_visible(sel), sel
    assert page.evaluate("USES_EVIDENCE") is False
    assert not [u for u in site.asked if "earthengine" in u]


def test_an_own_layer_is_offered(site):
    page = start(site)
    assert "My tiles" in page.locator("#user-layers").inner_text() \
        or "My tiles" in page.locator("#user-layers").text_content()


def test_another_campaigns_batches_are_not_listed(site):
    start(site)
    site.configure(ONE_DATE.replace("campaign: demo", "campaign: other"))
    page = site.open("label_app.html")
    page.wait_for_function("typeof S !== 'undefined' && S.manifest && S.manifest.length")
    assert page.evaluate("S.manifest.map(b => b.batch_id)") == ["other-r1-001"]


def test_an_old_sheet_script_is_not_sent_answers_it_would_drop(site):
    """An older Code.gs answers ok and throws class_2021 away."""
    page = start(site)
    sent = []

    def old(route):
        if route.request.method == "POST":
            sent.append(route.request.post_data)
            return route.fulfill(json={"ok": True, "accepted": ["001"]})
        return route.fulfill(json={"ok": True, "rows": [], "labelled": []})
    page.route("**/api/labels*", old)
    page.evaluate("syncPing()")
    page.keyboard.press("a")
    page.keyboard.press("2")
    page.keyboard.press("Enter")
    page.wait_for_function("SYNC.state === 'rejected'", timeout=15000)
    page.wait_for_timeout(2500)
    assert sent == [] and page.evaluate("Outbox.size()") == 1


def test_changing_a_date_in_setup_changes_its_column(site):
    """An example's dates carry labels. Left behind, they misfile the answers."""
    site.configure(ONE_DATE.replace("[2021]", '[{label: "2021", date: 2021-07-01, hint: x}]'),
                   points=None)
    page = site.open("setup.html")
    page.wait_for_selector("#problems :text('aved')")
    page.fill("#date0", "2022")
    page.click("#save")
    page.wait_for_selector("#problems >> text=Saved.")
    app = site.open("label_app.html")
    app.wait_for_function("typeof SCHEME !== 'undefined'")
    assert app.evaluate("SCHEME.first.col") == "class_2022"
    # Imagery only stays imagery only after a save.
    assert app.evaluate("USES_EVIDENCE") is False


def test_setup_locks_classes_that_have_labels_but_not_new_ones(site):
    site.configure(ONE_DATE)
    (site.folder / "labels").mkdir()
    (site.folder / "labels" / "demo.csv").write_text("campaign,point_id\ndemo,001\n")
    page = site.open("setup.html")
    page.wait_for_selector("text=already has 1 label")
    page.click("#add-class")
    remove = page.locator("[aria-label='Remove class']")
    assert [remove.nth(i).is_disabled() for i in range(3)] == [True, True, False]


def test_setup_keeps_a_layer_valid_when_its_kind_changes(site):
    site.configure(ONE_DATE, points=None)
    page = site.open("setup.html")
    page.wait_for_selector("#problems :text('aved')")
    card = page.locator(".layer").first
    card.locator("input[placeholder*='{z}']").fill("https://t.example/{year}/{z}/{x}/{y}.png")
    page.wait_for_selector("#problems :text('aved')")
    page.get_by_text("Offer it as a background map").click()
    card.locator("select").first.select_option("cog")
    page.locator("input[placeholder*='map.tif']").fill("https://t.example/map.tif")
    page.wait_for_selector("#problems :text('aved')")


def test_renaming_a_class_renames_what_is_saved(site):
    """Codes are out of sight, so one that stays behind is found out in R."""
    site.configure(ONE_DATE.replace("id: water, name: Open water", "id: water, name: Water"),
                   points=None)
    page = site.open("setup.html")
    names = page.locator("[aria-label=Name].mid")
    names.nth(1).fill("Bog")
    page.click("#save")
    page.wait_for_selector("#problems >> text=Saved.")
    text = (site.folder / "plotcall.yaml").read_text(encoding="utf-8")
    assert "id: bog" in text and "id: water" not in text
    # `forest` was given its own code; that is kept, and shown.
    names.nth(0).fill("Woodland")
    assert "saved as forest" in page.locator("#form").inner_text()


def test_points_chosen_before_saving_are_not_lost(site):
    site.configure(ONE_DATE, points=None)
    page = site.open("setup.html")
    page.wait_for_selector("#problems >> text=Saved.")
    page.set_input_files("#points", files=[{
        "name": "p.csv", "mimeType": "text/csv", "buffer": POINTS.encode()}])
    page.fill("#campaign", "renamed")
    page.click("#add-points")
    page.wait_for_selector("text=2 points added")
    assert "campaign: renamed" in (site.folder / "plotcall.yaml").read_text(encoding="utf-8")
    assert page.get_attribute("#points-said a", "href").endswith("renamed-r1-001.json")


def demo_page(page):
    page.wait_for_function("typeof S !== 'undefined' && S.points.length > 0")
    page.evaluate("hideLoading()")
    page.wait_for_timeout(300)


def label(page):
    for key in ("a", "2", "Enter"):
        page.keyboard.press(key)
    page.wait_for_function("Object.keys(S.labels).length === 1")
    page.wait_for_timeout(500)


def test_try_it_uses_unsaved_settings_and_saves_nothing(site):
    site.configure(ONE_DATE + "backend: {sheet_url: 'https://sheet.example/exec'}\n", points=None)
    before = (site.folder / "plotcall.yaml").read_text(encoding="utf-8")
    page = site.open("setup.html")
    page.locator("[aria-label=Name].mid").nth(0).fill("Woodland")
    with page.expect_popup() as popup:
        page.click("#try")
    app = popup.value
    # The popup keeps the page's policy, which refuses wait_for_function.
    app.wait_for_selector("#date-calls >> text=Woodland")
    app.wait_for_timeout(1500)
    assert app.is_visible("#demo-note")
    assert (site.folder / "plotcall.yaml").read_text(encoding="utf-8") == before
    assert not [u for u in site.asked if "sheet.example" in u]


@pytest.mark.parametrize("name, answers", [("one-date", 1), ("change", 2)])
def test_the_public_demo_labels_and_sends_nothing(site, name, answers):
    site.configure(ONE_DATE + "backend: {sheet_url: 'https://sheet.example/exec'}\n")
    page = site.open(f"label_app.html?demo={name}&sheetUrl=https://sheet.example/exec")
    demo_page(page)
    assert page.evaluate("[SCHEME.dates.length, Expert.id(), CFG.sheetUrl]") == [answers, "guest", ""]
    if answers == 2:
        page.keyboard.press("z")
    label(page)
    assert page.evaluate("Outbox.size()") == 0
    assert site.labels() == [] and not [u for u in site.asked if "sheet.example" in u]
    assert page.problems == []


def test_a_demo_name_cannot_reach_another_file(site):
    site.configure(ONE_DATE)
    page = site.open("label_app.html?demo=../plotcall")
    page.wait_for_function("typeof CFG !== 'undefined'")
    assert not page.evaluate("CFG.demo")


def test_the_last_interpreter_is_not_carried_into_another_campaign(site):
    two = ONE_DATE.replace("[{id: e1, name: Ann}]", "[{id: anna, name: Anna}, {id: bob, name: Bob}]")
    site.configure(two)
    page = site.open("label_app.html")
    page.evaluate("""localStorage.setItem('recover-labels:expert:demo',
                     JSON.stringify({id: 'e1', name: 'Ann'}))""")
    page.reload()
    page.wait_for_function("typeof Expert !== 'undefined' && S.batch")
    assert page.evaluate("Expert.id()") == ""


def test_a_label_reaches_the_file_at_once(site):
    page = start(site)
    label(page)
    page.wait_for_function("Outbox.size() === 0", timeout=2000)
    assert len(site.labels()) == 1


def test_a_batch_for_everyone_opens_for_a_returning_interpreter(site):
    site.configure(ONE_DATE)
    page = site.open("label_app.html?expert=e1")
    page.wait_for_function("typeof S !== 'undefined' && S.batch")
    assert page.evaluate("S.batch.batch_id") == "demo-r1-001"


TWO_PEOPLE = ONE_DATE.replace("[{id: e1, name: Ann}]", "[{id: e1, name: Ann}, {id: e2, name: Bo}]") \
    + "backend: {sheet_url: 'https://sheet.example/exec'}\n"
MANY = "id,lon,lat\n" + "".join(f"{i:03d},{10 + i / 100},60.0\n" for i in range(20))


def shared(site, text):
    """The campaign file, made with the button, and what the page said about it."""
    page = site.open("setup.html")
    page.wait_for_selector("#problems >> text=Saved.")
    with page.expect_download() as got:
        page.click("#make-file")
    return page, Path(got.value.path()).read_bytes(), got.value.suggested_filename


def choose(page, body, name="demo.plotcall.json"):
    page.set_input_files("#file", files=[{"name": name, "mimeType": "application/json", "buffer": body}])


def test_a_campaign_file_goes_out_and_the_labels_come_back(site):
    no_sheet = TWO_PEOPLE.split("backend")[0]
    site.configure(no_sheet, points=None)
    plotcall.add_points("p.csv", MANY, plotcall.Config(site.folder / "plotcall.yaml"), split=True)
    setup, body, name = shared(site, no_sheet)
    assert name == "demo.plotcall.json"
    for f in (site.folder / "batches").glob("*"):
        f.unlink()                      # the labeller's site has none of this

    page = site.open("open.html")
    choose(page, body)
    page.click("text=Bo")
    page.wait_for_url("**/label_app.html?file=*")
    page.wait_for_function("typeof S !== 'undefined' && S.points.length > 0")
    assert page.evaluate("[Expert.id(), CFG.sheetUrl, CLASSES.length, S.points.length]") == ["e2", "", 2, 20]
    demo_page(page)
    label(page)
    assert "+" in page.evaluate("Object.values(S.labels)[0].app_version")
    page.reload()                       # and it is all still there tomorrow
    page.wait_for_function("typeof S !== 'undefined' && Object.keys(S.labels).length === 1")
    page.evaluate("hideLoading()")
    with page.expect_download() as got:
        page.evaluate("exportBatch()")
    assert site.labels() == []

    setup.set_input_files("#collect", files=[{"name": "bo.csv", "mimeType": "text/csv",
                                              "buffer": Path(got.value.path()).read_bytes()}])
    setup.wait_for_selector("text=1 new and 0 updated labels, from 1 person")
    assert [r["expert_id"] for r in site.labels()] == ["e2"]
    assert page.problems == [] and setup.problems == []


def test_a_new_person_is_not_taken_for_the_last_one(site):
    site.configure(TWO_PEOPLE)
    _, body, _ = shared(site, TWO_PEOPLE)
    page = site.open("open.html")
    choose(page, body)
    page.click("text=Ann")
    page.wait_for_url("**/label_app.html?file=*")
    page.goto(page.url.split("/label_app")[0] + "/open.html")
    choose(page, body)
    page.click("text=My name is not here")
    page.wait_for_url("**/label_app.html?file=*")
    demo_page(page)
    assert page.evaluate("Expert.id()") != "e1"


def test_a_file_uses_its_own_sheet_and_queue(site):
    """Two studies called the same, opened on one site, stay apart."""
    site.configure(TWO_PEOPLE)
    _, body, _ = shared(site, TWO_PEOPLE)
    f = json.loads(body)
    other = {**f, "id": "b" * 16, "yaml": f["yaml"].replace("sheet.example", "other.example")}
    page = site.open("open.html")
    choose(page, body)
    page.click("text=Ann")
    page.wait_for_url("**/label_app.html?file=*")
    demo_page(page)
    label(page)
    assert page.evaluate("Outbox.size()") == 1

    page.goto(page.url.split("/label_app")[0] + "/open.html")
    choose(page, json.dumps(other).encode())
    page.click("text=Ann")
    page.wait_for_url("**/label_app.html?file=bbbb*")
    demo_page(page)
    assert page.evaluate("[Outbox.size(), Object.keys(S.labels).length, CFG.sheetUrl]") \
        == [0, 0, "https://other.example/exec"]


def test_wrong_files_are_explained(site):
    site.configure(ONE_DATE)
    page = site.open("open.html")
    for body, name, words in ((ONE_DATE, "plotcall.yaml", "settings file, without any points"),
                              ("id,lon,lat\n", "p.csv", "not a PlotCall campaign file"),
                              ('{"plotcall_file": 2}', "x.json", "newer PlotCall"),
                              ('{"plotcall_file": 1, "id": "../x"}', "x.json", "damaged")):
        choose(page, body.encode(), name)
        page.wait_for_selector(f"#said >> text={words}")


def test_a_campaign_file_dropped_on_the_app_opens(site):
    site.configure(ONE_DATE)
    _, body, _ = shared(site, ONE_DATE)
    page = start(site)
    page.evaluate("""text => { const t = new DataTransfer();
        t.items.add(new File([text], 'x.json'));
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: t })); }""", body.decode())
    page.wait_for_selector("text=Who are you?")


def test_a_dropped_campaign_file_is_checked_first(site):
    site.configure(ONE_DATE)
    _, body, _ = shared(site, ONE_DATE)
    f = json.loads(body)
    page = start(site)
    asked = []
    page.on("dialog", lambda d: (asked.append(d.message), d.dismiss()))
    page.evaluate("f => CampaignFile.store(f)", f)
    drop = """text => { const t = new DataTransfer();
        t.items.add(new File([text], 'x.json'));
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: t })); }"""
    page.evaluate(drop, json.dumps({**f, "created": "2020-01-01T00:00:00+00:00"}))
    page.wait_for_timeout(500)
    assert len(asked) == 1 and "newer version" in asked[0]
    page.evaluate(drop, json.dumps({**f, "yaml": "classes: [{id: a}, {id: a}]"}))
    page.wait_for_selector("text=This campaign file has a problem")
    assert page.evaluate("id => CampaignFile.held(id).created", f["id"]) == f["created"]


def test_a_link_with_another_address_stops_the_app(site):
    """A label waiting to be sent must not follow a link to somebody else's server."""
    page = start(site)
    page.evaluate("localStorage.setItem('recover-labels:outbox', JSON.stringify({k: {point_id: 'x', notes: 'private'}}))")
    base = page.url.split("/label_app")[0]
    page.goto(base + "/label_app.html?sheetUrl=https://evil.example/exec&expert=e1")
    page.wait_for_selector("text=asks for another address")
    page.wait_for_timeout(1500)
    assert not [u for u in site.asked if "evil.example" in u]
    assert page.evaluate("CFG.sheetUrl") != "https://evil.example/exec"


def test_keys_do_nothing_behind_a_dialog(site):
    page = start(site)
    page.evaluate("setLoading('Read this', 'first')")
    page.mouse.click(5, 5)
    for key in ("a", "3", "Enter", "ArrowRight"):
        page.keyboard.press(key)
    assert page.evaluate("[S.i, SCHEME.any(cur), cur.conf, Object.keys(S.labels).length]") == [0, False, None, 0]
    page.keyboard.press("Escape")
    page.keyboard.press("a")
    assert page.evaluate("SCHEME.any(cur)") is True


def test_the_model_result_waits_for_the_label(site):
    page = start(site)
    page.evaluate("S.points[0].prior = {forest: 0.9}; goTo(0)")
    assert not page.is_visible("#model-hint")
    assert "0.9" not in page.text_content("#model-hint-body")
    page.evaluate("S.labels[S.points[0].id] = {point_id: S.points[0].id}; goTo(0)")
    assert page.is_visible("#model-hint")
    assert "0.900" in page.text_content("#model-hint-body")


def test_a_one_date_campaign_can_be_audited(site):
    site.configure(ONE_DATE)
    path = site.folder / "batches" / "demo-r1-001.json"
    batch = json.loads(path.read_text(encoding="utf-8"))
    batch["audit"] = True
    for p in batch["points"]:
        p["assigned"] = ["forest"]
    path.write_text(json.dumps(batch), encoding="utf-8")
    page = site.open("label_app.html?batch=batches/demo-r1-001.json&expert=e1")
    page.wait_for_function("typeof S !== 'undefined' && S.points.length > 0")
    page.evaluate("hideLoading()")
    page.wait_for_timeout(600)
    here = page.evaluate("S.points[S.i].id")
    page.keyboard.press("s")                          # water; the file says forest
    page.keyboard.press("2")
    page.keyboard.press("Enter")
    page.wait_for_selector("#cal-feedback .audit-reason")
    assert page.evaluate("S.points[S.i].id") == here
    page.click("#cal-feedback [data-reason=ambiguous]")
    page.wait_for_function("Outbox.size() === 0 && SYNC.state === 'accepted'", timeout=15000)
    [row] = site.labels()
    assert (row["class_2021"], row["assigned"], row["blind_transition"],
            row["mismatch_reason"]) == ("water", "forest", "water", "ambiguous")
    assert "blind_transition" in page.evaluate("toCSV(Object.values(S.labels))").split("\n")[0]
    assert page.problems == []


def test_a_batch_for_everyone_says_so_and_can_be_completed(site):
    page = start(site)
    page.evaluate("showBatchPicker('')")
    row = page.locator("#loading button.pick").first
    assert "for everyone" in row.text_content() and "completed" not in row.text_content()
    page.evaluate("S.manifest[0].completed = true; renderBatchSelect(); showBatchPicker('')")
    assert "completed" in page.locator("#loading button.pick").first.text_content()
    assert "completed" in page.evaluate("$('batch-select').options[0].textContent")
    assert page.problems == []


def test_an_own_layers_legend_opens_in_its_box(site):
    page = start(site)
    page.evaluate("eeActive.key = Object.keys(EE_LAYERS)[0]; renderEELegend()")
    assert page.is_visible("#ee-legend-box")
    assert page.text_content("#ee-legend-title") == "My tiles"
    page.evaluate("$('ee-legend-close').click()")
    assert not page.is_visible("#ee-legend-box")
