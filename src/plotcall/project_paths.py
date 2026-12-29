"""Where things are: the app, the campaign being worked on, and derived tables.

In a checkout of the repository the campaign is `app/` itself, because that folder
is what gets published. Installed as a package, the app is read-only, and the
campaign is the folder the command was run in.
"""
from __future__ import annotations

import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
_CHECKOUT = HERE.parents[1]
#: Whether this is the repository rather than an installed copy.
IN_CHECKOUT = (_CHECKOUT / "app" / "label_app.html").is_file()

#: The static website, and the campaigns to copy from.
APP = _CHECKOUT / "app" if IN_CHECKOUT else HERE / "_app"
EXAMPLES = _CHECKOUT / "examples" if IN_CHECKOUT else HERE / "_examples"
DEMO_POINTS = (_CHECKOUT / "demo" if IN_CHECKOUT else HERE / "_demo") / "demo_points.csv"
#: Holds this campaign's `plotcall.yaml` and `batches/`.
CAMPAIGN = APP if IN_CHECKOUT else Path.cwd()
CONFIG = CAMPAIGN / "plotcall.yaml"
BATCHES = CAMPAIGN / "batches"
REPO_ROOT = _CHECKOUT if IN_CHECKOUT else CAMPAIGN


def project_data_dir(*parts: str) -> Path:
    """Where derived tables live. ``PLOTCALL_DATA`` moves it elsewhere."""
    root = os.environ.get("PLOTCALL_DATA")
    base = Path(root) if root else REPO_ROOT / "data"
    return base.joinpath(*parts)
