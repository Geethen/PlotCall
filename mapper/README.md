# The map mode's source

`app/map_app.html` and `app/map/` are built from here and committed, so using PlotCall needs no Node. After a change:

```bash
npm ci
npm run typecheck
npm run build          # writes ../app/map_app.html and ../app/map/
```

On a network drive without symlinks, install somewhere else and set `MAPPER_NODE_MODULES` to that `node_modules`.

| | |
| --- | --- |
| `src/campaign.ts` | The campaign, as `app/js/settings.js` read it. The only place that knows classes, dates and people |
| `src/label/` | Labels: cells, polygons, saving, sending, export |
| `src/patchmap/`, `src/layers/big-map.ts` | The model's map, held in memory or drawn from the file |
| `src/aef/`, `src/analysis/`, `src/gpu/` | AlphaEarth embeddings and the models that run on them |
| `src/layers/imagery.ts` | Basemaps, dated imagery, Earth Engine and the campaign's own layers |
| `src/ui/` | Panels |
| `models/make_models.py` | Makes `public/map/models/*.onnx` |

`map_app.html` loads `js/boot.js`, `js/settings.js`, `js/layers.js` and `js/campaign_file.js` from `app/`, so both modes read a campaign with the same code. **To add a kind of layer**, add it to `app/js/layers.js`: both modes get it.

Labels hold the two answers as `class_2018` and `class_2024` internally, whatever the dates are. `src/label/store.ts` writes them under the campaign's own column names.

The embedding viewer started from the ONNX example in [deck.gl-raster](https://github.com/developmentseed/deck.gl-raster) by Development Seed (MIT licence).
