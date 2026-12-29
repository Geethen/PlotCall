# Configuring PlotCall

One file, `app/plotcall.yaml`, describes a campaign: what is labelled, on which dates, with which evidence, and by whom. Two ways to change it:

- **With forms.** Run `uv run plotcall` and use the Setup page. It writes the file for you.
- **By hand.** Edit the file in any text editor and reload the app.

Start from the file you have, or copy one from [`examples/`](../examples). If something is wrong, the app lists the problems and does not start. A misspelt setting is a problem too, so nothing is ignored silently.

```yaml
project:
  campaign: my-study
labelling:
  dates: [2024]
classes:
  - { id: forest, name: Forest, colour: "#1b7837", hint: "trees over 5 m" }
  - { id: other,  name: Other,  colour: "#868e96", hint: "everything else" }
evidence:
  wayback: true
experts:
  - { id: e1, name: Ann }
```

## Mode

| `labelling.mode` | People | Use it for |
| --- | --- | --- |
| `points`, or left out | label one sampled point at a time | validation, area estimates |
| `map` | draw on a map, next to a model's own map | [improving a model](guides/improve-a-map.md) |

The map mode can also show the model's map from the start:

```yaml
labelling:
  mode: map
  dates: [2024]
model_map:
  url: layers/map_round1.tif     # leave out, and each person opens the file themselves
  values:
    - { value: 1, label: Forest, colour: "#1b7837" }
    - { value: 2, label: Other,  colour: "#868e96" }
```

The file must have 10 m cells in a WGS 84 UTM projection. `values` says what each code means; PlotCall never guesses. In the map mode, Sentinel-2 chips, spectral signature and time series are not shown, and the letters V, B, Y, L and O are taken, so a class cannot use them as its `key`.

## Dates

`labelling.dates` takes **one or two** dates.

| You write | Interpreters are asked | Columns in the results |
| --- | --- | --- |
| `[2024]` | What is here? | `class_2024` |
| `[2018, 2024]` | What was here, and what is here now? | `class_2018`, `class_2024`, `transition`, `is_change`, `change_year` |

A date is `2018`, `2018-07` or `2018-07-01`. To name one yourself:

```yaml
dates:
  - { label: before, date: 2019-06-01, hint: "Use the image before the fire" }
  - { label: after,  date: 2020-06-01 }
```

`ask_change_year: false` drops the question about when the change happened. Three or more dates are not supported.

## Classes

| Setting | Meaning |
| --- | --- |
| `id` | Written in the data. **Do not change it once labelling has started** |
| `name` | Shown on the button. Defaults to the id |
| `colour` | `"#rrggbb"`, **in quotes**: YAML reads an unquoted `#` as a comment |
| `hint` | One line on what belongs in the class |
| `key`, `key2` | Keyboard letter for the first and second date. Chosen for you when left out |

`rules` is a list of sentences shown under the classes. `**bold**`, `*italic*` and `[links](https://…)` work. `flags` lists the tick-boxes to offer: `unsure`, `uninterpretable`, `mixed`, `imagery_gap`, `transient_change`, `interesting`. Leave it out for all of them.

## Evidence

High-resolution imagery and OpenStreetMap are always available. In an `evidence:` block, anything you do not list is off. Without the block, everything is on.

| Setting | What interpreters get | Needs Earth Engine |
| --- | --- | --- |
| `wayback: true` | Esri's dated high-resolution archive | no |
| `sentinel2_chips: true` | One small Sentinel-2 image per year | yes |
| `spectral_signature: true` | Reflectance by band, per year | yes |
| `time_series: annual` | NDVI, NDMI and NBR, one value a year | yes |
| `time_series: dense` | The same, plus every clear image | yes |
| `reference_maps: true`, or a list | Land-cover maps to switch on | yes |
| `years: 2017-2025` | The years the Sentinel-2 evidence covers, from 2017 | |

The maps are `dynamic_world`, `worldcover`, `esri_landcover`, `forest`, `built` and `terrain_water`.

Evidence is read from Earth Engine as each point opens. For a large campaign, [prepare it beforehand](guides/earth-engine-for-baking.md): points then open at once, and interpreters need no Earth Engine access. The table of reference-map values at the point only exists when prepared.

## Layers

Add your own maps under `layers`. Every layer needs a `name` and a `type`.

| `type` | Also needs | Earth Engine |
| --- | --- | --- |
| `gee_image` | `asset` | yes |
| `gee_collection` | `asset`; optional `start`, `end`, `reducer` | yes |
| `xyz` | `url` with `{z}`, `{x}`, `{y}` | no |
| `wms` | `url`, `wms_layers` | no |
| `cog` | `url` of a cloud-optimised GeoTIFF | no |

```yaml
layers:
  # As in Map.addLayer(image, {bands, min, max, palette})
  - name: Canopy height
    type: gee_image
    asset: users/nlang/ETH_GlobalCanopyHeight_2020_10m_v1
    min: 0
    max: 40
    palette: ["#ffffe5", "#004529"]

  # A class map: say what each value means. One layer per label date.
  - name: National land cover
    type: gee_collection
    asset: projects/my-project/assets/landcover
    per_date: true
    values:
      - { value: 1, label: forest, colour: "#1b7837" }
      - { value: 2, label: water,  colour: "#1c7ed6" }

  # `basemap: true` puts tiles or WMS in the basemap list.
  - { name: Orthophoto, type: xyz, url: "https://…/{z}/{x}/{y}.png", basemap: true }
```

Other settings: `bands` (one, or three for a colour image), `reducer` (`mosaic`, `median`, `mean`, `mode`, `min`, `max`, `first`), `attribution`, `note`, `max_zoom`. An `xyz` address may contain `{year}` together with `per_date: true`.

**Assets.** The account behind the page must be able to read the asset: your own login locally, the service account or each interpreter on a published site.

**GeoTIFFs** must be cloud-optimised and in Web Mercator:

```bash
gdalwarp -t_srs EPSG:3857 -r near -of COG map.tif map_web.tif
```

To use one locally, put it in `app/layers/` and write `url: layers/map_web.tif`. On another server, that server must allow requests from other sites (CORS).

## The rest

| Setting | Meaning |
| --- | --- |
| `project.campaign` | Required. Stored on every label |
| `project.title`, `heading`, `cribsheet_url` | Page title, header, link to your full guidelines |
| `experts` | `{id, name}` for each person. Ids are permanent |
| `backend.sheet_url`, `submit_token` | [Google Sheet](guides/google-sheet-backend.md) that collects labels. Empty: labels stay on this computer |
| `earth_engine.auth` | `auto`, `service`, `oauth` (each interpreter signs in) or `off` |
| `earth_engine.project`, `client_id`, `token_url` | See [the service-account guide](guides/gee-service-account.md) |
| `map.point_zoom` | Zoom at each point, 1 to 22 |

With `auth: oauth`, each reader signs in with a Google account that has Earth Engine access. Set `project`, and put an OAuth **Web application** client ID in `client_id`. In the Google Cloud Console, list the exact address of your site as an authorised origin.

With `auth: off`, evidence prepared in advance is still shown. Labelling and export never need Earth Engine.

`app/config.js` still works, and a value set there wins over `plotcall.yaml`. It is meant for the `LABEL_APP_CONFIG_JS` secret. Otherwise leave it empty.

## Changing a campaign that already has labels

Safe at any time: names, hints, colours, rules, evidence, layers, new people, new classes at the end of the list.

Start a new campaign name instead if you change the dates, or remove or rename a class `id`. Old labels would no longer match the questions.

A Google Sheet made before configurable dates needs the current `Code.gs`, deployed as a new version. The app checks this and holds the labels back until it is done.

## Sending a campaign to labellers

**Share with labellers** on the Setup page makes one file, `<campaign>.plotcall.json`, with the settings, the points and who labels which. A labeller opens it on [open.html](https://geethen.github.io/PlotCall/open.html), picks their name and starts. There is nothing for them to install or set up.

- With `backend.sheet_url` set, their labels go to your Sheet. Without it, they press **Export** and send you the CSV; add it with **Add the labels they send back**.
- After changing something, make the file again and send it. Labels already made stay.
- Anyone who has the file can open the campaign, coordinates included.
- Maps in `app/layers/` stay on your computer. Use a web address for maps that labellers should see.

## For developers

`app/js/settings.js` is the only definition of the file. To add a setting: add it there, use it in the app, add a control in `app/js/setup.js`, a line here, and a case in `tests/test_settings.py`. Check files with:

```bash
node tools/check_config.js app/plotcall.yaml examples/*.yaml
```

