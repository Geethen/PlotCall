# Earth Engine access for baking evidence

You need this if you want to bake the filmstrip, spectral and time-series evidence into your batches, so labellers can see it without any Earth Engine access.

Baking is **optional**. Without it, the app can still fetch the same evidence live, as long as Earth Engine is reachable in the browser (see [the service-account guide](gee-service-account.md)).

**What you will end up with**

- your own Earth Engine login on the computer that runs the bakers;
- batch files with baked sidecar folders next to them, ready to publish.

This guide uses **your personal login**. The service account in the other guide is for the browser, not for baking.

## 1. A Cloud project registered for Earth Engine

Earth Engine requests are billed to, and counted against, a Google Cloud project. If you already use the Code Editor with a project selected, you have one. Otherwise:

1. Go to <https://code.earthengine.google.com/register>.
2. Choose noncommercial or research use (free) and create or pick a project.
3. Note the **project id** (lowercase, with dashes, e.g. `my-lab-ee`). It is not the display name.

## 2. Install the baking extras and sign in

From the repository folder:

```bash
python -m pip install -e ".[bake]"     # or: uv sync --extra bake
earthengine authenticate
earthengine set_project my-lab-ee
```

`earthengine authenticate` opens a browser to sign in with your Google account. `set_project` stores the default project. The bakers call `ee.Initialize()` with no project of their own and do not take a `--project` option, so they rely on this default.

## 3. Bake

```bash
uv run --extra bake plotcall evidence --batch app/batches/b001.json
uv run --extra bake plotcall chips    --batch app/batches/b001.json
uv run --extra bake plotcall dense    --batch app/batches/b001.json
```

The first builder reads the label dates from `app/plotcall.yaml` when the batch belongs to that campaign, and prints them. Otherwise add them, e.g. `--label-years 2019,2023`.

Budget about **35 minutes per 100 points** for the full set. That figure comes from a measured batch, and the builder prints the same estimate. Each builder updates the batch file and writes a sidecar folder (e.g. `b001_chips/`). Commit or upload **both** together.

## 4. Check it worked

Serve the app (see [Run PlotCall on your own computer](run-locally.md)) in a private browser window where you are not signed in to Earth Engine. The filmstrip and charts should still appear.

## What to avoid

- **Copying your credentials file.** `earthengine authenticate` writes a file under `~/.config/earthengine/` (Windows: `%USERPROFILE%\.config\earthengine\`). It acts as your Google login for Earth Engine. Never copy it into the repository, a shared drive or an email.
- **Using a service-account key on your laptop.** Your own login works for baking. A JSON key on a laptop is one more copy of a secret to lose.
- **Baking against one batch file and publishing another.** The sidecar folder belongs to its batch. A batch published without its sidecar falls back to live Earth Engine. The Pages workflow checks for this and fails the deploy.
- **Forgetting provenance.** Dataset ids, date ranges and recipes in the builders are part of your method. Record the repository commit you baked with.

## Something went wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| `ee.Initialize` error mentioning a project | No default project | `earthengine set_project <project-id>` |
| `Permission denied` / project not registered | Project not registered for Earth Engine | Register it at the link in step 1 |
| `No module named 'ee'` | Baking extras not installed | `pip install -e ".[bake]"` |
| Baking is very slow or hits quota errors | Large batch, shared quota | Bake one batch at a time; run overnight |

Back to the [README](../../README.md) · [All guides](README.md)
