# Improve a map with your corrections

You need this if you have a classified map and want to make it better: look at it over imagery, draw where it is wrong, retrain, and look again. PlotCall calls this the **map mode**. The other mode, labelling sampled points, is for validation and area estimates.

> **Do not measure accuracy or area with these labels.** You drew them where the map looked wrong, so they are not a random sample. When the map is finished, draw a new probability sample and label it in the point mode, without showing the map.

**What you will end up with**

- `my-map.csv`, one row per point, polygon or painted area;
- a table with one row per labelled 10 m cell, ready to train on.

## 1. Export the model's map

The map needs one class code per pixel, 10 m cells, and a WGS 84 UTM projection. In the code below, `classified` is your map.

From R:

```r
library(terra)
writeRaster(classified, "map_round1.tif", filetype = "COG", datatype = "INT1U", NAflag = 255,
            gdal = "OVERVIEW_RESAMPLING=NEAREST")
```

From Python, where `classified` is an array of codes on the grid of `features.tif`, with 255 for no data:

```python
import rasterio

with rasterio.open("features.tif") as f:
    grid = dict(crs=f.crs, transform=f.transform, width=f.width, height=f.height)
with rasterio.open("map_round1.tif", "w", driver="COG", dtype="uint8", count=1, nodata=255,
                   overview_resampling="nearest", **grid) as out:
    out.write(classified.astype("uint8"), 1)
```

From Earth Engine, in the Code Editor:

```js
Export.image.toDrive({
  image: classified.unmask(255, false).toByte(),      // 255 = no data
  description: 'map_round1', region: region,
  scale: 10, crs: 'EPSG:32632',                       // your own UTM zone
  maxPixels: 1e13, formatOptions: {cloudOptimized: true, noData: 255}
});
```

From Earth Engine, in Python:

```python
ee.batch.Export.image.toDrive(
    image=classified.unmask(255, False).toByte(),     # 255 = no data
    description="map_round1", region=region,
    scale=10, crs="EPSG:32632",                       # your own UTM zone
    maxPixels=1e13, formatOptions={"cloudOptimized": True, "noData": 255},
).start()
```

If your raster has another projection, use `project(classified, "EPSG:32632", method = "near", res = 10)` in R first. `near` and `NEAREST` keep the codes intact: any other method averages them into classes that are not there.

## 2. Set up

Start PlotCall ([how](run-locally.md)). On the Setup page:

1. choose **Improve a map**;
2. choose your dates and classes;
3. under **The model's map**, write what each value means, one per line: `1, Forest, #1b7837`. For a map of change, write both classes with an arrow: `3, Forest -> Built-up, #d6336c`;
4. optionally add a CSV of areas to look over (`id, lon, lat`). Each becomes a 5 km square that people step through;
5. press **Save**, then **Start labelling**. You choose the map file itself there, in step 3.

A QGIS style file with the same name (`map_round1.qml`), chosen together with the map, replaces step 3.

## 3. Label

Press **Open a model map…** and choose the file. It is read on your computer and not uploaded.

| To label | Do this |
| --- | --- |
| One 10 m cell | Click it |
| An area | **P** draws a polygon. The toolbar also has a box and a brush |
| Only the cells the map calls "Forest" | Under **Label only these classes**, press Forest, then draw over it all |
| Cells that look like this one | Under **Labelling tools**, press **Similarity** and click an example |
| Cells you can teach it to find | Press **Classifier**, then click examples of what you want (**Positive**) and of what you do not (**Negative**). It learns in the browser |

For a drawn shape, press **Enter** to finish it. Then choose the class and the confidence (**1**, **2**, **3**), and press **Enter** to save. **V** and **B** switch the imagery between the two dates. **Space** hides the layers over the imagery, and **L** hides your labels. **Y** marks an area as looked over, and **←** **→** move between areas. **?** lists all keys.

Label places where the map is right as well. A model trained only on its mistakes forgets the rest.

Similarity, clusters, the classifier and change use [AlphaEarth satellite embeddings](https://source.coop/tge-labs/aef-mosaic) for 2017 to 2025. They need an internet connection but no account.

## 4. Retrain

Open **Export, import and label colours**, and press the button for the **cells** table. Each row is one 10 m cell:

| Column | |
| --- | --- |
| `lon`, `lat` | Centre of the cell. `x`, `y` are the same in the projection `epsg` |
| `class_2024` | Your answer, one column per date |
| `model_class`, `model_agrees` | What the map said there, and whether it matches. Only maps you have shown are asked; `model_map` names the one. Empty where none covered the cell |
| `point_id` | Which shape the cell came from |

Cells from one shape are close together and very alike. Split training and test data by `point_id`, never by row, or the test looks far better than it is.

The code below trains a random forest and makes the new map, `classified`. Three things in it are yours to change:

- `class_2024`: the table's header has your own date. For a map of change, use `transition`, with names such as `"forest -> built"`;
- `codes`: the value each class has in the map, as on the Setup page. The names are the ones in the table. Keep the same values every round;
- `my-map_map_cells.csv` and `features.tif`: your table, and a raster of your predictors.

To keep the data the model was first trained on, add its rows to `train` before fitting.

### In R

Once: `install.packages(c("terra", "ranger"))`.

```r
library(terra); library(ranger)
codes <- c("forest" = 1, "cropland" = 2, "built" = 3)

cells <- read.csv("my-map_map_cells.csv", colClasses = c(point_id = "character"))
cells$class <- cells$class_2024
stopifnot(cells$class %in% names(codes))          # every class in the table needs a code
# at most 50 cells from each shape, so that one large polygon does not outweigh the rest
cells <- do.call(rbind, lapply(split(cells, cells$point_id), \(d) d[sample(nrow(d), min(50, nrow(d))), ]))

x <- rast("features.tif")
names(x) <- make.names(names(x), unique = TRUE)
pts   <- project(vect(cells, geom = c("lon", "lat"), crs = "EPSG:4326"), crs(x))
train <- na.omit(data.frame(class = factor(cells$class), extract(x, pts, ID = FALSE)))
model <- ranger(class ~ ., train)

to_codes   <- \(model, data, ...) unname(codes[as.character(predict(model, data)$predictions)])
classified <- predict(x, model, fun = to_codes, na.rm = TRUE)
```

### In Python

Once: `pip install pandas rasterio scikit-learn`.

```python
import numpy as np, pandas as pd, rasterio
from rasterio.warp import transform
from sklearn.ensemble import RandomForestClassifier

codes = {"forest": 1, "cropland": 2, "built": 3}

cells = pd.read_csv("my-map_map_cells.csv")
cells["code"] = cells["class_2024"].map(codes)
assert cells["code"].notna().all(), "every class in the table needs a code"
# at most 50 cells from each shape, so that one large polygon does not outweigh the rest
cells = cells.sample(frac=1).groupby("point_id").head(50)

with rasterio.open("features.tif") as f:
    xs, ys = transform("EPSG:4326", f.crs, cells["lon"].tolist(), cells["lat"].tolist())
    train = np.array([v.astype("float32").filled(np.nan) for v in f.sample(zip(xs, ys), masked=True)])
    ok = np.isfinite(train).all(axis=1)
    model = RandomForestClassifier(500, n_jobs=-1).fit(train[ok], cells["code"][ok].astype(int))

    classified = np.full((f.height, f.width), 255, "uint8")
    for _, window in f.block_windows(1):          # a piece at a time, so a large raster fits in memory
        bands = f.read(window=window, masked=True).astype("float32").filled(np.nan)
        pixels = bands.reshape(f.count, -1).T
        ok = np.isfinite(pixels).all(axis=1)
        if ok.any():
            piece = np.full(len(pixels), 255, "uint8")
            piece[ok] = model.predict(pixels[ok])
            classified[window.toslices()] = piece.reshape(bands.shape[1:])
```

### In Earth Engine

Earth Engine needs the class as a number, so write a table with the codes first. In R, after thinning the cells as above:

```r
cells$code <- codes[cells$class]
write.csv(cells, "cells_for_ee.csv", row.names = FALSE)
```

Or in Python:

```python
cells.to_csv("cells_for_ee.csv", index=False)
```

Upload it in the Code Editor under **Assets → New → CSV file**. In the advanced options, set the X column to `lon` and the Y column to `lat`. Then, with your predictors as the bands of the image `features`:

```js
var cells = ee.FeatureCollection('projects/YOUR-PROJECT/assets/cells_for_ee');
var training = features.sampleRegions({collection: cells, properties: ['code', 'point_id'], scale: 10, tileScale: 4});
var model = ee.Classifier.smileRandomForest(200).train(training, 'code', features.bandNames());
var classified = features.classify(model);
```

The same in Python (once: `pip install earthengine-api`, then `earthengine authenticate`):

```python
import ee
ee.Initialize(project="YOUR-PROJECT")

cells = ee.FeatureCollection("projects/YOUR-PROJECT/assets/cells_for_ee")
training = features.sampleRegions(collection=cells, properties=["code", "point_id"], scale=10, tileScale=4)
model = ee.Classifier.smileRandomForest(200).train(training, "code", features.bandNames())
classified = features.classify(model)
```

## 5. Go round again

Export `classified` as in step 1, under a new name such as `map_round2.tif`, and open it. With both maps open, **Show only where it differs from** shows what the new round changed. For that, give both exports the same extent. It works for maps up to 40 million cells. Your labels stay, so each round adds to the last.

Stop when a round changes little. Then validate with [a new sample of points](prepare-points.md).

## Working with others

**Share with labellers** on the Setup page makes one file with the settings and areas. Send the map with it, or put the map on a web address that allows other sites to read it (CORS) and write that address on the Setup page. With a [Google Sheet](google-sheet-backend.md), all labels arrive in one place.

The cells table holds your own labels. For everybody's, open the model map, press **Cells from a CSV…** and choose `data/labels/<campaign>.csv`, or the CSV of the Sheet's `export` address. Labels from other campaigns in that Sheet are left out. A Sheet set up earlier needs the current `Code.gs` first: the app says so and keeps the labels until it is done.

## Something went wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| "has to be 10 m cells in a WGS84 UTM zone" | Another projection or cell size | Reproject as in step 1 |
| "too large to read whole" | A big map that is not cloud-optimised | Write it with `filetype = "COG"` |
| "Not drawn: value 7" | The legend does not name that value | Add it on the Setup page |
| "embeddings could not be reached" | A firewall, or no connection | Drawing still works. Reload to try again |

Back to the [README](../../README.md) · [All guides](README.md)
