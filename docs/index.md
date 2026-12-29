---
hide: [navigation]
---

# PlotCall

**One point. One pixel. One call.** PlotCall is a browser app for labelling land cover from imagery. It outlines the exact 10 m Sentinel-2 cell to judge, shows the evidence for it, and hides the model's answer and other readers' answers until the reader has saved their own.

[Try the demo](https://geethen.github.io/PlotCall/demo/){ .md-button .md-button--primary }
[Install it](guides/run-locally.md){ .md-button }

The demo needs no account or installation, and nothing you label in it is sent anywhere.

![The labelling view: imagery with a yellow 10 m square at the centre, the answer panel on the right and one Sentinel-2 image per year along the bottom](screenshots/interpretation-view.jpg)

## Two ways to use it

| | **Label points** | **Improve a map** |
| --- | --- | --- |
| People | judge sampled points, one 10 m cell at a time | draw on a map where a model is wrong |
| Use it for | map validation and area estimates from a sample | training data, round after round |
| Start with | [the worked example](guides/worked-example.md) | [Improve a map](guides/improve-a-map.md) |

## Where to start

| You want to | Read |
| --- | --- |
| label points in somebody's campaign | [Label points](guides/label-points.md) |
| see every step, from points to a report | [Worked example](guides/worked-example.md) |
| run your own campaign | [Run PlotCall on your own computer](guides/run-locally.md), then [Run a campaign](guides/run-a-campaign.md) |
| decide whether the results can answer your question | [Method and limits](method.md) |
| read an exported file | [Label columns](reference/label-columns.md) |
| cite PlotCall | [`CITATION.cff`](../CITATION.cff) |

## Quick start

With [`uv`](https://docs.astral.sh/uv/) installed:

```bash
git clone https://github.com/Geethen/PlotCall.git
cd PlotCall
uv run plotcall
```

Your browser opens the Setup page. Choose classes, dates and evidence, press **Try it**, then add a CSV of your own points. Labels are saved on your computer, in `data/labels/`.

## Questions and problems

[Open an issue](https://github.com/Geethen/PlotCall/issues). It is public, so leave out sample coordinates you cannot share.
