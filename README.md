<p align="center">
  <img src="docs/icon.svg" width="96" height="96" alt="">
</p>

<h1 align="center">PlotCall</h1>

<p align="center"><strong>One point. One pixel. One call.</strong></p>

<p align="center"><a href="https://geethen.github.io/PlotCall/demo/"><strong>Try the demo</strong></a> in your browser. No account or installation. · <a href="https://geethen.github.io/PlotCall/docs/"><strong>Documentation</strong></a></p>

<p align="center">
  <a href="https://github.com/Geethen/PlotCall/actions/workflows/tests.yml"><img src="https://github.com/Geethen/PlotCall/actions/workflows/tests.yml/badge.svg" alt="tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue.svg" alt="MIT licence"></a>
  <img src="https://img.shields.io/badge/build%20step-none-brightgreen.svg" alt="no build step">
  <img src="https://img.shields.io/badge/interpreter%20sign--in-not%20required-brightgreen.svg" alt="no interpreter sign-in">
</p>

---

PlotCall has two modes. You choose one when you set up a campaign:

| | **Label points** | **Improve a map** |
| --- | --- | --- |
| People | interpret sampled points, one 10 m cell at a time | draw on a map where a model is wrong |
| Use it for | validation and design-based area estimates | training data, round after round ([guide](docs/guides/improve-a-map.md)) |

The rest of this page is mostly about the first. PlotCall is a browser application for independent visual interpretation of land cover at a fixed Sentinel-2 cell. The included protocol asks a reader to classify the same 10 m cell in 2018 and 2024, producing an endpoint-to-endpoint transition label.

The repository contains the static application, batch builders, optional evidence builders, a Google Sheets backend, and tools for summarising completed rounds.

## Why use it

PlotCall makes several parts of a visual-interpretation protocol explicit:

- **Spatial support:** the yellow polygon is the exact Sentinel-2 grid cell being classified. Wider map guides provide context but are not the labelled unit.
- **Independent interpretation:** the model value under assessment is hidden until the sample has been saved. This reduces anchoring. A call changed afterwards replaces the first one.
- **Consistent evidence:** both endpoint years use the same display controls, and optional time-series and auxiliary products are presented as supporting evidence rather than ground truth.
- **Traceable decisions:** exports include the two class calls, transition, confidence, flags, notes, reader, batch and timestamp.
- **Agreement sampling:** batches can assign some points to more than one reader, allowing inter-reader agreement to be estimated.
- **Recoverable work:** labels are saved locally, queued when submission fails, and can be exported and restored.

These features improve consistency and auditability. They do not make visual labels error-free or turn agreement into accuracy.

## What it looks like

![PlotCall interpretation view: an Esri World Imagery basemap with the yellow 10 m label square at the centre, the folded map controls beside it and the call panel on the right](docs/screenshots/interpretation-view.jpg)

The interpretation view. The **yellow square** is the Sentinel-2 cell being classified; the white square is a 100 m scale guide, and a dashed 5 km square gives landscape context. Neither is the labelled unit. The panel on the right carries the two class calls. When a batch has Sentinel-2 images, a strip along the bottom shows one clear image per year.

| | |
| --- | --- |
| [![Two Esri Wayback releases, 2018 and 2024, split by a swipe divider](docs/screenshots/archive-swipe.jpg)](docs/screenshots/archive-swipe.jpg) | [![One year of the filmstrip enlarged, with the spectral profile and index series beside it](docs/screenshots/filmstrip-lightbox.jpg)](docs/screenshots/filmstrip-lightbox.jpg) |
| **The two endpoint years, side by side.** Archive imagery is stepped by release date, snapped to the two target years, and compared under a draggable divider. | **One clear image per year.** Any year can be enlarged and stepped through; the strip and its display stretch are baked into the batch, so it loads without Earth Engine. |
| [![The call panel: land cover in 2018 and 2024, interpretation flags, required confidence, notes and the derived transition](docs/screenshots/call-panel.png)](docs/screenshots/call-panel.png) | [![Spectral profile by year and a vegetation index series with every observation plotted](docs/screenshots/evidence-charts.png)](docs/screenshots/evidence-charts.png) |
| **The call.** Two independent class calls, image-quality and interpretation flags, a required confidence, free-text notes, and the transition the app derives from the two years. | **Sentinel-2 measurements for the cell.** Reflectance by wavelength, one line per year, and NDVI, NDMI or NBR through time, with every clear observation optionally plotted behind the annual points. |
| [![Auxiliary land-cover products listed with their own year ranges](docs/screenshots/auxiliary-maps.png)](docs/screenshots/auxiliary-maps.png) | [![Map controls: basemap selector, the three map guides and the reference layers](docs/screenshots/map-controls.png)](docs/screenshots/map-controls.png) |
| **Existing maps, last and folded away.** Other classifications are supporting evidence, not ground truth, so they sit below the imagery, and each row states the years it actually covers. | **Map controls.** Basemap choice, the three drawn guides, optional reference layers, and the batch, export and sync controls. |

![The opening brief: what to classify, the three class definitions and the six steps of the protocol](docs/screenshots/brief.jpg)

The brief opens the session and states the unit, the legend and the keys. Calibration batches with agreed reference interpretations run before real labelling.

Most screenshots show the [public demo](https://geethen.github.io/PlotCall/demo/). The filmstrip, the charts and the existing maps come from an earlier labelling round with evidence prepared in advance; the demo has none, so it does not show them.

## How it fits together

![PlotCall architecture: batches and their evidence are built once with Python, the app directory is served as static files, and interpretation happens in the browser](docs/architecture.svg)

Three stages, and only the first needs Python or an Earth Engine account. Batches and evidence are built once per round; `app/` is then a folder of static files that any web root can serve; the browser keeps drafts and an outbox, so a dropped connection loses nothing.

## Try it locally

Install [`uv`](https://docs.astral.sh/uv/), then:

```bash
git clone https://github.com/Geethen/PlotCall.git
cd PlotCall
uv run plotcall
```

Your browser opens the **Setup** page. Choose your classes, dates and evidence, press **Try it** to see them on example points, then add a CSV of your own points and start labelling. Labels are saved on your computer in `data/labels/<campaign>.csv`. The demo batch is there to try first; its points are examples, not a sample.

To see every step from points to a report, with results you can check, follow the [worked example](docs/guides/worked-example.md).

High-resolution imagery works straight away. For Sentinel-2 evidence and Earth Engine layers, sign in once and start with the extra package:

```bash
uv run --extra bake earthengine authenticate
uv run --extra bake earthengine set_project YOUR-PROJECT
uv run --extra bake plotcall
```

To hand a campaign to labellers, press **Share with labellers** on the Setup page and send them the file: they [open it](https://geethen.github.io/PlotCall/open.html), pick their name and start. To collect their labels automatically, [attach a Google Sheet](docs/guides/google-sheet-backend.md) and [publish the app](docs/guides/publish-github-pages.md).

## Documentation

Everything is at **[geethen.github.io/PlotCall/docs](https://geethen.github.io/PlotCall/docs/)**, and in [`docs/`](docs) in this repository.

| You want to | Read |
| --- | --- |
| label points in somebody's campaign | [Label points](docs/guides/label-points.md) |
| see every step, from points to a report | [Worked example](docs/guides/worked-example.md) |
| run your own campaign | [All guides](docs/guides/README.md) |
| decide whether the results can answer your question | [Method and limits](docs/method.md) |
| read an exported file | [Label columns](docs/reference/label-columns.md) |
| use it from Python | [Python functions](https://geethen.github.io/PlotCall/docs/reference/python/) |

**The two rules that matter most:**

- The Earth Engine service-account key never goes into the repository or the page.
- A published site serves every batch file, including its coordinates, to anyone with the address.

## Interpretation limits

- A visual interpretation is an observation with uncertainty, not ground truth.
- Agreement measures consistency between readers, not correctness.
- Yield from uncertainty or retrieval samples cannot be read as area prevalence without appropriate inclusion probabilities or weighting.

[Method and limits](docs/method.md) has the full list and the recommended workflow.

## Tests

```bash
uv run python -m pytest
```

Browser tests use Playwright. Install its browser runtime when required:

```bash
uv run python -m playwright install chromium
```

## Repository layout

```text
app/
  label_app.html          static interpretation application
  setup.html              the Setup page
  demo/                   the public demo: two campaigns and their points
  plotcall.yaml           the campaign: classes, dates, evidence, layers
  config.js               deployment override, normally empty
  js/settings.js          defines and checks what plotcall.yaml may contain
  batches/                manifest, batches and optional evidence sidecars
  apps_script/Code.gs     optional Google Sheets and token backend
examples/                 campaigns to copy
src/plotcall/             the `plotcall` Python package and command
  cli.py                  the command: run, batches, rounds, evidence, ...
  server.py               run everything on your own computer
  build_label_batches.py  candidate table to finite batches
  build_batch_evidence.py summary evidence builder
  build_batch_chips.py    Sentinel-2 filmstrip builder
  build_batch_dense.py    dense spectral-series builder
  build_batch_wayback.py  archive capture dates for the first samples
  label_cell.py           Sentinel-2 cell geometry
  label_rounds.py         label collection and round summaries
tests/                    unit and browser tests
docs/                     architecture diagram, icon and screenshots
docs/configuration.md      every setting
docs/guides/              step-by-step setup guides
```

To report a problem or send a change, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License and attribution

Code is released under the MIT License. The libraries that ship with it are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). To cite PlotCall, use [CITATION.cff](CITATION.cff). Imagery and derived products retain the terms and attribution requirements of their source datasets. The interface includes source attribution for the default map and evidence layers.
