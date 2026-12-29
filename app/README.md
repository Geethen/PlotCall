# The PlotCall website

This folder is the whole website: static files that any web server can serve. The included workflow publishes it to GitHub Pages.

Start it from the repository root with `uv run plotcall`. Do not open `label_app.html` as a `file://` page: it cannot load batches that way.

## Files

```text
label_app.html       application and default interpretation protocol
plotcall.yaml        the campaign: classes, dates, evidence, layers
map_app.html, map/   the map mode, built from ../mapper; do not edit
open.html            where a labeller opens a campaign file
setup.html           form that edits plotcall.yaml
demo/                public demo, never sends labels anywhere; delete it if unwanted
config.js            deployment override, normally empty
batches/index.json   batch manifest
batches/*.json       batch definitions
batches/*_chips/     optional image-filmstrip sidecars
batches/*_dense/     optional dense time-series sidecars
```

Everything in this directory is public when deployed. Do not place private keys, credentials or confidential candidate data here.

The labelling app's code is in `js/`. The first lines of each file say what it is for.

## Guides

- [Run a campaign](../docs/guides/run-a-campaign.md): batches, calibration, label audits, evidence and reports
- [Configuring PlotCall](../docs/configuration.md): every setting in `plotcall.yaml`
- [Set up the Google Sheet backend](../docs/guides/google-sheet-backend.md)
- [Earth Engine without labeller sign-in](../docs/guides/gee-service-account.md)
- [Publish the app for your labellers](../docs/guides/publish-github-pages.md)
- [What is secret and what is not](../docs/guides/secrets-and-public-values.md)
