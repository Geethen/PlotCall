# Run a campaign

For the person who prepares points, looks after readers and collects the labels. First [install PlotCall](run-locally.md) and [prepare a table of points](prepare-points.md).

If you change classes or dates, rebuild calibration batches and evidence to match. Give each reader a permanent ID, and never give an old ID to somebody else.

## Build and assign batches

Create batches from a CSV, Parquet or GeoJSON candidate table:

```bash
uv run plotcall batches \
  --candidates candidates.csv \
  --campaign example \
  --channel coverage \
  --batch-size 100 \
  --experts e1,e2 \
  --double-frac 0.05
```

Required coordinate columns are longitude and latitude. The reader accepts common names such as `lon`/`lat`. Optional provenance and ordering fields include `id`, `channel`, `rank`, `score` and `cell_km`.

`--experts` assigns primary readers round-robin. `--double-frac` selects a reproducible shared subset. Agreement is estimable only from independently read overlap; it should not be created after inspecting outcomes.

The builder appends or replaces entries in `batches/index.json`. Use a new campaign or batch prefix when identifier reuse would be ambiguous, and archive the exact batch files used in a session.

To omit previously returned points:

```bash
uv run plotcall batches \
  --candidates next_candidates.csv \
  --exclude-labelled pooled_labels.csv
```

## Calibrate readers

Calibration points carry an agreed transition in a reference column:

```bash
uv run plotcall batches \
  --candidates calibration.csv \
  --calibration \
  --reference-col transition \
  --stage teach \
  --feedback immediate
```

Use a teaching stage for immediate explanations and a separate qualification stage for measurement:

```bash
uv run plotcall batches \
  --candidates qualification.csv \
  --calibration \
  --reference-col transition \
  --stage qualify \
  --feedback end
```

Reference labels should be produced by a documented process. They are not made correct merely by being placed in a calibration file.

## Label audit

A label audit has points that already carry a label read again, without showing it:

```bash
uv run plotcall batches \
  --candidates earlier_labels.csv \
  --campaign example \
  --audit \
  --assigned-col transition \
  --prefix aud
```

Write the label on file as the app writes it: `Nature -> Cropland` for two dates, the class id for one. Where earlier readers disagreed, separate their labels with `|`; matching either counts as a match. An optional `assigned_note` column is shown with the label. All other descriptive columns are left out of the batch, because an earlier class or note would give the answer away.

The label on file appears only after the reader saves a call of their own. If the two differ, the reader says why (*the label on file is wrong* or *genuinely ambiguous*) or revises. Three columns are saved: `assigned` (the label on file), `blind_transition` (the first call, never changed) and `mismatch_reason` (`assigned_wrong`, `ambiguous`, `revised`, or empty for a match). `plotcall rounds` reports audit rows apart from the round.

The batch file itself contains the labels on file, so a reader who opens it can see them. A Google Sheet needs the current `Code.gs`: with an older copy, audit rows wait on the reader's computer until the script is redeployed.

## Close a batch

A batch is marked completed for a reader when all their samples are labelled. To close it for everyone, add `"completed": true` to its entry in `batches/index.json`. Nobody is sent back to a closed batch, but it can still be opened.

## Prepare evidence in advance

Sign in to Earth Engine once. [Earth Engine access for baking evidence](earth-engine-for-baking.md) explains the account and project it needs.

```bash
uv run --extra bake earthengine authenticate
```

Available builders are:

```bash
uv run --extra bake plotcall evidence --batch app/batches/b001.json
uv run --extra bake plotcall chips --batch app/batches/b001.json
uv run --extra bake plotcall dense --batch app/batches/b001.json
```

- `plotcall evidence` adds compact summary values and annual context.
- `plotcall chips` creates static Sentinel-2 filmstrips.
- `plotcall dense` creates dense index-series sidecars.

Archive capture dates need no account and none of the above:

```bash
uv run plotcall wayback --batch app/batches/b001.json
```

This stores the Esri Wayback capture dates of each reader's first three samples in the batch, because Esri can take up to a minute to answer for older releases. The app looks up the following samples in the background. The label dates and map zoom are read from `plotcall.yaml`; run it again with `--force` after changing them. `plotcall batches --wayback` does the same while building.

Use `--dry-run` on the chip and dense builders to inspect planned work. Rebuilding may change derived evidence when upstream collections or processing code change. Record the builder version, source assets, dates and parameters with the interpretation round.

When a batch declares a sidecar, deploy its directory with the JSON file. The Pages workflow checks for missing and incompatible sidecars.

## Before the first session

Before a session, test the actual Pages URL in a clean browser profile:

1. the expected campaign title and expert roster appear;
2. the correct batch opens;
3. the yellow cell is positioned correctly;
4. both endpoint calls can be completed;
5. a row reaches the intended Sheet, or manual export works;
6. a failed submission remains in the outbox;
7. an exported file restores progress without replacing unfinished points;
8. required evidence and attribution load.

Keep a record of:

- Git commit or release identifier;
- deployed `plotcall.yaml` and `config.js`, excluding any separately managed credentials;
- class protocol and calibration references;
- batch manifest and batch files;
- evidence schemas and sidecars;
- source dataset versions and processing parameters;
- sampling and overlap rules;
- backend ping result and a successful test submission;
- planned disagreement and exclusion rules.

Without it, nobody can later say what procedure produced the labels.

## Collect labels and report

Read labels from the Sheet, or combine the files readers exported:

```bash
uv run plotcall rounds --url "YOUR_EXEC_URL" --campaign example
uv run plotcall rounds --csv exports/*.csv --campaign example
```

The report describes returned calls, exclusions, disagreement and observed change yield. If a decision threshold is part of the design, supply it explicitly with `--binding`. An observed yield is conditional on the sample and interpretation process; it is not a population prevalence estimate unless the sampling design supports that inference.

- `--binding "Class A -> Class B"` compares one transition with the `random` channel. Choose it before you look at the round.
- `--exclude-out interpreted_ids.csv` lists the labelled points, for `--exclude-labelled` in the next round.

The [worked example](worked-example.md) shows where each number comes from, and [Label columns](../reference/label-columns.md) explains the file.

To restore a reader's progress, drop their export onto the app. Saved answers are merged by point, and unfinished points stay open.

## Something went wrong

- **The app says it is unconfigured:** check that `plotcall.yaml` is in this
  folder and names a campaign. If the file has a mistake, the app says which.

- **Labels do not reach the Sheet:** call `?action=ping`, compare `sheet_url` and
  `submit_token` with the deployed Apps Script copy, inspect the outbox indicator,
  and export before clearing browser data.

- **Live evidence does not draw:** check `earth_engine.auth`, project registration,
  exact OAuth origin or token-broker response. Core labels can still be saved
  without live Earth Engine.

- **A filmstrip or dense series falls back to live processing:** confirm the
  sidecar directory is deployed and that its version matches the constants in
  the app and builder.

- **The wrong reader queue appears:** confirm the URL's `expert` value matches a
  stable ID in `plotcall.yaml` and that the batch's `required_readers` values use
  the same IDs.
