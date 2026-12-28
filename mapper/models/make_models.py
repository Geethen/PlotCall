# /// script
# # onnxruntime has no wheels for Python 3.15 yet.
# requires-python = ">=3.11,<3.15"
# dependencies = ["numpy", "onnx", "onnxruntime", "onnxscript"]
# ///
"""Build the ONNX models the labeller runs on each embedding tile.

STEP 3 EXTENSION of the upstream script (developmentseed/deck.gl-raster examples/experimental/onnx-embeddings/
models/make_models.py, copied here with its structure and checks). What is added:

* `clusters` takes an extra `bias` input ([k, 1]) added to the scores, so the nearest centroid can be the
  EUCLIDEAN one (argmax of c.p - |c|^2/2; the upstream graph is the dot product, i.e. spherical k-means). Pass
  zeros for the upstream behaviour. E-means (analysis/emeans.ts) is Euclidean, hence the bias.
* `*_diff` graphs take TWO int8 tiles, `embeddings_2018` and `embeddings_2024`, and work on the 128-d feature
  "e2018 ++ (e2024 - e2018)" of the DEQUANTISED values, built inside the graph so the uploads stay int8:
  `similarity_diff` (cosine: the 128-d vector is not unit length, so the graph divides by the pixel norm and the
  caller passes a unit query), `clusters_diff`, `classifier_diff`.
* `change`: 1 - cosine(e2018, e2024) per pixel on the dequantised embeddings, -1 where either year is nodata
  (int8 -128), float operators only like the rest.

Original docstring:

Build the ONNX models this example runs on each embedding tile.

Usage:

    uv run models/make_models.py public/models

Each model is a Python function that onnxscript translates into an ONNX graph.
After writing the models, the script runs each one with ONNX Runtime and
compares it with NumPy.

A model takes one tile as `embeddings`, the raw AlphaEarth int8 values in the
`[1, 64, height, width]` layout zarrita returns. It dequantizes them and
reshapes them to a `[64, pixels]` matrix. A matrix
product with a `[n, 64]` matrix is then a per-pixel linear map over the band
axis. That matrix is a model input, so the query vector, the centroids or the
classifier weights change per run without a new model. Every output is
`[1, pixels]`, row-major like the tile.
"""

import pathlib
import sys

import numpy as np
import onnx
import onnx.inliner
import onnxruntime as ort
from onnxscript import FLOAT, INT8, script

# The highest opset at which ONNX Runtime Web 1.31 runs `DequantizeLinear` on
# WebGPU.
from onnxscript import opset23 as op

NUM_BANDS = 64
# AlphaEarth's quantization: a stored int8 `v` stands for `(v / 127.5)^2 * sign(v)`.
DEQUANT_SCALE = 1.0 / 127.5
# Score gaps larger than 1 / ARGMAX_GAIN select a single cluster.
ARGMAX_GAIN = 1.0e7
# Shape of one tile as a matrix with a column per pixel.
PIXELS_SHAPE = [NUM_BANDS, -1]

Int8Tile = INT8[1, NUM_BANDS, "height", "width"]
Pixels = FLOAT[NUM_BANDS, "pixels"]
PerPixel = FLOAT[1, "pixels"]


@script(default_opset=op)
def pixels_from_int8(tile: Int8Tile) -> Pixels:
    """Dequantize a tile and flatten it to one column per pixel.

    `DequantizeLinear` turns the int8 values into `v / 127.5` as float32. A
    plain `Cast` would do the same, but ONNX Runtime Web's WebGPU provider
    runs `Cast` from int8 on the CPU. `(v / 127.5)^2 * sign(v)` is then written
    as `x * |x|`, because the provider also runs `Sign` on the CPU.
    """
    scaled = op.DequantizeLinear(tile, DEQUANT_SCALE)
    dequantized = scaled * op.Abs(scaled)
    return op.Reshape(dequantized, PIXELS_SHAPE)


# larger than any cluster index; marks "not the best" in first_best_index
NOT_BEST = 1.0e6


@script(default_opset=op)
def first_best_index(scores: FLOAT["clusters", "pixels"], cluster_ids: FLOAT[1, "clusters"]) -> PerPixel:
    """Index of the best score per pixel, as a float; EXACT TIES go to the lowest index (np.argmax).

    The upstream one-hot / dot-product trick summed the indices of tied scores (clusters 1 and 3 tying gave 4). Here the
    one-hot mask picks the tied indices and a ReduceMin takes the first of them; float operators only.
    """
    gap = scores - op.ReduceMax(scores, [0], keepdims=1)
    is_best = op.Relu(op.Floor(gap * ARGMAX_GAIN + 1.0))
    ids = op.Transpose(cluster_ids, perm=[1, 0])
    masked = ids * is_best + NOT_BEST * (1.0 - is_best)
    return op.ReduceMin(masked, [0], keepdims=1)


@script(default_opset=op)
def nearest_centroid(
    pixels: Pixels, centroids: FLOAT["clusters", NUM_BANDS], bias: FLOAT["clusters", 1], cluster_ids: FLOAT[1, "clusters"]
) -> PerPixel:
    """Index of the centroid with the largest dot product, as a float.

    `ArgMax` returns int64, which the WebGPU provider runs on the CPU. This
    uses float operators only: a one-hot mask of the best score, then a dot
    product with `cluster_ids` (`[0, 1, ..., k - 1]`).
    """
    scores = centroids @ pixels + bias
    return first_best_index(scores, cluster_ids)


@script(default_opset=op)
def similarity(embeddings: Int8Tile, query: FLOAT[1, NUM_BANDS]) -> PerPixel:
    """Dot product of every pixel with `query`: a cosine similarity for unit vectors."""
    similarity = query @ pixels_from_int8(embeddings)
    return similarity


@script(default_opset=op)
def clusters(
    embeddings: Int8Tile, centroids: FLOAT["clusters", NUM_BANDS], bias: FLOAT["clusters", 1], cluster_ids: FLOAT[1, "clusters"]
) -> PerPixel:
    """Index of each pixel's best centroid: argmax of `centroids @ pixel + bias`."""
    cluster = nearest_centroid(pixels_from_int8(embeddings), centroids, bias, cluster_ids)
    return cluster


@script(default_opset=op)
def classifier(
    embeddings: Int8Tile, weights: FLOAT[1, NUM_BANDS], bias: FLOAT[1]
) -> PerPixel:
    """Logistic regression: `sigmoid(weights . pixel + bias)`."""
    probability = op.Sigmoid(weights @ pixels_from_int8(embeddings) + bias)
    return probability


# ---- step 3: two-year graphs ------------------------------------------------------------------------
DIFF_BANDS = 2 * NUM_BANDS
PixelsDiff = FLOAT[DIFF_BANDS, "pixels"]
# int8 -128 is nodata; its dequantisation divides to -1.00392 < -1, every valid value is >= -0.99608
NODATA_LIMIT = -1.0


@script(default_opset=op)
def pixels_diff_from_int8(a: Int8Tile, b: Int8Tile) -> PixelsDiff:
    """[e_a ; e_b - e_a] of the dequantised values: 128 rows, one column per pixel."""
    pa = pixels_from_int8(a)
    pb = pixels_from_int8(b)
    return op.Concat(pa, pb - pa, axis=0)


@script(default_opset=op)
def nodata_either_year(a: Int8Tile, b: Int8Tile) -> PerPixel:
    """1.0 where band 0 of EITHER year is nodata (int8 -128), else 0.0 (float operators only: Relu / Ceil / Min)."""
    flat_a = op.Reshape(op.DequantizeLinear(a, DEQUANT_SCALE), PIXELS_SHAPE)
    flat_b = op.Reshape(op.DequantizeLinear(b, DEQUANT_SCALE), PIXELS_SHAPE)
    band0_a = op.Gather(flat_a, op.Constant(value_ints=[0]), axis=0)
    band0_b = op.Gather(flat_b, op.Constant(value_ints=[0]), axis=0)
    nodata_a = op.Min(op.Ceil(op.Relu(NODATA_LIMIT - band0_a)), 1.0)
    nodata_b = op.Min(op.Ceil(op.Relu(NODATA_LIMIT - band0_b)), 1.0)
    return op.Max(nodata_a, nodata_b)


@script(default_opset=op)
def similarity_diff(
    embeddings_2018: Int8Tile, embeddings_2024: Int8Tile, query: FLOAT[1, DIFF_BANDS]
) -> PerPixel:
    """Cosine of every 2018+difference pixel with a UNIT `query` (the pixel norm is divided out here)."""
    pixels = pixels_diff_from_int8(embeddings_2018, embeddings_2024)
    norm = op.Sqrt(op.ReduceSum(pixels * pixels, [0], keepdims=1)) + 1.0e-12
    nodata = nodata_either_year(embeddings_2018, embeddings_2024)
    # nodata in either year: -2, below any threshold the similarity slider offers (-1 .. 1), so the overlay drops it
    similarity = ((query @ pixels) / norm) * (1.0 - nodata) - 2.0 * nodata
    return similarity


@script(default_opset=op)
def clusters_diff(
    embeddings_2018: Int8Tile, embeddings_2024: Int8Tile, centroids: FLOAT["clusters", DIFF_BANDS],
    bias: FLOAT["clusters", 1], cluster_ids: FLOAT[1, "clusters"]
) -> PerPixel:
    """Index of each 2018+difference pixel's best centroid: argmax of `centroids @ pixel + bias`."""
    pixels = pixels_diff_from_int8(embeddings_2018, embeddings_2024)
    scores = centroids @ pixels + bias
    nodata = nodata_either_year(embeddings_2018, embeddings_2024)
    # nodata in either year: -1, which the cluster overlay discards (gpu/cluster-overlay.ts)
    cluster = first_best_index(scores, cluster_ids) * (1.0 - nodata) - nodata
    return cluster


@script(default_opset=op)
def classifier_diff(
    embeddings_2018: Int8Tile, embeddings_2024: Int8Tile, weights: FLOAT[1, DIFF_BANDS], bias: FLOAT[1]
) -> PerPixel:
    """Logistic regression on the 128-d 2018+difference pixel."""
    nodata = nodata_either_year(embeddings_2018, embeddings_2024)
    # nodata in either year: -1, below the probability threshold's range (0 .. 1)
    probability = op.Sigmoid(weights @ pixels_diff_from_int8(embeddings_2018, embeddings_2024) + bias) * (1.0 - nodata) - nodata
    return probability


@script(default_opset=op)
def change(embeddings_2018: Int8Tile, embeddings_2024: Int8Tile) -> PerPixel:
    """1 - cosine(e2018, e2024) per pixel; -1 where either year is nodata (so a threshold hides it)."""
    scaled_a = op.DequantizeLinear(embeddings_2018, DEQUANT_SCALE)
    scaled_b = op.DequantizeLinear(embeddings_2024, DEQUANT_SCALE)
    pa = op.Reshape(scaled_a * op.Abs(scaled_a), PIXELS_SHAPE)
    pb = op.Reshape(scaled_b * op.Abs(scaled_b), PIXELS_SHAPE)
    dot = op.ReduceSum(pa * pb, [0], keepdims=1)
    na = op.Sqrt(op.ReduceSum(pa * pa, [0], keepdims=1))
    nb = op.Sqrt(op.ReduceSum(pb * pb, [0], keepdims=1))
    distance = 1.0 - dot / (na * nb + 1.0e-12)
    # nodata: band 0 of either year dequantises below -1 (float operators only: Relu / Ceil / Min)
    flat_a = op.Reshape(scaled_a, PIXELS_SHAPE)
    flat_b = op.Reshape(scaled_b, PIXELS_SHAPE)
    band0_a = op.Gather(flat_a, op.Constant(value_ints=[0]), axis=0)
    band0_b = op.Gather(flat_b, op.Constant(value_ints=[0]), axis=0)
    nodata_a = op.Min(op.Ceil(op.Relu(NODATA_LIMIT - band0_a)), 1.0)
    nodata_b = op.Min(op.Ceil(op.Relu(NODATA_LIMIT - band0_b)), 1.0)
    nodata = op.Max(nodata_a, nodata_b)
    change_value = distance * (1.0 - nodata) - nodata
    return change_value


MODELS = [similarity, clusters, classifier, similarity_diff, clusters_diff, classifier_diff, change]


def to_model(function) -> onnx.ModelProto:
    """One self-contained ONNX model, with the helper functions inlined."""
    model = onnx.inliner.inline_local_functions(function.to_model_proto())
    used_domains = {node.domain for node in model.graph.node}
    for opset in [o for o in model.opset_import if o.domain not in used_domains]:
        model.opset_import.remove(opset)
    onnx.checker.check_model(model, full_check=True)
    return model


def check(out_dir: pathlib.Path) -> None:
    """Run every model on a random tile and compare it with NumPy."""
    rng = np.random.default_rng(0)
    raw = rng.integers(-127, 128, size=(1, NUM_BANDS, 37, 53), dtype=np.int8)
    value = raw.astype(np.float32)
    scaled = value * np.float32(DEQUANT_SCALE)
    dequantized = scaled * np.abs(scaled)
    pixels = dequantized.reshape(NUM_BANDS, -1)

    k = 5
    query = rng.normal(size=(1, NUM_BANDS)).astype(np.float32)
    centroids = rng.normal(size=(k, NUM_BANDS)).astype(np.float32)
    cluster_ids = np.arange(k, dtype=np.float32).reshape(1, k)
    weights = rng.normal(size=(1, NUM_BANDS)).astype(np.float32)
    bias = np.array([0.25], dtype=np.float32)
    # step 3: a second year, with some nodata pixels in each year, and the 128-d feature
    raw2 = rng.integers(-127, 128, size=(1, NUM_BANDS, 37, 53), dtype=np.int8)
    raw[0, 0, 3, 4] = -128         # both years
    raw2[0, 0, 3, 4] = -128
    raw2[0, 0, 10, 11] = -128      # 2024 only
    raw[0, 0, 20, 30] = -128       # 2018 only (a deleted nodata_a would otherwise pass)

    def deq(r):
        s = r.astype(np.float32) * np.float32(DEQUANT_SCALE)
        return (s * np.abs(s)).reshape(NUM_BANDS, -1)
    pa, pb = deq(raw), deq(raw2)
    pixels = pa            # the edited raw (nodata pixels in) is the tile every case below runs on
    diff = np.concatenate([pa, pb - pa], axis=0)
    q128 = rng.normal(size=(1, 2 * NUM_BANDS)).astype(np.float32)
    q128 /= np.linalg.norm(q128)
    c128 = rng.normal(size=(k, 2 * NUM_BANDS)).astype(np.float32)
    w128 = rng.normal(size=(1, 2 * NUM_BANDS)).astype(np.float32)
    bias_k = (-0.5 * (centroids ** 2).sum(axis=1, keepdims=True)).astype(np.float32)
    bias_k128 = (-0.5 * (c128 ** 2).sum(axis=1, keepdims=True)).astype(np.float32)
    cos = (pa * pb).sum(0) / (np.linalg.norm(pa, axis=0) * np.linalg.norm(pb, axis=0) + 1e-12)
    nodata = (raw[0, 0].reshape(-1) == -128) | (raw2[0, 0].reshape(-1) == -128)
    assert nodata.sum() == 3
    # exact score ties: two identical centroids must resolve to the LOWER index (np.argmax), never to a sum of indices
    tied = centroids.copy(); tied[3] = tied[1]
    tied128 = c128.copy(); tied128[4] = tied128[0]
    bias_t = (-0.5 * (tied ** 2).sum(axis=1, keepdims=True)).astype(np.float32)
    bias_t128 = (-0.5 * (tied128 ** 2).sum(axis=1, keepdims=True)).astype(np.float32)
    nd_f = nodata.astype(np.float32)
    sim_diff = (q128 @ diff) / (np.linalg.norm(diff, axis=0) + 1e-12)
    cases = {
        "similarity": ({"query": query}, query @ pixels),
        "clusters": (
            {"centroids": centroids, "bias": bias_k, "cluster_ids": cluster_ids},
            np.argmax(centroids @ pixels + bias_k, axis=0).astype(np.float32),
        ),
        "clusters_zero_bias_is_the_upstream_dot_product": (
            {"centroids": centroids, "bias": np.zeros((k, 1), np.float32), "cluster_ids": cluster_ids},
            np.argmax(centroids @ pixels, axis=0).astype(np.float32),
        ),
        "clusters_tied_scores_take_the_first_index": (
            {"centroids": tied, "bias": bias_t, "cluster_ids": cluster_ids},
            np.argmax(tied @ pixels + bias_t, axis=0).astype(np.float32),
        ),
        # nodata in either year is a value the overlays drop: similarity -2, clusters and probability -1
        "similarity_diff": ({"query": q128}, np.where(nodata, -2.0, sim_diff).astype(np.float32)),
        "clusters_diff": (
            {"centroids": c128, "bias": bias_k128, "cluster_ids": cluster_ids},
            np.where(nodata, -1.0, np.argmax(c128 @ diff + bias_k128, axis=0)).astype(np.float32),
        ),
        "clusters_diff_tied_scores_take_the_first_index": (
            {"centroids": tied128, "bias": bias_t128, "cluster_ids": cluster_ids},
            np.where(nodata, -1.0, np.argmax(tied128 @ diff + bias_t128, axis=0)).astype(np.float32),
        ),
        "classifier_diff": ({"weights": w128, "bias": bias}, np.where(nodata, -1.0, 1.0 / (1.0 + np.exp(-(w128 @ diff + bias)))).astype(np.float32)),
        "change": ({}, np.where(nodata, -1.0, 1.0 - cos).astype(np.float32)),
        "classifier": (
            {"weights": weights, "bias": bias},
            1.0 / (1.0 + np.exp(-(weights @ pixels + bias))),
        ),
    }
    for name, (inputs, expected) in cases.items():
        model = name.split("_zero_bias")[0].split("_tied_scores")[0]
        session = ort.InferenceSession(str(out_dir / f"{model}.onnx"))
        tiles = ({"embeddings_2018": raw, "embeddings_2024": raw2} if model.endswith("_diff") or model == "change"
                 else {"embeddings": raw})
        (result,) = session.run(None, {**tiles, **inputs})
        error = np.abs(result.reshape(-1) - expected.reshape(-1)).max()
        if error > 1e-4:
            raise AssertionError(f"{name}: max error {error}")
        print(f"{name}: max error {error:.2e}")


def main() -> None:
    out_dir = pathlib.Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    for function in MODELS:
        path = out_dir / f"{function.name}.onnx"
        path.write_bytes(to_model(function).SerializeToString())
        print(f"{path}: {path.stat().st_size} bytes")
    check(out_dir)


if __name__ == "__main__":
    main()
