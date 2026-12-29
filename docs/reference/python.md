# Python functions

The parts of the workflow that do not need a browser. Install PlotCall as in [Run PlotCall on your own computer](../guides/run-locally.md), then `import plotcall`.

```python
import plotcall

labels = plotcall.read_labels(["exports/ann.csv", "exports/ben.csv"])
labels = plotcall.fill_calls(plotcall.dedupe(labels))
labels, calibration = plotcall.split_calibration(labels)
labels, audit = plotcall.split_audit(labels)

points, rate, disagreements = plotcall.agreement(labels)
```

The [worked example](../guides/worked-example.md#the-same-in-python) has files to try this on.

## The label cell

::: plotcall.cell
::: plotcall.utm_epsg

## Preparing points

::: plotcall.load_candidates
::: plotcall.to_points
::: plotcall.assign

## Reading labels

::: plotcall.read_labels
::: plotcall.dedupe
::: plotcall.fill_calls
::: plotcall.split_calibration
::: plotcall.split_audit
::: plotcall.usable

## Reporting

::: plotcall.agreement
::: plotcall.yield_by_channel
