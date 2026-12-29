# Prepare your points (R or Earth Engine)

You need this if you have sample locations in R or Earth Engine and want PlotCall batches cut from them.

**What you will end up with**

- a `candidates.csv` with one row per point, in WGS84 longitude and latitude;
- batch files in `app/batches/`, made by `build_label_batches.py`.

## 1. The columns

Columns are matched **by name**, so their order does not matter.

| Column | Required | Meaning |
| --- | --- | --- |
| `lon` | yes | Longitude in decimal degrees, WGS84 (EPSG:4326). `longitude` and `x` are also accepted. |
| `lat` | yes | Latitude in decimal degrees, WGS84. `latitude` and `y` are also accepted. |
| `id` | recommended | Your point identifier. `point_id`, `plot_id`, `cell_id`, `patch_id` and `PLOTID` are also accepted. Without it the builder numbers the rows itself, and you lose the link back to your own data. |
| `channel` | no | How the point was selected: `coverage`, `uncertainty`, `retrieval` or `random`. A label only; the builder does not run those sampling designs. |
| `rank`, `score` | no | Your own ordering or model score. |
| `cell_km` | no | Width of the dashed context square, in km. Default 5. |
| `reference` | calibration only | The agreed answer for a calibration point. |
| `assigned` | label audit only | The label the point already has. See [Label audit](../../app/README.md#label-audit). |
| `primary_expert` | no | The reader id assigned to the point, e.g. `e1`. |
| `required_readers` | no | Reader ids separated by `\|`, e.g. `e1\|e2`. |

**Every other column is copied into the batch, and shown only after the reader has saved an answer.** The app cannot tell a helpful column from one that gives a model's answer away. To show a column from the start, begin its name with `show_`: `show_slope` appears as "slope". Only do this for context that does not hint at the class.

`prior` (`{"forest": 0.8, "built": 0.2}`) and `conformal_set` (`["forest", "built"]`) are a model's output. They also appear only after the save.

Hidden is not secret: every column is in the batch file. See [What to avoid](#what-to-avoid).

## 2a. From R (`sf`)

```r
library(sf)

pts <- st_read("my_points.gpkg")          # any CRS
pts <- st_transform(pts, 4326)            # to WGS84 longitude/latitude
xy  <- st_coordinates(pts)

out <- data.frame(
  id  = pts$plot_code,                    # YOUR identifier, not 1:n
  lon = xy[, "X"],
  lat = xy[, "Y"]
)

# Sanity checks before writing
stopifnot(all(abs(out$lat) <= 90), all(abs(out$lon) <= 180))
stopifnot(!anyDuplicated(out$id))

write.csv(out, "candidates.csv", row.names = FALSE)
```

Polygons: `st_coordinates()` on polygons returns every vertex. Take `st_point_on_surface()` or `st_centroid()` first, deliberately.

## 2b. From the Earth Engine Code Editor

```javascript
var points = ee.FeatureCollection('projects/my-project/assets/my_points');

var withXY = points.map(function (f) {
  var xy = f.geometry().transform('EPSG:4326', 1).coordinates();
  return f.set({lon: xy.get(0), lat: xy.get(1)});
});

Export.table.toDrive({
  collection: withXY,
  description: 'candidates',
  fileFormat: 'CSV',
  selectors: ['plot_code', 'lon', 'lat']   // name YOUR id column here
});
```

Run the task from the **Tasks** tab, then download the CSV from Drive. If your id property is not called `id`, rename the header to `id` (or one of the accepted aliases) in the CSV.

## 3. Build the batches

The easy way: run `uv run plotcall.py` and add the file on the Setup page.

For control over channels, assignment and double reading, use the command line from the repository folder (see [Run PlotCall on your own computer](run-locally.md)):

```bash
python src/build_label_batches.py \
  --candidates candidates.csv \
  --channel coverage \
  --batch-size 100 \
  --experts e1,e2 \
  --double-frac 0.05 \
  --campaign my-study
```

`--campaign` must match `campaign` in the app's configuration. If it does not, the labels are filed under a different campaign.

## 4. Check it worked

Serve the app, open the first batch and step through five points. The yellow square should sit on the feature you expected. If the map opens in the ocean, see the first row of the table below.

## What to avoid

- **Latitude and longitude swapped.** The builder only notices when a latitude goes beyond 90. Other swapped points land in the wrong hemisphere, often in the sea. Run the `stopifnot` lines above.
- **Projected coordinates (metres) written as degrees.** UTM or national-grid values like `512345, 6623456` are not degrees. The builder refuses them. Always `st_transform(…, 4326)` first.
- **Sensitive columns or sensitive locations.** Extra columns are copied into the batch JSON, and a published site serves those files to anyone with the URL. Drop landowner names, species of conservation concern, nest or roost ids and anything else private *before* writing the CSV. If the coordinates themselves are sensitive (rare species, nests), do not publish the batches on a public site at all. See [What is secret and what is not](secrets-and-public-values.md).
- **Duplicate ids.** The builder refuses them, because labels are stored by id.
- **The row-names column.** `write.csv` without `row.names = FALSE` adds an unnamed first column of row numbers.
- **Saving the CSV from Excel.** In many European locales Excel writes `59,91` for `59.91` and `;` as the separator. The builder reads that form too, but Excel can also change ids and dates, so it is safer to write the CSV from R or Earth Engine.
- **Two points in one 10 m cell.** The labelled unit is the Sentinel-2 pixel, not your coordinate. Points closer than about 10 m may be the same cell, and so the same label.

## Something went wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| Points in the sea or the wrong continent | lat/lon swapped, or projected coordinates | Check with `range(out$lat)`, then transform to 4326 |
| `candidates need lon/lat; missing [...]` | The columns have other names | Rename them to `lon`/`lat` |
| Fewer points in the batches than rows in the CSV | Rows with an empty `lon` or `lat` are dropped | Fill or remove them deliberately |
| Ids look like `p000123` | No `id` column was found | Add or rename your id column |

Back to the [README](../../README.md) · [All guides](README.md)
