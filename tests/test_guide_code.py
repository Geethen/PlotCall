"""The code in docs/guides/improve-a-map.md, run as printed.

People copy it, so it is taken out of the guide rather than repeated here. Each
language is skipped where its packages are missing.
"""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")
rasterio = pytest.importorskip("rasterio")
pytest.importorskip("rasterio.warp")

GUIDE = (Path(__file__).resolve().parent.parent / "docs/guides/improve-a-map.md").read_text(encoding="utf-8")
CODES = {"forest": 1, "cropland": 2, "built": 3}
SIDE, EMPTY = 600, 20                       # cells a side; the first columns have no data
WEST, NORTH = 576_000, 6_648_000            # UTM 32N


def code(language, section, holding=""):
    """The one block of `language` under the heading `section` that has `holding` in it."""
    part = re.split(rf"^#+ {re.escape(section)}.*$", GUIDE, flags=re.M)[1]
    part = re.split(r"^#{2,3} ", part, flags=re.M)[0]
    found = [b for b in re.findall(rf"```{language}\n(.*?)```", part, flags=re.S) if holding in b]
    assert len(found) == 1, (language, section, len(found))
    return found[0]


EXPORT = "1. Export"


@pytest.fixture
def work(tmp_path):
    """Predictors that tell three classes apart, and a cells table as the app writes it:
    a large shape of each class, and single cells, one of them where there is no data."""
    rng = np.random.default_rng(1)
    truth = np.repeat([1, 2, 3], SIDE // 3)[:, None].repeat(SIDE, 1)
    bands = np.stack([(truth == c) + rng.normal(0, .15, truth.shape) for c in (1, 2, 3)]).astype("float32")
    bands[:, :, :EMPTY] = -9999
    grid = rasterio.transform.from_origin(WEST, NORTH, 10, 10)
    with rasterio.open(tmp_path / "features.tif", "w", driver="GTiff", dtype="float32", count=3, nodata=-9999,
                       crs="EPSG:32632", transform=grid, width=SIDE, height=SIDE, tiled=True) as out:
        out.write(bands)
        out.descriptions = ("B 1", "B-2", "B 1")           # names a formula in R cannot use as they are
    lines = ["campaign,point_id,expert_id,epsg,x,y,lon,lat,class_2024,confidence"]
    spots = [(f"poly-{n}", n, r, c) for k, n in enumerate(CODES)
             for r in range(k * 200 + 50, k * 200 + 70) for c in range(100, 120)]
    spots += [(f"32632_{i}_0", n, k * 200 + 100 + i, 300 + i) for k, n in enumerate(CODES) for i in range(10)]
    spots += [("32632_empty_0", "built", 500, 3)]
    for shape, name, r, c in spots:
        x, y = WEST + 10 * c + 5, NORTH - 10 * r - 5
        (lon,), (lat,) = rasterio.warp.transform("EPSG:32632", "EPSG:4326", [x], [y])
        lines.append(f"my-map,{shape},e1,32632,{x},{y},{lon:.7f},{lat:.7f},{name},3")
    (tmp_path / "my-map_map_cells.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return tmp_path, truth


def check_map(folder, truth):
    with rasterio.open(folder / "map_round1.tif") as f:
        got = f.read(1)
        assert (f.crs.to_epsg(), f.res, f.dtypes, f.nodata) == (32632, (10, 10), ("uint8",), 255)
        assert f.tags(ns="IMAGE_STRUCTURE").get("LAYOUT") == "COG"
        assert f.overviews(1), "no overviews"
        small = f.read(1, out_shape=(SIDE // f.overviews(1)[0],) * 2)
    assert set(np.unique(small)) <= {1, 2, 3, 255}
    assert (got[:, :EMPTY] == 255).all()
    assert (got[:, EMPTY:] == truth[:, EMPTY:]).mean() > .97
    table = (folder / "cells_for_ee.csv").read_text(encoding="utf-8").splitlines()
    head = [h.strip('"') for h in table[0].split(",")]
    rows = [dict(zip(head, (v.strip('"') for v in line.split(",")))) for line in table[1:]]
    assert {(r["class_2024"], int(float(r["code"]))) for r in rows} == set(CODES.items())
    assert max(sum(r["point_id"] == p for r in rows) for p in {r["point_id"] for r in rows}) == 50


def test_the_python_code_makes_a_new_map(work, monkeypatch):
    pytest.importorskip("sklearn")
    pytest.importorskip("pandas")
    folder, truth = work
    monkeypatch.chdir(folder)
    names = {}
    exec(code("python", "In Python"), names)
    exec(code("python", EXPORT, "rasterio"), names)
    exec(code("python", "In Earth Engine", "to_csv"), names)
    check_map(folder, truth)


def test_the_r_code_makes_the_same_map(work):
    r = shutil.which("Rscript")
    if not r or subprocess.run([r, "-e", "library(terra); library(ranger)"], capture_output=True).returncode:
        pytest.skip("R with terra and ranger is not installed")
    folder, truth = work
    (folder / "run.R").write_text("\n".join([code("r", "In R"), code("r", EXPORT), code("r", "In Earth Engine")]),
                                  encoding="utf-8")
    ran = subprocess.run([r, "run.R"], cwd=folder, capture_output=True, encoding="utf-8")
    assert ran.returncode == 0, ran.stderr
    check_map(folder, truth)
