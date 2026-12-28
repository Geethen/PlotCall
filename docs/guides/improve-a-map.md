# Improve a map with your corrections

You need this if you have a classified map and want to make it better: look at it over imagery, draw where it is wrong, retrain, and look again. PlotCall calls this the **map mode**. The other mode, labelling sampled points, is for validation and area estimates.

> **Do not measure accuracy or area with these labels.** You drew them where the map looked wrong, so they are not a random sample. When the map is finished, draw a new probability sample and label it in the point mode, without showing the map.

**What you will end up with**

- `my-map.csv`, one row per point, polygon or painted area;
- a table with one row per labelled 10 m cell, ready to train on.

## 1. Export the model's map

The map needs one class code per pixel, 10 m cells, and a WGS 84 UTM projection.

From R:

```r
library(terra)
writeRaster(classified, "map_round1.tif", filetype = "COG", datatype = "INT1U", NAflag = 255,
            gdal = "OVERVIEW_RESAMPLING=NEAREST")
```

From Earth Engine:

```js
Export.image.toDrive({
  image: classified.unmask(255, false).toByte(),      // 255 = no data
  description: 'map_round1', region: region,
  scale: 10, crs: 'EPSG:32632',                       // your own UTM zone
  maxPixels: 1e13, formatOptions: {cloudOptimized: true, noData: 255}
});
```

If your raster has another projection, use `project(x, "EPSG:32632", method = "near", res = 10)` in R first. `near` and `NEAREST` keep the codes intact: any other method averages them into classes that are not there.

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

The code below uses `class_2024`. Put your own date there: the table's header has the exact name.

In R, with your predictors in `features.tif`:

```r
library(terra); library(ranger)
cells <- read.csv("my-map_map_cells.csv", colClasses = c(point_id = "character"))
# at most 50 cells from each shape, so that one large polygon does not outweigh the rest
cells <- do.call(rbind, lapply(split(cells, cells$point_id), \(d) d[sample(nrow(d), min(50, nrow(d))), ]))
x     <- rast("features.tif")
pts   <- project(vect(cells, geom = c("lon", "lat"), crs = "EPSG:4326"), crs(x))
# class_2024: your own date. For a model of change, use cells$transition
train <- na.omit(data.frame(class = factor(cells$class_2024), extract(x, pts, ID = FALSE)))
# train <- rbind(old_training, train)     # keep the data the model was first trained on
model <- ranger(class ~ ., train)
```

Earth Engine classifiers need the class as a number. After thinning the cells as above, add one in R, and note which is which:

```r
f <- factor(cells$class_2024)      # your own date; with two dates and a model of change, use cells$transition
cells$code <- as.integer(f)
data.frame(code = seq_along(levels(f)), class = levels(f))
write.csv(cells, "cells_for_ee.csv", row.names = FALSE)
```

Upload it in the Code Editor under **Assets → New → CSV file**. In the advanced options, set the X column to `lon` and the Y column to `lat`. Then:

```js
var cells = ee.FeatureCollection('projects/YOUR-PROJECT/assets/cells_for_ee');
var training = features.sampleRegions({collection: cells, properties: ['code', 'point_id'], scale: 10, tileScale: 4});
var model = ee.Classifier.smileRandomForest(200).train(training, 'code', features.bandNames());
var classified = features.classify(model);
```

## 5. Go round again

Export the new map under a new name and open it. With both maps open, **Show only where it differs from** shows what the new round changed. For that, give both exports the same extent. It works for maps up to 40 million cells. Your labels stay, so each round adds to the last.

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
