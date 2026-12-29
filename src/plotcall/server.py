"""Run PlotCall on this computer.

    plotcall                    start, and open the browser
    plotcall --config my.yaml   start on another configuration file
    plotcall --port 8010        if port 8000 is taken

It serves `app/`, exactly the files a published site would, and adds what a
static website cannot do: the Setup page can save, a points file becomes
batches, and labels go to `data/labels/<campaign>.csv` instead of a Google
Sheet. If `earthengine authenticate` has been run on this computer, the Earth
Engine layers use that login.

Only this computer can reach it. Press Ctrl+C to stop.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import re
import secrets
import shutil
import tempfile
import threading
import webbrowser
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlparse

import yaml

from . import build_label_batches as batches
from .project_paths import APP, BATCHES, CONFIG, EXAMPLES, IN_CHECKOUT, project_data_dir

KEY = ("campaign", "batch_id", "point_id", "expert_id")
#: Same rule as CLASS_COL in Code.gs, plus the fixed columns it lists.
CLASS_COL = re.compile(r"^class_[A-Za-z0-9_]{1,40}$")
COLUMNS = ["campaign", "batch_id", "point_id", "lon", "lat", "transition",
           "is_change", "flags", "confidence", "change_year", "notes",
           "calibration", "reference", "channel", "rank", "score", "expert_id",
           "labeller", "labelled_at", "seconds_on_point",
           "uninterpretable_reason", "imagery_a", "imagery_b", "app_version",
           "received_at"]
#: What a label drawn on a map carries besides: MAP_COLS in Code.gs.
MAP_COLUMNS = ["epsg", "cell_x", "cell_y", "year_shown", "cell_mask", "geometry"]
#: What a label-audit row carries besides: AUDIT_COLS in Code.gs.
AUDIT_COLUMNS = ["assigned", "blind_transition", "mismatch_reason"]
#: Which calibration a row came from: CALIBRATION_COLS in Code.gs.
CALIBRATION_COLUMNS = ["stage"]
CHECKED_COLUMNS = ["campaign", "patch", "block", "run", "expert_id", "labeller",
                   "checked_at", "labels_at_check", "cleared_at", "received_at"]
# A painted area's cells can be longer than the 128 KB csv allows by default.
csv.field_size_limit(2**31 - 1)
MAX_BODY = 200 * 1024 * 1024
EE_SCOPE = "https://www.googleapis.com/auth/earthengine"


class Problem(Exception):
    """Something the person at the browser can fix. The text is shown as is."""


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "campaign"


def when(*times: object) -> float:
    """The first of these ISO times that can be read, as a number."""
    for t in times:
        try:
            return datetime.fromisoformat(str(t).replace("Z", "+00:00")).timestamp()
        except ValueError:
            continue
    return float("-inf")


def write_atomic(path: Path, text: str) -> None:
    """Whole file or no change: a crash mid-write must not cost the labels."""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(dir=path.parent, prefix=path.name, suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        os.replace(name, path)
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise


# ---------------------------------------------------------------------------
# configuration
# ---------------------------------------------------------------------------
class Config:
    """plotcall.yaml, read again on every request so an edit needs no restart.

    What the file may CONTAIN is defined once, in app/js/settings.js, and checked
    by the app and the Setup page. This reads only the few values the server
    itself needs, as text (BaseLoader), so an expert id of `no` stays `no`.
    """

    def __init__(self, path: Path):
        self.path = path

    def read(self) -> dict:
        if not self.path.exists():
            return {}
        try:
            doc = yaml.load(self.path.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
        except yaml.YAMLError:
            return {}                     # the app reports it, with the line number
        return doc if isinstance(doc, dict) else {}

    def get(self, block: str, key: str) -> str:
        section = self.read().get(block)
        value = section.get(key) if isinstance(section, dict) else ""
        return value if isinstance(value, str) else ""

    @property
    def campaign(self) -> str:
        return self.get("project", "campaign").strip()

    @property
    def on_map(self) -> bool:
        return self.get("labelling", "mode").strip() == "map"

    def expert_ids(self) -> list[str]:
        listed = self.read().get("experts")
        return [e["id"] for e in listed or []
                if isinstance(e, dict) and isinstance(e.get("id"), str) and e["id"]] \
            if isinstance(listed, list) else []

    def save(self, text: str) -> None:
        try:
            doc = yaml.safe_load(text)
        except yaml.YAMLError as err:
            raise Problem(f"not valid YAML: {err}") from err
        if not isinstance(doc, dict):
            raise Problem("the configuration is empty")
        if self.path.exists():
            shutil.copyfile(self.path, self.path.with_suffix(".yaml.bak"))
        write_atomic(self.path, text)


# ---------------------------------------------------------------------------
# labels
# ---------------------------------------------------------------------------
class Labels:
    """The Google Sheet's contract (app/apps_script/Code.gs), on CSV files.

    One file per campaign. The file is the only copy: it is read before each
    write, so a row corrected by hand between saves is kept.
    """

    def __init__(self, folder: Path):
        self.folder = folder
        self.lock = threading.Lock()

    def path(self, campaign: str) -> Path:
        return self.folder / f"{slug(campaign)}.csv"

    def deleted_path(self, campaign: str) -> Path:
        return self.folder / f"{slug(campaign)}_deleted.csv"

    def checked_path(self, campaign: str) -> Path:
        return self.folder / f"{slug(campaign)}_checked.csv"

    def rows(self, campaign: str, path: Path | None = None) -> list[dict]:
        path = path or self.path(campaign)
        if not path.exists():
            return []
        with path.open(encoding="utf-8-sig", newline="") as f:
            return list(csv.DictReader(f))

    def text(self, rows: list[dict]) -> str:
        extra = []
        for row in rows:
            extra += [k for k in row if k and k not in COLUMNS and k not in extra]
        # The answers go beside the point they are about, the rest at the end.
        drawn = [k for k in CALIBRATION_COLUMNS + AUDIT_COLUMNS + MAP_COLUMNS if k in extra]
        extra = [k for k in extra if k not in drawn]
        return self.table(COLUMNS[:5] + extra + COLUMNS[5:] + drawn, rows)

    @staticmethod
    def table(columns: list[str], rows: list[dict]) -> str:
        out = io.StringIO()
        writer = csv.DictWriter(out, columns, lineterminator="\n", restval="",
                                extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)
        return out.getvalue()

    def add(self, incoming: list[dict]) -> list[str]:
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        by_campaign: dict[str, list[dict]] = {}
        keep = {*COLUMNS, *MAP_COLUMNS, *AUDIT_COLUMNS, *CALIBRATION_COLUMNS, "deleted_at"}
        for raw in incoming:
            row = {k: ("|".join(map(str, v)) if isinstance(v, list)
                       else "" if v is None else str(v))
                   for k, v in raw.items() if k in keep or CLASS_COL.match(k)}
            if not row.get("point_id") or not row.get("campaign"):
                raise Problem("a label without a point or a campaign")
            row["received_at"] = now
            by_campaign.setdefault(row["campaign"], []).append(row)
        with self.lock:
            for campaign, new in by_campaign.items():
                held = {tuple(r.get(k) or "" for k in KEY): r for r in self.rows(campaign)}
                bin_path = self.deleted_path(campaign)
                gone = {tuple(r.get(k) or "" for k in KEY): r
                        for r in self.rows(campaign, bin_path)}
                before = dict(gone)
                for row in new:
                    self.place(row, held, gone)
                self.write(self.path(campaign), self.text(list(held.values())))
                if gone != before:
                    self.write(bin_path, self.table(
                        [*KEY, "labeller", "deleted_at", "received_at"], list(gone.values())))
        return [str(r["point_id"]) for r in incoming]

    @staticmethod
    def place(row: dict, held: dict, gone: dict) -> None:
        """One label into the rows held. A shape drawn on a map can be deleted, and
        the labeller's other computers must hear of it, so its key moves to a file
        of its own: the labels file stays what R should read. A delayed save must
        not undo a newer one, so for these the newest wins."""
        key = tuple(row.get(k) or "" for k in KEY)
        deleted = row.pop("deleted_at", "")
        if deleted or row.get("epsg"):
            now = when(deleted, row.get("labelled_at"))
            there = held.get(key) or gone.get(key)
            if there and when(there.get("deleted_at"), there.get("labelled_at")) > now:
                return
        held.pop(key, None) if deleted else gone.pop(key, None)
        if deleted:
            gone[key] = {**row, "deleted_at": deleted}
        else:
            held[key] = row

    @staticmethod
    def write(path: Path, text: str) -> None:
        try:
            write_atomic(path, text)
        except PermissionError as err:
            raise Problem(f"could not write {path.name}. Close it if it is open in Excel") from err

    def check(self, incoming: list[dict]) -> list[str]:
        """Marks on areas looked over, with or without a label in them."""
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        with self.lock:
            for campaign in {str(r["campaign"]) for r in incoming}:
                path = self.checked_path(campaign)
                held = {(r["patch"], r["expert_id"]): r for r in self.rows(campaign, path)}
                for r in incoming:
                    if r["campaign"] != campaign:
                        continue
                    key = (str(r["patch"]), str(r["expert_id"]))
                    there = held.get(key)
                    if there and when(there.get("cleared_at"), there.get("checked_at")) \
                            > when(r.get("cleared_at"), r.get("checked_at")):
                        continue
                    held[key] = {**r, "received_at": now}
                self.write(path, self.table(CHECKED_COLUMNS, list(held.values())))
        return [str(r["patch"]) for r in incoming]


# ---------------------------------------------------------------------------
# points
# ---------------------------------------------------------------------------
def add_points(name: str, text: str, config: Config, *, per_batch: int = 100,
               split: bool = False, double_frac: float = 0.1,
               replace: bool = False, outdir: Path | None = None) -> dict:
    """Cut a points file into batches for the configured campaign."""
    outdir = outdir or BATCHES
    campaign = config.campaign
    if not campaign:
        raise Problem("save the setup first: the campaign has no name yet")
    suffix = Path(name).suffix.lower()
    if suffix not in (".csv", ".tsv", ".json", ".geojson"):
        raise Problem("use a .csv, .tsv or .geojson file. For Parquet, see "
                      "`plotcall batches`")
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / f"points{suffix}"
        path.write_text(text, encoding="utf-8")
        try:
            frame = batches.load_candidates(path)
            batches.check_points(frame)
        except (ValueError, KeyError, TypeError, IndexError) as err:
            raise Problem(f"{name}: {err}") from err
    if frame.empty:
        raise Problem(f"{name}: no points with coordinates")
    # Numbered per upload, so a second file never overwrites batches that
    # already have labels against them.
    stem = slug(campaign)
    used = [int(m.group(1)) for p in outdir.glob(f"{stem}-r*.json")
            if (m := re.match(re.escape(stem) + r"-r(\d+)-\d+\.json$", p.name))]
    prefix = f"{stem}-r{max(used, default=0) + 1}-"
    if "id" not in frame.columns:
        frame = frame.reset_index(drop=True)
        frame["id"] = [f"{prefix}{i + 1:05d}" for i in range(len(frame))]
    experts = config.expert_ids() if split else None
    if split and len(experts) < 2:
        raise Problem("to share points out, list at least two people in the setup")
    entries = batches.write_batches(
        frame, campaign=campaign, channel=None, size=per_batch, prefix=prefix,
        outdir=outdir, instructions=None, experts=experts, double_frac=double_frac)
    if replace:
        index = outdir / "index.json"
        listed = json.loads(index.read_text(encoding="utf-8"))["batches"] if index.exists() else []
        write_atomic(index, json.dumps(
            {"batches": [b for b in listed if b.get("campaign") != campaign]}, indent=1))
    batches.write_manifest(entries, outdir, merge=True)
    return {"points": len(frame), "batches": len(entries), "first": entries[0]["file"]}


# ---------------------------------------------------------------------------
# Earth Engine
# ---------------------------------------------------------------------------
class EarthEngine:
    """A short-lived token from this computer's own `earthengine authenticate`."""

    def __init__(self, config: Config):
        self.config = config
        self.lock = threading.Lock()
        self.credentials = None

    def token(self) -> dict:
        try:
            import ee
            from google.auth.transport.requests import Request
            from google.oauth2.credentials import Credentials
        except ImportError:
            return self.missing("the Earth Engine package is not installed. Start with: "
                                "uv run --extra bake plotcall")
        with self.lock:
            try:
                if self.credentials is None:
                    held = ee.data.get_persistent_credentials()
                    if getattr(held, "refresh_token", None):
                        # The stored login also covers Drive and Cloud. The page
                        # needs Earth Engine, so that is all it is given.
                        project = held.quota_project_id
                        held = Credentials(None, refresh_token=held.refresh_token,
                                           client_id=held.client_id,
                                           client_secret=held.client_secret,
                                           token_uri=held.token_uri,
                                           scopes=[EE_SCOPE], quota_project_id=project)
                    self.credentials = held
                creds = self.credentials
                left = self.seconds_left(creds)
                if not creds.token or left < 600:
                    creds.refresh(Request())
                    left = self.seconds_left(creds)
            except Exception as err:           # noqa: BLE001 -- many libraries, one message
                self.credentials = None
                why = str(err)
                if "Please authorize" in why or "invalid_grant" in why:
                    return self.missing("this computer's Earth Engine login is missing or has "
                                        "expired. In a terminal, run: earthengine authenticate")
                return self.missing((why.strip().splitlines() or [type(err).__name__])[0])
        project = self.config.get("earth_engine", "project") or creds.quota_project_id or ""
        if not project:
            return self.missing("no Cloud project is set. Put it in the setup under Earth "
                                "Engine, or run: earthengine set_project YOUR-PROJECT")
        return {"ok": True, "configured": True, "access_token": creds.token,
                "expires_in": max(60, int(left) - 300), "project": project}

    @staticmethod
    def seconds_left(creds) -> float:
        if creds.expiry is None:
            return 0
        return (creds.expiry - datetime.now(timezone.utc).replace(tzinfo=None)).total_seconds()

    @staticmethod
    def missing(why: str) -> dict:
        return {"ok": False, "configured": False, "error": why}


# ---------------------------------------------------------------------------
# campaign files, for labellers on other computers
# ---------------------------------------------------------------------------
def file_id(campaign: str, folder: Path) -> str:
    """The same for every file made for this campaign here, so a labeller who
    opens a newer one finds the labels they already made."""
    path = folder / f"{slug(campaign)}.id"
    if not path.exists():
        folder.mkdir(parents=True, exist_ok=True)
        write_atomic(path, secrets.token_hex(8))
    return path.read_text(encoding="utf-8").strip()


def campaign_file(config: Config, labels_dir: Path, outdir: Path | None = None) -> dict:
    """Settings, points and assignments as one file. See app/js/campaign_file.js."""
    outdir = outdir or BATCHES
    campaign = config.campaign
    if not campaign:
        raise Problem("save the setup first: the campaign has no name yet")
    index = outdir / "index.json"
    listed = json.loads(index.read_text(encoding="utf-8"))["batches"] if index.exists() else []
    held, warnings = [], []
    for entry in listed:
        path = outdir / str(entry.get("file"))
        if entry.get("campaign") != campaign or not path.is_file():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        # Baked images are separate files beside the batch and cannot travel in
        # it. Without these keys the app reads the same evidence live.
        if any(data.pop(k, None) for k in ("chips", "dense")):
            warnings.append(f"{entry['batch_id']}: prepared images are not included, so "
                            "they load from Earth Engine instead")
        held.append({**entry, "data": data})
    if not held and not config.on_map:
        raise Problem("add your points first")
    model = config.get("model_map", "url").strip()
    if model and config.on_map and not model.startswith("https://"):
        warnings.append("The model\u2019s map is on this computer, so labellers will not see it. "
                        "Send them the file: they can open it themselves")
    if held and len(config.expert_ids()) > 1 and not any(b.get("assigned") for b in held):
        warnings.append("Every interpreter labels all the points. To split them, add the "
                        "points again with \u201cShare them out between interpreters\u201d ticked")
    layers = config.read().get("layers")
    for layer in layers if isinstance(layers, list) else []:
        url = str(layer.get("url") or "") if isinstance(layer, dict) else ""
        if url and not re.match(r"https://", url):
            warnings.append(f"The map \u201c{layer.get('name')}\u201d is on this computer, "
                            "so labellers will not see it")
    text = config.path.read_text(encoding="utf-8")
    contents = json.dumps([text, held], sort_keys=True).encode()
    return {"warnings": warnings, "collects": bool(config.get("backend", "sheet_url")),
            "name": f"{slug(campaign)}.plotcall.json",
            "file": {"plotcall_file": 1, "id": file_id(campaign, labels_dir),
                     "version": hashlib.sha256(contents).hexdigest()[:8],
                     "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                     "yaml": text, "batches": held}}


def collect(files: list[dict], campaign: str, labels: Labels) -> dict:
    """Exports sent back by labellers, into this campaign's own file. The newest
    version of a label wins, so the same export can be added twice."""
    rows = []
    for f in files:
        read = list(csv.DictReader(io.StringIO(f["text"].lstrip("\ufeff"))))
        if not read or not set(KEY) <= set(read[0]):
            raise Problem(f"{f['name']} is not a label export from PlotCall")
        other = {r["campaign"] for r in read} - {campaign}
        if other:
            raise Problem(f"{f['name']} holds labels for \u201c{sorted(other)[0]}\u201d, "
                          f"not \u201c{campaign}\u201d")
        rows += [{k: v for k, v in r.items() if k} for r in read]
    held = {tuple(r.get(k) or "" for k in KEY): r for r in labels.rows(campaign)}
    newest: dict[tuple, dict] = {}
    for r in rows:
        key = tuple(r.get(k) or "" for k in KEY)
        now = newest.get(key) or held.get(key)
        if now is None or when(r.get("labelled_at")) > when(now.get("labelled_at")):
            newest[key] = r
    if newest:
        labels.add(list(newest.values()))
    return {"read": len(rows), "added": sum(k not in held for k in newest),
            "updated": sum(k in held for k in newest),
            "people": sorted({r["expert_id"] for r in rows})}


# ---------------------------------------------------------------------------
# the server
# ---------------------------------------------------------------------------
class Handler(SimpleHTTPRequestHandler):
    config: Config
    labels: Labels
    earth_engine: EarthEngine
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP), **kwargs)

    def log_message(self, format, *args):      # noqa: A002 -- the base class's name
        pass

    def allowed(self) -> bool:
        """Only a page this server served may use it.

        Any website open in the same browser can send requests to localhost. The
        Host check stops one that has pointed its own name here; the Origin check
        stops one that simply posts."""
        names = {f"{h}:{self.server.server_port}" for h in ("localhost", "127.0.0.1")}
        origin = self.headers.get("Origin")
        ok = (self.headers.get("Host") in names
              and (origin is None or origin in {f"http://{n}" for n in names})
              # A <script> or <img> on another site sends no Origin, but does
              # send this. A link from another page to the app is let through.
              and (self.headers.get("Sec-Fetch-Site") in (None, "same-origin", "none")
                   or (self.headers.get("Sec-Fetch-Mode") == "navigate"
                       and not self.path.startswith("/api/"))))
        if not ok:
            self.close_connection = True
            self.send_error(403, "PlotCall answers only its own pages")
        return ok

    def reply(self, body: str | bytes, kind: str = "application/json", status: int = 200):
        data = body.encode() if isinstance(body, str) else body
        self.send_response(status)
        self.send_header("Content-Type", f"{kind}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def reply_json(self, obj, status: int = 200):
        self.reply(json.dumps(obj), status=status)

    def end_headers(self):
        # Edit, reload, see it: a cached config is the confusing failure here.
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "frame-ancestors 'self'")
        super().end_headers()

    def translate_path(self, path):
        """A campaign's own batches are beside its settings, which for an
        installed copy is not the folder the app is in."""
        found = Path(super().translate_path(path))
        if not IN_CHECKOUT and found.is_relative_to(APP / "batches"):
            own = BATCHES / found.relative_to(APP / "batches")
            return str(own)
        return str(found)

    # -- reading ------------------------------------------------------------
    def do_HEAD(self):
        if self.allowed():
            super().do_HEAD()

    def do_GET(self):
        if not self.allowed():
            return
        url = urlparse(self.path)
        query = dict(parse_qsl(url.query))
        route = {"/config.js": self.get_config_js, "/plotcall.yaml": self.get_yaml,
                 "/api/share": self.get_share,
                 "/api/status": self.get_status, "/api/labels": self.get_labels}.get(url.path)
        if route:
            route(query)
        elif url.path == "/api/example":
            self.get_example(query.get("name", ""))
        elif self.headers.get("Range"):
            self.get_range(unquote(url.path))
        else:
            super().do_GET()

    def get_config_js(self, query):
        """The committed file, plus where this server keeps labels and tokens.

        A backend named in plotcall.yaml is left alone: config.js wins over the
        YAML, so naming ours would silently divert labels meant for the Sheet."""
        local = {"localServer": True}
        if not self.config.get("backend", "sheet_url"):
            local["sheetUrl"] = "api/labels"
            local["labelsFile"] = str(self.labels.path(self.config.campaign or "campaign"))
        if (self.config.get("earth_engine", "auth") or "auto") in ("auto", "service") \
                and not self.config.get("earth_engine", "token_url") \
                and not self.config.get("backend", "sheet_url"):
            local["eeTokenUrl"] = "api/labels"
        body = (APP / "config.js").read_text(encoding="utf-8")
        self.reply(f"{body}\nwindow.LABEL_APP_CONFIG = Object.assign({json.dumps(local)}, "
                   "window.LABEL_APP_CONFIG);\n", "application/javascript")

    def get_yaml(self, query):
        if not self.config.path.exists():
            self.reply("", "text/plain", 404)
        else:
            self.reply(self.config.path.read_bytes(), "text/yaml")

    def get_status(self, query):
        campaign = self.config.campaign
        ee = self.earth_engine.token() if query.get("ee") else {}
        examples = sorted(p.stem for p in (EXAMPLES).glob("*.yaml"))
        self.reply_json({
            "local": True, "campaign": campaign, "config": str(self.config.path),
            "labels": len(self.labels.rows(campaign)) if campaign else 0,
            "labels_file": str(self.labels.path(campaign)) if campaign else "",
            "examples": examples,
            "earth_engine": {"ok": bool(ee.get("ok")), "project": ee.get("project", ""),
                             "error": ee.get("error", "")}})

    def get_share(self, query):
        try:
            self.reply_json({"ok": True, **campaign_file(self.config, self.labels.folder)})
        except Problem as err:
            self.reply_json({"ok": False, "error": str(err)})

    def get_example(self, name):
        path = EXAMPLES / f"{name}.yaml"
        if not re.fullmatch(r"[a-z0-9-]+", name) or not path.exists():
            self.reply_json({"ok": False, "error": "no such example"}, 404)
        else:
            self.reply(path.read_bytes(), "text/yaml")

    def get_labels(self, query):
        action = query.get("action", "ping")
        if action == "ping":
            return self.reply_json({"ok": True, "service": "plotcall-local",
                                    "key": list(KEY), "dynamic_columns": True,
                                    "map_labels": True, "audit_columns": True,
                                    "token_required": False})
        if action == "ee_token":
            return self.reply_json(self.earth_engine.token())
        # config.js can name another campaign than the YAML, and labels are filed
        # under the name the page used.
        campaign = query.get("campaign") or self.config.campaign
        rows = self.labels.rows(campaign) if campaign else []
        here = [r for r in rows if not query.get("batch") or r.get("batch_id") == query["batch"]]
        if action == "mine":
            who, answer = query.get("expert", ""), {}
            if query.get("batch") == "map" and campaign:
                here += self.labels.rows(campaign, self.labels.deleted_path(campaign))
                answer["checked"] = [r for r in self.labels.rows(
                    campaign, self.labels.checked_path(campaign)) if r.get("expert_id") == who]
            return self.reply_json({"ok": True, **answer, "rows": [
                r for r in here if r.get("expert_id") == who]})
        if action == "labelled":
            # WHO holds a point, never what they said: see Code.gs.
            return self.reply_json({"ok": True, "labelled": [
                {"point_id": r.get("point_id"), "expert_id": r.get("expert_id")} for r in here]})
        if action == "export":
            return self.reply(self.labels.text(rows), "text/csv")
        self.reply_json({"ok": False, "error": f"unknown action {action}"})

    def get_range(self, url_path):
        """Part of a file. `http.server` cannot, and a cloud-optimised GeoTIFF is
        read a piece at a time."""
        path = Path(self.translate_path(url_path))
        match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers["Range"].strip())
        if not path.is_file() or not match:
            return super().do_GET()
        size = path.stat().st_size
        start = int(match.group(1))
        end = min(int(match.group(2) or size - 1), size - 1)
        if start >= size or end < start:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            return self.end_headers()
        with path.open("rb") as f:
            f.seek(start)
            data = f.read(end - start + 1)
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    # -- writing ------------------------------------------------------------
    def do_POST(self):
        if not self.allowed():
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            self.close_connection = True
            return self.reply_json({"ok": False, "error": "that file is too large"}, 413)
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw)
            path = urlparse(self.path).path
            if path == "/api/labels":
                save = self.labels.check if body.get("action") == "checked" else self.labels.add
                self.reply_json({"ok": True, "accepted": save(body.get("rows") or [])})
            elif path == "/api/config":
                self.config.save(body["yaml"])
                self.reply_json({"ok": True})
            elif path == "/api/collect":
                self.reply_json({"ok": True, **collect(body["files"], self.config.campaign,
                                                       self.labels)})
            elif path == "/api/points":
                self.reply_json({"ok": True, **add_points(
                    body["name"], body["text"], self.config,
                    per_batch=max(1, int(body.get("per_batch") or 100)),
                    split=bool(body.get("split")),
                    double_frac=float(body.get("double_frac") or 0),
                    replace=bool(body.get("replace")))})
            else:
                self.reply_json({"ok": False, "error": "unknown address"}, 404)
        except Problem as err:
            self.reply_json({"ok": False, "error": str(err)})
        except (KeyError, ValueError, AttributeError, TypeError) as err:
            self.reply_json({"ok": False, "error": f"could not read the request: {err}"}, 400)
        except OSError as err:
            self.reply_json({"ok": False, "error": f"could not write to disk: {err}"}, 500)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    #: Connections that may wait. The default, 5, is fewer than two tabs open at
    #: once, and Windows refuses the rest.
    request_queue_size = 64


def make_server(config_path: Path, port: int, labels_dir: Path) -> ThreadingHTTPServer:
    config = Config(config_path)
    handler = type("PlotCallHandler", (Handler,), {
        "config": config, "labels": Labels(labels_dir), "earth_engine": EarthEngine(config)})
    server = Server(("127.0.0.1", port), handler)
    return server


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", type=Path, default=CONFIG,
                        help="the campaign's plotcall.yaml (default: plotcall.yaml in app/, or in this folder when installed)")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--no-browser", action="store_true", help="do not open a browser")
    args = parser.parse_args()
    if not args.config.exists() and args.config != CONFIG:
        parser.error(f"{args.config} does not exist")

    if not IN_CHECKOUT and args.config == CONFIG and not CONFIG.exists():
        shutil.copyfile(APP / "plotcall.yaml", CONFIG)
    try:
        server = make_server(args.config.resolve(), args.port, project_data_dir("labels"))
    except OSError as err:
        raise SystemExit(f"Port {args.port} is in use ({err.strerror}). "
                         f"Try: --port {args.port + 10}") from err
    home = f"http://localhost:{args.port}"
    print(f"PlotCall is running. Press Ctrl+C to stop.\n\n"
          f"  Set up     {home}/setup.html\n"
          f"  Label      {home}/label_app.html\n"
          f"  Settings   {args.config}\n"
          f"  Labels     {project_data_dir('labels')}\n", flush=True)
    if not args.no_browser:
        webbrowser.open(f"{home}/setup.html")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped. Your labels are saved.")


if __name__ == "__main__":
    main()
