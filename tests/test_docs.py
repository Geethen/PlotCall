"""The reference pages name what the code has."""
import re
from pathlib import Path

import pytest

import plotcall
from plotcall import cli, server

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"


def text(name):
    return (DOCS / name).read_text(encoding="utf-8")


def test_every_label_column_is_explained():
    rows = re.findall(r"^\| (`.+?) \| ", text("reference/label-columns.md"), re.M)
    explained = {c for row in rows for c in re.findall(r"`([^`]+)`", row)}
    stored = (set(server.COLUMNS) | set(server.AUDIT_COLUMNS) | set(server.CALIBRATION_COLUMNS))
    assert stored - explained == set()
    assert explained - stored == {"class_<date>"}


def test_every_flag_is_explained():
    core = (ROOT / "app/js/core.js").read_text(encoding="utf-8")
    block = core[core.index("const ALL_FLAGS"):core.index("const FLAGS")]
    flags = re.findall(r"label: '([^']+)',\s*k: '(\w)'", block)
    assert len(flags) == 6
    page = text("guides/label-points.md")
    for label, key in flags:
        assert f"**{label}** (**{key}**)" in page


def test_every_command_and_function_has_a_place():
    assert set(re.findall(r"<!-- help: (\w+) -->", text("reference/commands.md"))) == set(cli.COMMANDS)
    assert (set(re.findall(r"^::: plotcall\.(\w+)", text("reference/python.md"), re.M))
            == set(plotcall.__all__))


@pytest.mark.parametrize("page", sorted(
    p.relative_to(ROOT).as_posix() for p in [*ROOT.glob("*.md"), ROOT / "app/README.md",
                                             *DOCS.glob("*.md"), *DOCS.glob("guides/*.md"),
                                             *DOCS.glob("reference/*.md")]))
def test_links_between_files_work_on_github(page):
    path = ROOT / page
    for link in re.findall(r"\]\(([^)#\s]+)", path.read_text(encoding="utf-8")):
        if not re.match(r"[a-z]+:", link):
            assert (path.parent / link).exists(), link
