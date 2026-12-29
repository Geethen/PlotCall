# Method and limits

What PlotCall measures, how it protects that measurement, and what the results cannot tell you.

## What it makes explicit

PlotCall makes several parts of a visual-interpretation protocol explicit:

- **Spatial support:** the yellow polygon is the exact Sentinel-2 grid cell being classified. Wider map guides provide context but are not the labelled unit.
- **Independent interpretation:** the model value under assessment is hidden until the sample has been saved. This reduces anchoring. A call changed afterwards replaces the first one.
- **Consistent evidence:** both endpoint years use the same display controls, and optional time-series and auxiliary products are presented as supporting evidence rather than ground truth.
- **Traceable decisions:** exports include the two class calls, transition, confidence, flags, notes, reader, batch and timestamp.
- **Agreement sampling:** batches can assign some points to more than one reader, allowing inter-reader agreement to be estimated.
- **Recoverable work:** labels are saved locally, queued when submission fails, and can be exported and restored.

These features improve consistency and auditability. They do not make visual labels error-free or turn agreement into accuracy.

## Workflow

1. Define the target population, sampling design, class legend and interpretation protocol.
2. Prepare a candidate table and create finite batches.
3. Assign readers and a deliberate overlap fraction.
4. Add optional evidence using documented dataset versions and processing parameters.
5. Run calibration batches with agreed reference interpretations.
6. Collect labels, and export them before any review that may change them: a changed call replaces the first.
7. Estimate completion, disagreement and yield by acquisition channel.
8. Resolve or model disagreement according to a protocol specified before analysis.

PlotCall supports this workflow; it does not choose the sampling design or adjudication rule.

## How it fits together

![Batches and their evidence are built once with Python, the app folder is served as static files, and labelling happens in the browser](architecture.svg)

Only the first stage needs Python, and Earth Engine is optional. Batches and evidence are built once per round. `app/` is then a folder of static files that any web server can serve. The browser keeps drafts and unsent labels, so a dropped connection loses nothing.

## The protocol that comes with it

The included example uses three broad classes:

- **Nature:** cover that is neither cultivated nor built, including forest, shrub, permanent grassland, wetland, water and bare ground.
- **Cropland:** planted or cultivated cover, including arable land, orchards and crop plantations.
- **Artificial:** built or engineered cover, including buildings, transport surfaces, quarries and mines.

The reader assigns the majority class within the yellow 10 m cell for both endpoint years. The app derives the transition from those two calls.

This legend is what the shipped `app/plotcall.yaml` contains, and you can replace it. If you do, rebuild calibration batches with your own class ids, and re-bake any evidence.

## Limits

- A visual interpretation is an observation with uncertainty, not ground truth.
- Low confidence and “cannot interpret” have different meanings and should remain distinct.
- Agreement measures consistency between readers, not correctness.
- Auxiliary maps may share training data or correlated errors with the model being assessed.
- Archive imagery may not match the nominal endpoint date; record substantial date gaps.
- A 10 m cell can contain mixed cover, registration error or a boundary.
- Yield from uncertainty or retrieval samples cannot be read as area prevalence without appropriate inclusion probabilities or weighting.
- Changes to imagery sources, compositing, stretch, legend or evidence order can change the measurement process.

Preserve the deployed app version, batch files, evidence metadata and written protocol with the resulting labels.
