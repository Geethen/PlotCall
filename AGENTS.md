# Instructions for coding agents

PlotCall collects reference labels for scientific maps. A mistake here can change what a label means, or show a reader an answer too early, without any error appearing. Labels already collected cannot be collected again.

[CONTRIBUTING.md](CONTRIBUTING.md) holds the rules for everyone. Read its section **Rules that protect the labels** before changing code. This file adds what an agent needs.

## Before you finish

```bash
uv run python tools/check.py          # about 3 minutes
uv run python tools/check.py --all    # after any change in app/; includes the browser tests
```

Report what the command printed, including skipped tests. A skipped test has checked nothing.

## Where things are

| Part | Files | Tests |
| --- | --- | --- |
| Label cell: what a label refers to | `src/plotcall/label_cell.py`, `app/js/cell.js`, `mapper/src/label/cell.ts` | `test_label_cell.py` |
| Points to batches, and what stays hidden | `src/plotcall/build_label_batches.py` | `test_label_batches.py` |
| Labelling app | `app/js/`, `app/label_app.html` | `test_label_app.py` |
| What a reader sees before saving | `app/js/blinding.js`, `app/js/calibration.js` | `test_label_app.py` |
| Settings | `app/js/settings.js` | `test_settings.py`, `test_configured_app.py` |
| Storage | `src/plotcall/server.py`, `app/apps_script/Code.gs` | `test_local_server.py`, `test_apps_script.py` |
| Reports | `src/plotcall/label_rounds.py` | `test_label_rounds.py`, `test_worked_example.py` |
| Evidence | `src/plotcall/build_batch_*.py`, `app/js/chips.js`, `app/js/filmstrip.js`, `app/js/wayback.js` | `test_chip_ramp.py`, `test_wayback_*.py` |
| Documentation | `docs/`, `mkdocs.yml`, `tools/docs_hooks.py` | `test_docs.py`; `uv run --group docs mkdocs build --site-dir /tmp/site` |
| Map mode | `mapper/` (source), `app/map/` (built, never edited by hand) | `test_map_mode.py` |

The files in `app/js/` are classic scripts that share one global scope. The first lines of each say what it is for, and `app/label_app.html` sets the order.

- A function may use one from a later file, but nothing may call it while the page loads.
- A new file needs a `<script>` line in `app/label_app.html`.
- A test fails when a file passes 1,400 lines. Split it by subject; do not raise the limit.
- After moving or renaming a function, run `node tools/check_names.mjs` (it needs `npm ci` in `mapper/`). It finds names that no file defines.

## Rules

1. **A bug fix starts with a test that fails.** Say in the pull request that you saw it fail on the old code.
2. **Never weaken a test to make it pass.** If the behaviour changed on purpose, say so in the pull request and the changelog.
3. **A new label column goes in four places:** the app's export, `Code.gs`, `server.py` and `label_rounds.py`. A store that does not know a column drops it without a message.
4. **Do not touch real data.** `data/`, `app/batches/`, `app/config.js` and `app/plotcall.yaml` may belong to a running campaign. Use a temporary folder.
5. **This repository is public.** Do not commit names of projects or people, coordinates of real samples, Sheet addresses, server paths or keys.
6. **Do not invent evidence.** Mark simulated labels as simulated. Do not write numbers, uses or citations in the paper or the guides that you have not checked.
7. **One task, one branch, one working tree.** Another agent may be using this folder: use `git worktree add`, and stage only your own files.

## Leave these to the maintainer

- Merging to `main`. It redeploys the live app that readers may be using.
- Tags, releases and packages.
- Changing the record key, the label cell, the meaning of a column, or what readers can see. Open an issue with the reasons first.
- Deploying `Code.gs`, and anything with a live Sheet or an Earth Engine key.
- Correspondence with journal editors and reviewers. JOSS does not allow AI to do this.
