"""PlotCall: blind, pixel-exact visual interpretation of land cover.

The functions here are the parts of the workflow that do not need the browser:

>>> import plotcall
>>> plotcall.cell(10.75, 59.91)["epsg"]
32632

`cell` names the pixel a point falls in, `to_points` and `assign` prepare what
readers are given, and `read_labels`, `agreement` and `yield_by_channel` read
what they returned. The `plotcall` command runs the app; see `plotcall --help`.
"""
from __future__ import annotations

from importlib.metadata import PackageNotFoundError, version

from .build_label_batches import assign, load_candidates, to_points
from .label_cell import cell, utm_epsg
from .label_rounds import (agreement, dedupe, fill_calls, read_labels,
                           split_audit, split_calibration, usable,
                           yield_by_channel)

try:
    __version__ = version("plotcall")
except PackageNotFoundError:                  # a checkout nobody installed
    __version__ = "0+unknown"

__all__ = ["agreement", "assign", "cell", "dedupe", "fill_calls",
           "load_candidates", "read_labels", "split_audit",
           "split_calibration", "to_points", "usable", "utm_epsg",
           "yield_by_channel"]
