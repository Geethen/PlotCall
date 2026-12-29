<p align="center">
  <img src="docs/icon.svg" width="96" height="96" alt="">
</p>

<h1 align="center">PlotCall</h1>

<p align="center"><strong>One point. One pixel. One call.</strong></p>

<p align="center"><a href="https://geethen.github.io/PlotCall/demo/"><strong>Try the demo</strong></a> in your browser. No account or installation.</p>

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

## Contents

[Why use it](#why-use-it) ·
[What it looks like](#what-it-looks-like) ·
[How it fits together](#how-it-fits-together) ·
[Try it locally](#try-it-locally) ·
[Setup guides](#setup-guides) ·
[Build batches](#build-batches) ·
[Baked evidence](#optional-baked-evidence) ·
[Configure a deployment](#configure-a-deployment) ·
[Round reports](#output-and-round-reports) ·
[Interpretation limits](#interpretation-limits)

## Why use it

PlotCall makes several parts of a visual-interpretation protocol explicit:

- **Spatial support:** the yellow polygon is the exact Sentinel-2 grid cell being classified. Wider map guides provide context but are not the labelled unit.
- **Independent interpretation:** the model value under assessment is hidden until the sample has been saved. This reduces anchoring. A call changed afterwards replaces the first one.
- **Consistent evidence:** both endpoint years use the same display controls, and optional time-series and auxiliary products are presented as supporting evidence rather than ground truth.
- **Traceable decisions:** exports include the two class calls, transition, confidence, flags, notes, reader, batch and timestamp.
- **Agreement sampling:** batches can assign some points to more than one reader, allowing inter-reader agreement to be estimated.
- **Recoverable work:** labels are saved locally, queued when submission fails, and can be exported and restored.

These features improve consistency and auditability. They do not make visual labels error-free or turn agreement into accuracy.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## What it looks like

![PlotCall interpretation view: an Esri World Imagery basemap with the yellow 10 m label square at the centre, the call panel on the right and the annual Sentinel-2 filmstrip along the bottom](docs/screenshots/interpretation-view.jpg)

The interpretation view. The **yellow square** is the Sentinel-2 cell being classified; the white square is a 100 m scale guide, and a dashed 5 km square gives landscape context. Neither is the labelled unit. The strip along the bottom is one clear Sentinel-2 image per year for that cell, and the panel on the right carries the two class calls.

| | |
| --- | --- |
| [![Two Esri Wayback releases, 2018 and 2024, split by a swipe divider](docs/screenshots/archive-swipe.jpg)](docs/screenshots/archive-swipe.jpg) | [![One year of the filmstrip enlarged, with the spectral profile and index series beside it](docs/screenshots/filmstrip-lightbox.jpg)](docs/screenshots/filmstrip-lightbox.jpg) |
| **The two endpoint years, side by side.** Archive imagery is stepped by release date, snapped to the two target years, and compared under a draggable divider. | **One clear image per year.** Any year can be enlarged and stepped through; the strip and its display stretch are baked into the batch, so it loads without Earth Engine. |
| [![The call panel: land cover in 2018 and 2024, interpretation flags, required confidence, notes and the derived transition](docs/screenshots/call-panel.png)](docs/screenshots/call-panel.png) | [![Spectral profile by year and a vegetation index series with every observation plotted](docs/screenshots/evidence-charts.png)](docs/screenshots/evidence-charts.png) |
| **The call.** Two independent class calls, image-quality and interpretation flags, a required confidence, free-text notes, and the transition the app derives from the two years. | **Sentinel-2 measurements for the cell.** Reflectance by wavelength, one line per year, and NDVI, NDMI or NBR through time, with every clear observation optionally plotted behind the annual points. |
| [![Auxiliary land-cover products listed with their own year ranges](docs/screenshots/auxiliary-maps.png)](docs/screenshots/auxiliary-maps.png) | [![Map controls: basemap selector, the three map guides and the Earth Engine section](docs/screenshots/map-controls.png)](docs/screenshots/map-controls.png) |
| **Existing maps, last and folded away.** Other classifications are supporting evidence, not ground truth, so they sit below the imagery, and each row states the years it actually covers. | **Map controls.** Basemap choice, the three drawn guides, optional Earth Engine reference layers, and the batch, export and sync controls. |

![The opening brief: what to classify, the three class definitions and the six steps of the protocol](docs/screenshots/brief.jpg)

The brief opens the session and states the unit, the legend and the keys. Calibration batches with agreed reference interpretations run before real labelling.

Screenshots show a labelling round with baked evidence. The bundled demo batch is smaller and has no baked sidecars, so its filmstrip and charts fall back to live Earth Engine.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## How it fits together

![PlotCall architecture: batches and their evidence are built once with Python, the app directory is served as static files, and interpretation happens in the browser](docs/architecture.svg)

Three stages, and only the first needs Python or an Earth Engine account. Batches and evidence are built once per round; `app/` is then a folder of static files that any web root can serve; the browser keeps drafts and an outbox, so a dropped connection loses nothing.

<p align="right"><a href="#contents">↑ back to contents</a></p>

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

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Setup guides

These guides walk through the steps that need a Google or GitHub account, written for someone at home in R and the Earth Engine Code Editor rather than in Cloud Console. Each guide includes a **What to avoid** section.

| Guide | You need it when |
| --- | --- |
| [Run PlotCall on your own computer](docs/guides/run-locally.md) | You want to try the app, build batches or bake evidence |
| [Configuring PlotCall](docs/configuration.md) | You want your own classes, dates, evidence or map layers |
| [Improve a map with your corrections](docs/guides/improve-a-map.md) | You have a classified map and want better training data |
| [Prepare your points from R or Earth Engine](docs/guides/prepare-points.md) | You have sample points and need batches. Covers coordinate traps and private columns |
| [Set up the Google Sheet backend](docs/guides/google-sheet-backend.md) | Several people label at once. Covers keeping the Sheet to a few people and a stable `/exec` URL |
| [Earth Engine without labeller sign-in](docs/guides/gee-service-account.md) | Labellers should see Earth Engine layers with no Google popup. Covers the service account, roles and key handling |
| [Earth Engine access for baking evidence](docs/guides/earth-engine-for-baking.md) | You want the filmstrip and charts prepared ahead of time |
| [Publish the app for your labellers](docs/guides/publish-github-pages.md) | Labellers need a web link. Covers what a public site exposes |
| [What is secret and what is not](docs/guides/secrets-and-public-values.md) | You are about to commit configuration, or a key may have leaked |

**The two rules that matter most:**

- The Earth Engine service-account key never goes into the repository or the page.
- A published site serves every batch file, including its coordinates, to anyone with the address.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Scientific workflow

1. Define the target population, sampling design, class legend and interpretation protocol.
2. Prepare a candidate table and create finite batches.
3. Assign readers and a deliberate overlap fraction.
4. Add optional evidence using documented dataset versions and processing parameters.
5. Run calibration batches with agreed reference interpretations.
6. Collect labels, and export them before any review that may change them: a changed call replaces the first.
7. Estimate completion, disagreement and yield by acquisition channel.
8. Resolve or model disagreement according to a protocol specified before analysis.

PlotCall supports this workflow; it does not choose the sampling design or adjudication rule.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Build batches

The candidate file must contain longitude and latitude columns. [Prepare your points](docs/guides/prepare-points.md) shows how to write it from R or Earth Engine, and which mistakes the builder does not catch. Common optional fields include `id`, `channel`, `rank`, `score`, `cell_km`, `primary_expert` and `required_readers`.

```bash
uv run plotcall batches \
  --candidates candidates.csv \
  --channel coverage \
  --batch-size 100 \
  --experts e1,e2 \
  --double-frac 0.05 \
  --campaign example
```

This writes batch JSON files and `app/batches/index.json`. Use `--exclude-labelled labels.csv` when constructing a later round so already interpreted points are not sampled again.

Available acquisition-channel labels are `coverage`, `uncertainty`, `retrieval` and `random`. They describe how a point was selected; the builder does not implement those sampling algorithms.

For calibration, provide points with an agreed transition column:

```bash
uv run plotcall batches \
  --candidates calibration.csv \
  --calibration \
  --reference-col transition \
  --stage teach \
  --feedback immediate
```

A qualification batch can instead use `--stage qualify --feedback end`.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Optional baked evidence

Static evidence avoids repeated remote computation and lets the main interpretation workflow continue without Earth Engine. Install the optional dependencies first:

```bash
python -m pip install -e ".[bake]"
earthengine authenticate
```

Then build the desired products:

```bash
uv run --extra bake plotcall evidence --batch app/batches/b001.json
uv run --extra bake plotcall chips --batch app/batches/b001.json
uv run --extra bake plotcall dense --batch app/batches/b001.json
uv run plotcall wayback --batch app/batches/b001.json   # archive capture dates; no account needed
```

See [Earth Engine access for baking](docs/guides/earth-engine-for-baking.md) for setting up the Cloud project and default project the bakers rely on.

The builders update the batch and create sidecar files where required. Commit both together. Their recipes, dataset identifiers, date ranges and versions are part of the scientific provenance and should be recorded for each deployment.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Configure a deployment

Everything about a campaign is in `app/plotcall.yaml`. Change it with the Setup page or a text editor.

| Block | What it sets |
| --- | --- |
| `labelling` | One date (what is here?) or two (what changed?) |
| `classes`, `rules`, `flags` | The legend and the written protocol |
| `evidence` | Dated high-resolution archive, Sentinel-2 chips, spectral signature, annual or dense time series, reference maps |
| `layers` | Your own Earth Engine assets, map tiles, WMS or cloud-optimised GeoTIFFs |
| `experts`, `backend`, `earth_engine` | Who labels, where labels go, how Earth Engine connects |

[Configuring PlotCall](docs/configuration.md) explains every setting, and [`examples/`](examples) has campaigns to copy. If the repository secret `LABEL_APP_CONFIG_JS` is set, it replaces `app/config.js` during deployment, and its values win over the YAML.

`sheet_url`, `submit_token`, project IDs and OAuth client IDs are visible to every browser and must not be treated as secrets. Never put an Earth Engine service-account private key in browser code or repository configuration. [What is secret and what is not](docs/guides/secrets-and-public-values.md) lists every value and what to do if a key leaks.

### Publish the app

`app/` is the whole website: upload it to any static web root. The included workflow publishes it to GitHub Pages on every push to `main`, which requires **Settings ▸ Pages ▸ Source: GitHub Actions** to be set on the repository — without it the deploy job fails with `Get Pages site failed`. See [Publish the app](docs/guides/publish-github-pages.md), including what a public site exposes.

### The Sheets backend

The supplied backend is an Apps Script bound to a Google Sheet. Its only powers are the ones `Code.gs` grants it: append a label row, return this campaign's rows, and mint a short-lived read-only Earth Engine token.

1. Create a Google Sheet.
2. Open **Extensions → Apps Script**.
3. Copy `app/apps_script/Code.gs`.
4. Set the script properties described at the top of that file.
5. Deploy it as a web application and place its `/exec` URL in `app/plotcall.yaml` as `backend.sheet_url`.
6. Verify `<sheetUrl>?action=ping` before a labelling session.

The step-by-step version, with the Workspace-account limits, the "unverified app" screen and who should get access to the Sheet, is [Set up the Google Sheet backend](docs/guides/google-sheet-backend.md). For Earth Engine layers without a labeller sign-in, follow [the service-account guide](docs/guides/gee-service-account.md).

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Output and round reports

The natural record key is:

```text
(campaign, batch_id, point_id, expert_id)
```

Important exported fields include `class_2018`, `class_2024`, `transition`, `confidence`, interpretation flags, imagery flags, notes and `labelled_at`.

Download labels from the backend or combine local exports:

```bash
uv run plotcall rounds --url "YOUR_APPS_SCRIPT_EXEC_URL" --campaign example
uv run plotcall rounds --csv exports/*.csv --campaign example
```

The report describes returned calls, exclusions, disagreement and observed change yield. If a decision threshold is part of the design, supply it explicitly with `--binding`. An observed yield is conditional on the sample and interpretation process; it is not a population prevalence estimate unless the sampling design supports that inference.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Default interpretation protocol

The included example uses three broad classes:

- **Nature:** cover that is neither cultivated nor built, including forest, shrub, permanent grassland, wetland, water and bare ground.
- **Cropland:** planted or cultivated cover, including arable land, orchards and crop plantations.
- **Artificial:** built or engineered cover, including buildings, transport surfaces, quarries and mines.

The reader assigns the majority class within the yellow 10 m cell for both endpoint years. The app derives the transition from those two calls.

This legend is what the shipped `app/plotcall.yaml` contains, and you can replace it. If you do, rebuild calibration batches with your own class ids, and re-bake any evidence.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Interpretation limits

- A visual interpretation is an observation with uncertainty, not ground truth.
- Low confidence and “cannot interpret” have different meanings and should remain distinct.
- Agreement measures consistency between readers, not correctness.
- Auxiliary maps may share training data or correlated errors with the model being assessed.
- Archive imagery may not match the nominal endpoint date; record substantial date gaps.
- A 10 m cell can contain mixed cover, registration error or a boundary.
- Yield from uncertainty or retrieval samples cannot be read as area prevalence without appropriate inclusion probabilities or weighting.
- Changes to imagery sources, compositing, stretch, legend or evidence order can change the measurement process.

Preserve the deployed app version, batch files, evidence metadata and written protocol with the resulting labels.

<p align="right"><a href="#contents">↑ back to contents</a></p>

## Tests

```bash
uv run python -m pytest
```

Browser tests use Playwright. Install its browser runtime when required:

```bash
uv run python -m playwright install chromium
```

<p align="right"><a href="#contents">↑ back to contents</a></p>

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

<p align="right"><a href="#contents">↑ back to contents</a></p>

To report a problem or send a change, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License and attribution

Code is released under the MIT License. The libraries that ship with it are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). To cite PlotCall, use [CITATION.cff](CITATION.cff). Imagery and derived products retain the terms and attribution requirements of their source datasets. The interface includes source attribution for the default map and evidence layers.

<p align="right"><a href="#contents">↑ back to contents</a></p>
