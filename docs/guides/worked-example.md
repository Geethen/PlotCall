# Worked example: from points to a report

Twelve points, two readers and a report whose numbers you can work out by hand. It needs no account and takes a few minutes. Use it to learn the steps, or to check that an installation works.

**The labels are simulated.** They were written to show agreement, disagreement and a "cannot interpret". Nobody looked at these places, so the results say nothing about them.

The files are in [`examples/worked-example/`](../../examples/worked-example). Run the commands from the repository folder.

## 1. Prepare the points

`candidates.csv` has six points drawn at `random`, and six chosen because a model was unsure of them (`uncertainty`). `model_class` is the model's answer.

```bash
uv run plotcall batches --candidates examples/worked-example/candidates.csv \
  --campaign worked-example --prefix w --experts ann,ben --double-frac 1 \
  --outdir outputs/worked-example
```

This writes one batch, `w001.json`. `--double-frac 1` gives every point to both readers. The batch keeps `model_class` under `meta_after`, so a reader sees it only after saving an answer.

## 2. Label

In a real campaign, Ann and Ben would now label the batch in the app, each without seeing the other's answers. Here, `labels_ann.csv` and `labels_ben.csv` stand in for their exports, with the main columns only.

## 3. Report

```bash
uv run plotcall rounds --csv examples/worked-example/labels_ann.csv \
  examples/worked-example/labels_ben.csv --campaign worked-example \
  --binding "Nature -> Built-up" --out outputs/worked-example/labels.csv
```

After the line naming the file it wrote, the report should match [`expected_report.txt`](../../examples/worked-example/expected_report.txt).

## Where the numbers come from

**Agreement is 75%.** Both readers gave the same answer for 9 of the 12 points. They differ on three:

| Point | Ann | Ben |
| --- | --- | --- |
| `w04` | Cropland → Cropland | Nature → Nature |
| `w08` | Cropland → Built-up | Nature → Built-up |
| `w09` | Nature → Built-up | cannot interpret |

"Cannot interpret" counts as an answer, so `w09` is a disagreement.

**The yield of Nature → Built-up** is the share of points in each group with that change. When readers disagree, each answer counts for half a point.

| Group | Counted | Yield |
| --- | --- | --- |
| `random` | `w05` | 1 of 6 = 0.1667 |
| `uncertainty` | `w07`, `w11`, half of `w08`, half of `w09` | 3 of 6 = 0.5 |

The model's uncertain points found this change **3 times** as often as random ones (0.5 ÷ 0.1667). That describes how well the points were chosen. It is not an estimate of how much land changed.

## The same in Python

```python
import plotcall

labels = plotcall.read_labels(["examples/worked-example/labels_ann.csv",
                               "examples/worked-example/labels_ben.csv"])
labels = plotcall.fill_calls(plotcall.dedupe(labels))

points, rate, disagreements = plotcall.agreement(labels)
print(points, rate)                       # 12 0.75
print(plotcall.yield_by_channel(labels))
```

Next: [prepare your own points](prepare-points.md).
