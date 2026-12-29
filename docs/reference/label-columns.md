# Label columns

One row is one reader's answer for one sample. Four columns together identify it: `campaign`, `batch_id`, `point_id` and `expert_id`. If a reader changes an answer, the new row replaces the old one.

Read every column as text. Otherwise an ID such as `0012` becomes `12`.

## Every campaign

| Column | Meaning |
| --- | --- |
| `campaign` | Campaign name, from `plotcall.yaml` |
| `batch_id` | The batch the sample was in |
| `point_id` | Your ID for the point. Unique only within its batch |
| `lon`, `lat` | The point, in WGS84 degrees. The label refers to the 10 m cell that contains it |
| `class_<date>` | The class ID chosen for that date, for example `class_2024`. Empty for "cannot interpret" |
| `flags` | Flags the reader set, separated by `|` |
| `confidence` | `1` low, `2` medium, `3` high. Empty for "cannot interpret" |
| `notes` | The reader's own words |
| `channel` | How the point was chosen: `coverage`, `uncertainty`, `retrieval` or `random` |
| `rank`, `score` | Your ordering and score, if the points had them |
| `expert_id` | The reader's permanent ID |
| `labeller` | The reader's name when they saved |
| `labelled_at` | When the answer was saved, in UTC |
| `seconds_on_point` | Time spent on the sample, not counting time with the tab hidden |
| `uninterpretable_reason` | For "cannot interpret": `cloud`, `no_imagery`, `resolution`, `date_gap`, `artefact`, or `other: ` and the reader's words |
| `imagery_a`, `imagery_b` | The archive imagery on screen when the answer was saved |
| `app_version` | The app version |
| `received_at` | When the Sheet or local server stored the row. Not in a browser export |

## Two dates

| Column | Meaning |
| --- | --- |
| `transition` | Both classes, as `Nature -> Cropland`. Empty for "cannot interpret" |
| `is_change` | `1` if the classes differ, `0` if they are the same |
| `change_year` | When it changed, if the campaign asks: a year, `<2018` for before the first date, or `unclear` |

## Calibration

| Column | Meaning |
| --- | --- |
| `calibration` | `1` for a calibration sample. Leave these out of your analysis |
| `reference` | The agreed answer |
| `stage` | `teach` or `qualify` |

## Label audits

| Column | Meaning |
| --- | --- |
| `assigned` | The label already on file |
| `blind_transition` | The reader's first answer, given before seeing it. Never changed |
| `mismatch_reason` | `assigned_wrong`, `ambiguous`, `revised`, or empty if they matched |

## Before you analyse

- **Keep "cannot interpret" rows** when you count samples. Dropping them hides that those samples gave no answer.
- **Samples with two readers have two rows.** Decide beforehand how to combine them. See [Method and limits](../method.md).
