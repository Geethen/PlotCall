# Changelog

Changes that matter to people running or labelling a campaign. The layout follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Changes made before the first release are grouped by date.

## Unreleased

Nothing yet.

## 0.1.0 - 2026-12-29

The first numbered release.

**Before you upgrade:**

- Redeploy the current `Code.gs` if you use a Google Sheet. Until then, audit labels stay on the reader's computer, calibration stages are not stored, and campaigns that share a Sheet can still see which samples the other has labelled.
- Rebuild batches made from a table with extra columns, such as a model's class. Older batch files still show those columns before the reader answers.
- The scripts are now one command. Use `uv run plotcall` instead of `uv run plotcall.py`, `plotcall batches` instead of `python src/build_label_batches.py`, `plotcall rounds` instead of `python src/label_rounds.py`, and `plotcall evidence`, `chips`, `dense` or `wayback` for the rest.
- Run `plotcall rounds` again on rounds that pool several batches or campaigns, or where readers disagreed. Yield and agreement may change.

### Added

- **A documentation site** at <https://geethen.github.io/PlotCall/docs/>. New pages: how to label, how to run a campaign, what each exported column means, and the commands and Python functions.
- **A worked example.** Twelve points and two simulated readers, with the report they should give and how each number is worked out. It needs no account.
- **Rules for coding agents** in `AGENTS.md`, and `tools/check.py`, which makes every check that runs on a pull request.
- **`CITATION.cff`** and **`THIRD_PARTY_LICENSES.md`.**
- **An installable Python package.** `import plotcall` gives the functions that name a label cell, prepare points and measure agreement. Installed outside the repository, `plotcall` keeps the campaign in the folder you start it from.
- **Label audits.** Readers can re-read samples that already have a label. The existing label appears only after they save their own answer, and their first answer is kept even if they revise it. If the two differ, they give a reason. Round reports list audits separately.
- **Archive capture dates prepared in advance.** `plotcall wayback` stores the dates for each reader's first samples, so they appear without waiting. No account is needed.
- **Completed batches.** Batches are marked when a reader has finished, and a batch can be closed for everyone.
- **Copy link** gives an address that opens the same sample, without the sender's reader ID.

### Changed

- The labelling app's code is split from one file into 21, by subject. Nothing changes for readers, except that the app does not start if one of its files fails to load, and says so. If you host the app yourself, upload the whole `app/` folder.
- **Extra columns in a points file are hidden until the reader has saved.** Before, they were shown at once, so a column such as `model_class` gave the model's answer away. To show one from the start, start its name with `show_`, for example `show_slope`.
- In round reports, a sample whose readers disagree is shared equally between their answers, so the yields in a channel never add up to more than 100%.
- Annual Sentinel-2 values are read on the label cell's own UTM grid. Before, they could come from a neighbouring pixel. The evidence version is now `ev3`.
- Capture dates for upcoming samples are looked up in the background.
- The batch list shows readers' names instead of their IDs.
- The legend for a map layer has its own box.
- Only one of the image archive, a chosen basemap and an Earth Engine layer is shown at a time.

### Fixed

- The published site no longer mixes old and new files in the minutes after an update.
- Round reports count the points with a change call in each batch. Before, a point that two readers both called a change counted twice.
- The page header no longer says how a batch was selected, for example "uncertainty channel".
- A model's `prior` and `conformal_set` from a points file are shown only after the save, as intended.
- Round reports no longer treat the same sample ID in two batches or campaigns as one sample.
- The teaching or qualification stage is saved with each calibration label, so the two are reported separately.
- Campaigns that share a Google Sheet no longer restore each other's labels, and importing another campaign's export is refused.
- Two open tabs no longer remove each other's unsent labels.
- The app says so when the browser cannot store a label. It used to say "Saved".
- Exporting from an empty Google Sheet gives an empty table instead of an error.
- A failed capture-date lookup now says so and can be retried. It was reported as missing data.
- Esri's global base map is no longer reported as having a capture date.

## 2026-12-28

**Before you upgrade:** campaign settings are now in `app/plotcall.yaml`. Values in `app/config.js` still work and take priority. To collect map labels in a Google Sheet, redeploy the current `Code.gs`.

### Added

- **One settings file.** Classes, one or two dates, evidence, map layers and readers are set in `app/plotcall.yaml`, by hand or on the new Setup page.
- **Local server.** `uv run plotcall` runs the app on your computer and saves labels as CSV.
- **Campaign files.** *Share with labellers* makes one file that a labeller opens to start work.
- **Map mode.** Draw corrections on a classified map and export them as training data.
- A public demo, example campaigns and step-by-step setup guides.

### Changed

- The model's result is offered only after the sample is saved.

### Fixed

- A link can no longer redirect where labels are sent or where points come from.
- Keyboard shortcuts no longer label the sample behind an open dialog.
- The Google Sheet stores label text as text, so `0012` keeps its zeros and text starting with `=` is not run as a formula.

## 2026-09-28

### Added

- Calibration results can be reviewed together, with disagreements first, and downloaded as CSV.

### Fixed

- Each calibration sample shows its own reference. Previously, going back showed the latest one.
- Restoring saved labels from a Google Sheet is retried after a failure, and the app says when it could not load them.

## 2026-09-14

### Changed

- The app's code was split from one HTML file into separate style and script files.

### Fixed

- Display of the Sentinel-2 image strip and map layers.

## 2026-09-04

First public version: the interpretation app, scripts for building batches and evidence, a Google Sheets backend and round reports.
