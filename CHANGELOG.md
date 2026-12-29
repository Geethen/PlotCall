# Changelog

Changes that matter to people running or labelling a campaign. The layout follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

No version has been released yet, so earlier changes are grouped by date.

## Unreleased

**Before you upgrade:** to use label audits with a Google Sheet, redeploy the current `Code.gs`. Until then, audit labels stay on the reader's computer.

### Added

- **Label audits.** Readers can re-read samples that already have a label. The existing label appears only after they save their own answer, and their first answer is kept even if they revise it. If the two differ, they give a reason. Round reports list audits separately.
- **Archive capture dates prepared in advance.** `src/build_batch_wayback.py` stores the dates for each reader's first samples, so they appear without waiting. No account is needed.
- **Completed batches.** Batches are marked when a reader has finished, and a batch can be closed for everyone.
- **Copy link** gives an address that opens the same sample, without the sender's reader ID.

### Changed

- Capture dates for upcoming samples are looked up in the background.
- The batch list shows readers' names instead of their IDs.
- The legend for a map layer has its own box.
- Only one of the image archive, a chosen basemap and an Earth Engine layer is shown at a time.

### Fixed

- A failed capture-date lookup now says so and can be retried. It was reported as missing data.
- Esri's global base map is no longer reported as having a capture date.

## 2026-12-28

**Before you upgrade:** campaign settings are now in `app/plotcall.yaml`. Values in `app/config.js` still work and take priority. To collect map labels in a Google Sheet, redeploy the current `Code.gs`.

### Added

- **One settings file.** Classes, one or two dates, evidence, map layers and readers are set in `app/plotcall.yaml`, by hand or on the new Setup page.
- **Local server.** `uv run plotcall.py` runs the app on your computer and saves labels as CSV.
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
