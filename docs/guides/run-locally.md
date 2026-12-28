# Run PlotCall on your own computer

You need this if you want to try PlotCall, build batches or bake evidence. Labellers do not need it: they only open the published site.

**What you will end up with**

- the repository on your computer, with Python 3.11 or newer;
- the app running at <http://localhost:8000>, saving labels to a CSV file.

## 1. Get Python, the easy way

[`uv`](https://docs.astral.sh/uv/) is a single program that installs the right Python for you. You do not need an existing Python installation.

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

macOS or Linux:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

Close and reopen the terminal afterwards. If you already have Python 3.11+ and `pip`, you can skip `uv`.

## 2. Get the code and install

```bash
git clone https://github.com/Geethen/PlotCall.git
cd PlotCall
uv sync
```

Without `git`, use **Code → Download ZIP** on GitHub and unzip it. With plain `pip`, run `python -m pip install -e .` instead of `uv sync`.

With `uv`, put `uv run` in front of every `python` command below (`uv run python src/…`). It runs inside the project's own environment.

## 3. Start it

```bash
uv run plotcall.py
```

Your browser opens the Setup page at <http://localhost:8000/setup.html>. There you:

1. choose the campaign name, one or two dates, classes and evidence, or start from an example;
2. press **Try it** to label a few example points with those settings. Nothing is saved;
3. add a CSV of points (see [Prepare your points](prepare-points.md)). This also saves the settings;
4. follow **Label them**.

Stop it with **Ctrl+C**. Labels are in `data/labels/<campaign>.csv`, one row per point and person. In R, `colClasses` keeps ids such as `0012` as they are:

```r
labels <- read.csv("data/labels/my-study.csv", colClasses = c(point_id = "character"))
```

## 4. Add Earth Engine (optional)

Sentinel-2 evidence and Earth Engine layers use your own login:

```bash
uv run --extra bake earthengine authenticate
uv run --extra bake earthengine set_project YOUR-PROJECT
uv run --extra bake plotcall.py
```

The page receives a token that lasts about an hour and works only for Earth Engine. The login itself stays in your home folder.

## 5. Check it worked

The map shows imagery with a yellow square, and the call panel lists your classes. Save one label, then look for it in `data/labels/`.

## What to avoid

- **Double-clicking `label_app.html`.** A `file://` page cannot fetch the batch files, and nothing loads. Always go through the local server.
- **Sending labellers to `localhost`.** That address is your own computer. Other people need the published site: see [Publish the app](publish-github-pages.md).
- **Trusting browser storage with real work.** This applies to a published site without a Sheet, or to any server other than `plotcall.py`: labels then live only in that browser profile, and clearing site data loses them. Press **Export** at the end of every session, or set up [the Sheet backend](google-sheet-backend.md).
- **Running commands outside the repository folder.** The paths (`src/…`, `app`) are relative. `cd PlotCall` first.

## Something went wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Address already in use` | Port 8000 is taken | `uv run plotcall.py --port 8010` |
| `python: command not found` / wrong version | No Python 3.11+ on the PATH | Use `uv run python …` |
| Earth Engine login is missing or has expired | The stored login ran out | `uv run --extra bake earthengine authenticate` |
| `failed to symlink … Operation not supported` | The folder is on a network drive that `uv` cannot build its environment on | Set `UV_PROJECT_ENVIRONMENT` to a folder on your own disk, or run `python plotcall.py` in an environment that has `pandas`, `pyproj` and `pyyaml` |
| Blank page, nothing loads | Opened as `file://` | Use the `http://localhost…` address |
| Old version still showing | Browser cache | Hard-refresh: **Ctrl+Shift+R** (macOS **Cmd+Shift+R**) |

Back to the [README](../../README.md) · [All guides](README.md)
