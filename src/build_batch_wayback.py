#!/usr/bin/env python
"""Bake Esri Wayback capture dates for each expert's first few points.

WHY THIS EXISTS
---------------
The capture date is the provenance of a call: without it, two interpreters
disagreeing cannot be told apart from two different pictures. The app looks it
up live from each release's metadata MapServer, and the OLD releases are slow on
Esri's side -- measured 2026-11-17/18 at 79.775E 15.975N, the 2018 releases
take 10-60 s per sublayer query (one returned a 500 after 61 s) while the 2024
ones answer in ~1 s. No phrasing of the query fixes that.

So the cost can be paid before anybody labels:

* this script writes the answers for each expert's FIRST `--n` points into the
  batch, as `point.wayback`, and the app's `wbSeedBaked` loads them into the
  same caches a live lookup fills -- the first points open with their dates;
* the app's look-ahead (`wbPrefetchPoint`) walks the next points while the
  interpreter works, so the rest are usually ready by the time they open.

Only the first few, because a full batch is ~100 points x ~16 releases x slow
queries -- hours -- and the look-ahead covers the rest for free.

The dates looked for and the map zoom are read from app/plotcall.yaml when it
describes the batch's campaign. Pass --dates and --zoom otherwise.

THE RECIPE MUST NOT DRIFT
-------------------------
Everything here is a function in app/js/app.js, in Python, and
tests/test_wayback_bake.py runs the JS in node against it:

* ``ordered_for_expert``  = ``orderedForExpert`` (+ ``seedFrom``/``rngFrom``),
  so "first" means the first point THAT EXPERT sees;
* ``local_releases``      = ``wbLocalReleases`` (tilemap walk, z15, 14 hops);
* ``nearest_releases``    = ``wbNearestReleases``;
* ``resolve_meta``        = ``_wbFetchMeta`` (bands, waves, preference, the
  base-map answer) with ``row_date``/``row_info`` = ``wbRowDate``/``wbRowInfo``.

A bake of a different recipe is ignored by the app (``WB_BAKE_VERSION``), so a
change to any of those must bump ``VERSION`` here and the constant there.

Only COMPLETE answers are written. A release whose lookup failed is left out
and the app asks for it live, exactly as for an unbaked point.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import yaml

CONFIG = Path(__file__).resolve().parents[1] / "app" / "plotcall.yaml"

VERSION = "wbm1"                    # app.js WB_BAKE_VERSION
WAYBACK_CONFIG_URL = ("https://s3-us-west-2.amazonaws.com/"
                      "config.maptiles.arcgis.com/waybackconfig.json")
TARGETS = ("2018-07-01", "2024-07-01")   # DEFAULT_DATES in settings.js
ZOOM = 15                           # CFG.pointZoom
LOCAL_Z = 15                        # app.js WB_LOCAL_Z
LOCAL_HOPS = 14                     # app.js WB_LOCAL_HOPS
OUT_FIELDS = "SRC_DATE,SRC_DATE2,NICE_DESC,SRC_DESC,SRC_RES,SAMP_RES"
UA = {"User-Agent": "PlotCall-bake/1"}


class LookupFailed(Exception):
    """A sublayer did not answer. Never baked; the app retries live."""


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------
def get_json(url: str, *, timeout: float, tries: int = 3) -> dict:
    last = None
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA),
                                        timeout=timeout) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, OSError,
                json.JSONDecodeError) as err:
            last = err
            time.sleep(2 * (attempt + 1))
    raise LookupFailed(f"{url[:90]}...: {last}")


def load_releases() -> list[dict]:
    """`ensureLoaded`: config keys as `num`, sorted newest first by date string."""
    cfg = get_json(WAYBACK_CONFIG_URL, timeout=60)
    out = []
    for num, e in cfg.items():
        m = re.search(r"Wayback\s+([\d-]+)", e.get("itemTitle") or "")
        tile = ((e.get("itemURL") or "").replace("{level}", "{z}")
                .replace("{row}", "{y}").replace("{col}", "{x}"))
        out.append({"num": int(num), "date": m.group(1) if m else f"release {num}",
                    "metaUrl": e.get("metadataLayerUrl"), "tileUrl": tile})
    # JS: Object.keys() lists integer-like keys in ascending numeric order,
    # then sort((a, b) => b.date.localeCompare(a.date)) -- stable, descending.
    out.sort(key=lambda r: r["num"])
    out.sort(key=lambda r: r["date"], reverse=True)
    return out


# ---------------------------------------------------------------------------
# Which points: each expert's first n, in that expert's own order
# ---------------------------------------------------------------------------
def _u32(x: int) -> int:
    return x & 0xFFFFFFFF


def _i32(x: int) -> int:
    x &= 0xFFFFFFFF
    return x - (1 << 32) if x & 0x80000000 else x


def _imul(a: int, b: int) -> int:
    return _i32(_u32(a) * _u32(b))


def seed_from(text: str) -> int:
    """`seedFrom`: FNV-1a over UTF-16 code units."""
    h = 0x811C9DC5
    units = text.encode("utf-16-le")
    for i in range(0, len(units), 2):
        h ^= units[i] | (units[i + 1] << 8)
        h = _u32(_imul(h, 0x01000193))
    return h


def rng_from(seed: int):
    """`rngFrom`: mulberry32."""
    state = [_u32(seed)]

    def rand() -> float:
        state[0] = _u32(state[0] + 0x6D2B79F5)
        t = state[0]
        t = _imul(t ^ (_u32(t) >> 15), t | 1)
        t = _i32(t ^ _i32(t + _imul(t ^ (_u32(t) >> 7), t | 61)))
        return _u32(t ^ (_u32(t) >> 14)) / 4294967296
    return rand


def ordered_for_expert(points: list, batch_id: str, expert: str,
                       campaign: str) -> list:
    if not expert or len(points) < 2:
        return list(points)
    rand = rng_from(seed_from(f"{campaign}\u0000{batch_id or ''}\u0000{expert}"))
    out = list(points)
    for i in range(len(out) - 1, 0, -1):
        j = math.floor(rand() * (i + 1))
        out[i], out[j] = out[j], out[i]
    return out


def parse_when(text: object) -> str:
    """`parseWhen` in settings.js: a bare year is mid-year, a month its 15th."""
    m = re.fullmatch(r"(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?", str(text).strip())
    if not m:
        raise ValueError(f"{text!r} is not a date. Write 2018, 2018-07 or 2018-07-01")
    iso = f"{m[1]}-{m[2] or '07'}-{m[3] or ('15' if m[2] else '01')}"
    datetime.strptime(iso, "%Y-%m-%d")
    return iso


def configured(campaign: str | None, path: Path | None = None
               ) -> tuple[tuple[str, ...], int]:
    """(target dates, map zoom) from plotcall.yaml, when it is this campaign's."""
    try:
        doc = yaml.load((path or CONFIG).read_text(encoding="utf-8"),
                        Loader=yaml.BaseLoader)
        if doc["project"]["campaign"] != campaign:
            return TARGETS, ZOOM
        dates = (doc.get("labelling") or {}).get("dates")
        targets = tuple(parse_when((d.get("date") or d["label"])
                                   if isinstance(d, dict) else d)
                        for d in dates) if dates else TARGETS
        # The app rounds a fractional zoom to pick its metadata band.
        zoom = math.floor(float((doc.get("map") or {}).get("point_zoom") or ZOOM) + 0.5)
        return targets, zoom
    except (OSError, yaml.YAMLError, KeyError, TypeError, ValueError, AttributeError):
        return TARGETS, ZOOM


def first_points(batch: dict, n: int, campaign: str) -> list[dict]:
    """The first `n` points each expert will open, unioned, in file order.

    Mirrors `adoptBatch` + `firstOutstanding` for an expert with nothing
    labelled yet: a full-overlap batch is walked in the expert's seeded order,
    any other in file order, keeping only the points that expert owes."""
    points = batch.get("points") or []
    experts = [str(e) for e in (batch.get("experts") or [])]
    if not experts:
        return points[:n]
    full = len(experts) >= 2 and all(
        all(e in (p.get("required_readers") or []) for e in experts)
        for p in points)
    chosen = set()
    for e in experts:
        walk = (ordered_for_expert(points, batch.get("batch_id", ""), e, campaign)
                if full else points)
        mine = [p for p in walk
                if full or p.get("primary_expert") == e
                or not any(q.get("primary_expert") for q in points)]
        chosen.update(id(p) for p in mine[:n])
    return [p for p in points if id(p) in chosen]


# ---------------------------------------------------------------------------
# Which releases: what the app's point change will ask for
# ---------------------------------------------------------------------------
def tile_of(lon: float, lat: float, z: int = LOCAL_Z) -> tuple[int, int]:
    n = 2 ** z
    col = math.floor((lon + 180) / 360 * n)
    lr = lat * math.pi / 180
    row = math.floor((1 - math.log(math.tan(lr) + 1 / math.cos(lr)) / math.pi) / 2 * n)
    return row, col


def local_releases(releases: list[dict], lon: float, lat: float) -> list[int] | None:
    """`wbLocalReleases`. None when the walk was cut short (the app then walks
    it live) -- a partial set is not an answer."""
    row, col = tile_of(lon, lat)
    out: list[int] = []
    i = guard = 0
    by_num = {r["num"]: k for k, r in enumerate(releases)}
    while i < len(releases) and guard < LOCAL_HOPS:
        guard += 1
        rel = releases[i]
        url = (rel["tileUrl"].replace("/tile/", "/tilemap/")
               .replace("{z}", str(LOCAL_Z)).replace("{y}", str(row))
               .replace("{x}", str(col)))
        try:
            tm = get_json(url, timeout=20)
        except LookupFailed:
            return None
        if not tm or tm.get("valid") is False or not (tm.get("data") or [None])[0]:
            break
        sel = tm.get("select") or []
        actual = int(sel[0]) if sel else rel["num"]
        if actual not in out:
            out.append(actual)
        ai = by_num.get(actual, -1)
        i = (ai if ai >= 0 else i) + 1
    return out


def _ms(iso: str) -> float | None:
    try:
        d = datetime.strptime(iso, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return d.timestamp() * 1000


def nearest_releases(releases: list[dict], view: list[int], target: str,
                     k: int) -> list[int]:
    """`wbNearestReleases`: stable sort of `view` by |release - target|."""
    t = _ms(target)
    scored = [(abs(_ms(releases[i]["date"]) - t), i) for i in view
              if _ms(releases[i]["date"]) is not None]
    scored.sort(key=lambda g: g[0])          # stable, like Array.prototype.sort
    return [i for _, i in scored[:k]]


def candidate_releases(releases: list[dict], local: list[int] | None,
                       targets: tuple[str, ...] = TARGETS) -> list[int]:
    """Up to four per target in the local view (the refine after the filter)
    and four per target in the full list (the refine before it, and the
    fallback when the local walk finds nothing)."""
    full = list(range(len(releases)))
    views = [full]
    if local:
        nums = set(local)
        views.insert(0, [i for i in full if releases[i]["num"] in nums])
    out: list[int] = []
    for view in views:
        for t in targets:
            for i in nearest_releases(releases, view, t, 4):
                if i not in out:
                    out.append(i)
    return out


# ---------------------------------------------------------------------------
# One release at one point: `_wbFetchMeta`
# ---------------------------------------------------------------------------
def row_date(at: dict) -> dict | None:
    raw = "" if at.get("SRC_DATE") is None else str(at["SRC_DATE"]).strip()
    m = re.fullmatch(r"(\d{4})(\d{2})(\d{2})", raw)
    if m and 1 <= int(m[2]) <= 12 and 1 <= int(m[3]) <= 31:
        return {"date": f"{m[1]}-{m[2]}-{m[3]}", "precision": "day"}
    m = re.fullmatch(r"(\d{4})(\d{2})", raw)
    if m and 1 <= int(m[2]) <= 12:
        return {"date": f"{m[1]}-{m[2]}", "precision": "month"}
    if re.fullmatch(r"\d{4}", raw) and 1970 <= int(raw) <= 2100:
        return {"date": raw, "precision": "year"}
    d2 = at.get("SRC_DATE2")
    if d2 is not None and d2 != "":
        try:
            ts = datetime.fromtimestamp(float(d2) / 1000, tz=timezone.utc)
            return {"date": ts.strftime("%Y-%m-%d"), "precision": "day"}
        except (ValueError, OverflowError, OSError):
            pass
    return None


def _num(x) -> float:
    try:
        v = float(x)
    except (TypeError, ValueError):
        return 0.0
    return 0.0 if math.isnan(v) else v


def row_info(at: dict) -> dict:
    prov = " ".join(str(x) for x in (at.get("NICE_DESC"), at.get("SRC_DESC"))
                    if x and x != "None")
    res = _num(at.get("SRC_RES")) or _num(at.get("SAMP_RES")) or None
    if isinstance(res, float) and res.is_integer():
        res = int(res)
    return {"provider": prov, "res": res}


def bands_for(zoom: int) -> tuple[int, list[int], list[int]]:
    L0 = min(max(23 - zoom, 0), 13)
    wave1 = list(range(L0, min(L0 + 3, 13) + 1))
    if 13 not in wave1:
        wave1.append(13)
    wave2 = list(range(L0 - 1, -1, -1)) + [L for L in range(L0 + 4, 14)
                                           if L not in wave1]
    return L0, wave1, wave2


def resolve_meta(query, zoom: int) -> dict | None:
    """The app's answer for one (release, point), from `query(L)` which returns
    a row, None (no feature) or raises LookupFailed.

    Sequential in preference order and stopping at the first dated band, which
    returns what the app's concurrent waves return: the app settles on the
    nearest dated band once every band that could beat it has answered."""
    L0, wave1, wave2 = bands_for(zoom)
    pref = lambda L: (abs(L - L0), L)                       # noqa: E731
    rows: dict[int, dict] = {}
    for wave in (wave1, wave2):
        for L in sorted(wave, key=pref):
            a = query(L)                    # LookupFailed propagates: not baked
            if a is not None:               # JS: any attributes object is truthy
                rows[L] = a
                if row_date(a):
                    d = row_date(a)
                    return {"date": d["date"], "precision": d["precision"],
                            "band": L, **row_info(a)}
    if rows:
        at = rows[min(rows)]
        return {"date": None, "precision": None, "base": True, **row_info(at)}
    return None


def query_layer(meta_url: str, lon: float, lat: float, L: int,
                timeout: float = 90) -> dict | None:
    """`_wbQueryLayerNow`: Web Mercator `x,y`, inSR 102100, no where."""
    R = 6378137
    x = R * lon * math.pi / 180
    y = R * math.log(math.tan(math.pi / 4 + lat * math.pi / 360))
    qs = urllib.parse.urlencode({
        "f": "json", "outFields": OUT_FIELDS,
        "geometry": f"{x:.2f},{y:.2f}", "inSR": "102100",
        "returnGeometry": "false", "geometryType": "esriGeometryPoint",
        "spatialRel": "esriSpatialRelIntersects"})
    j = get_json(f"{meta_url}/{L}/query?{qs}", timeout=timeout)
    if isinstance(j, dict) and j.get("error"):
        raise LookupFailed(str(j["error"]))
    feats = (j or {}).get("features") or []
    return feats[0].get("attributes") if feats else None


# ---------------------------------------------------------------------------
# The bake
# ---------------------------------------------------------------------------
def bake_point(p: dict, releases: list[dict], zoom: int,
               pool: ThreadPoolExecutor, targets: tuple[str, ...] = TARGETS) -> dict:
    lon, lat = float(p["lon"]), float(p["lat"])
    local = local_releases(releases, lon, lat)
    cands = candidate_releases(releases, local, targets)

    def one(i):
        rel = releases[i]
        if not rel.get("metaUrl"):
            return rel["num"], None, None
        try:
            return rel["num"], resolve_meta(
                lambda L: query_layer(rel["metaUrl"], lon, lat, L), zoom), None
        except LookupFailed as err:
            return rel["num"], None, err

    meta, failed = {}, 0
    for num, out, err in pool.map(one, cands):
        if err is None:
            meta[str(num)] = out
        else:
            failed += 1
    out = {"v": VERSION, "z": zoom, "meta": meta,
           "built": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    if local is not None:
        out.update(local=local, local_z=LOCAL_Z, local_hops=LOCAL_HOPS)
    print(f"    {p.get('id')}: {len(meta)}/{len(cands)} releases"
          f"{'' if local is not None else ', local walk failed'}"
          f"{f', {failed} failed (left live)' if failed else ''}", flush=True)
    return out


def add_wayback(batch: dict, *, n: int = 3, zoom: int | None = None,
                targets: tuple[str, ...] | None = None, workers: int = 8,
                force: bool = False, releases: list[dict] | None = None) -> int:
    """Bake in place into `batch`. Returns how many points were baked. Never
    raises on a network failure -- an unbaked point is the live path."""
    campaign = batch.get("campaign") or ""
    from_config = configured(campaign)
    targets, zoom = targets or from_config[0], zoom or from_config[1]
    todo = [p for p in first_points(batch, n, campaign)
            if force or (p.get("wayback") or {}).get("v") != VERSION]
    if not todo:
        return 0
    try:
        releases = releases or load_releases()
    except LookupFailed as err:
        print(f"  wayback: could not load the release index ({err}); skipped")
        return 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for p in todo:
            p["wayback"] = bake_point(p, releases, zoom, pool, targets)
    return len(todo)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--batch", type=Path, nargs="+", required=True)
    ap.add_argument("--n", type=int, default=3,
                    help="points per expert to bake (default 3)")
    ap.add_argument("--zoom", type=int,
                    help="map.point_zoom in plotcall.yaml (default: read from it, "
                         "else 15)")
    ap.add_argument("--dates", help="the date(s) being labelled, e.g. 2021 or "
                    "2019,2023-06 (default: from app/plotcall.yaml if it is this "
                    "campaign, else 2018,2024)")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--force", action="store_true",
                    help="re-bake points that already carry this version")
    ap.add_argument("--dry-run", action="store_true",
                    help="say which points would be baked; no requests")
    args = ap.parse_args()
    try:
        targets = (tuple(parse_when(d) for d in args.dates.split(","))
                   if args.dates else None)
    except ValueError as err:
        ap.error(str(err))

    releases = None if args.dry_run else load_releases()
    for path in args.batch:
        batch = json.loads(path.read_text(encoding="utf-8"))
        if args.dry_run:
            pts = first_points(batch, args.n, batch.get("campaign") or "")
            print(f"{path.name}: {[p.get('id') for p in pts]}")
            continue
        print(f"{path.name}:")
        k = add_wayback(batch, n=args.n, zoom=args.zoom, targets=targets, workers=args.workers,
                        force=args.force, releases=releases)
        if not k:
            print("  nothing to bake")
            continue
        # Write, then rename: an interrupted run leaves the old batch whole.
        tmp = path.with_suffix(".json.part")
        tmp.write_text(json.dumps(batch, indent=1))
        os.replace(tmp, path)
        print(f"  wrote {path}  ({k} points, wayback v={VERSION})")


if __name__ == "__main__":
    sys.exit(main())
