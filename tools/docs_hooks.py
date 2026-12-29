"""What the documentation site needs beyond plain Markdown.

The pages in docs/ are also read on GitHub, so they link to files outside docs/ in
the ordinary way. Here such links become GitHub addresses. Two comments are filled in:

    <!-- include: CHANGELOG.md -->    a file from the top of the repository
    <!-- help: rounds -->             the --help of a `plotcall` command
"""
from __future__ import annotations

import os
import posixpath
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GITHUB = "https://github.com/Geethen/PlotCall/"
LINK = re.compile(r"(\]\()([^)\s]+)(\))")


def help_text(command: str) -> str:
    env = {**os.environ, "COLUMNS": "80", "PYTHONPATH": str(ROOT / "src")}
    done = subprocess.run([sys.executable, "-m", "plotcall", command, "--help"], env=env,
                          cwd=ROOT, capture_output=True, encoding="utf-8", check=True)
    # Defaults hold this computer's folders.
    text = re.sub(re.escape(str(ROOT)) + r"[/\\]?\s*", "", done.stdout)
    return f"```text\n{text.rstrip()}\n```"


def relink(text: str, folder: str, page_folder: str) -> str:
    """Links in `text`, written relative to `folder`, for a page in `page_folder`.
    Both folders are given from the top of the repository."""
    def one(match: re.Match) -> str:
        target, _, anchor = match[2].partition("#")
        if not target or re.match(r"[a-z]+:", target):
            return match[0]
        path = posixpath.normpath(posixpath.join(folder, target))
        if not (ROOT / path).exists():
            raise SystemExit(f"{folder or '.'}: no such file: {match[2]}")
        site = {"CHANGELOG.md": "docs/changelog.md", "CONTRIBUTING.md": "docs/contributing.md"}
        path = site.get(path, path)
        if path.startswith("docs/"):
            new = posixpath.relpath(path, page_folder)
        else:
            new = GITHUB + ("tree" if (ROOT / path).is_dir() else "blob") + "/main/" + path
        return match[1] + new + ("#" + anchor if anchor else "") + match[3]
    return LINK.sub(one, text)


def on_page_markdown(markdown: str, page, **_) -> str:
    folder = posixpath.dirname("docs/" + page.file.src_uri)
    # The way back, for readers on GitHub. The site has a menu.
    markdown = re.sub(r"^Back to the \[README\].*$", "", markdown, flags=re.M)
    markdown = relink(markdown, folder, folder)
    markdown = re.sub(r"<!-- include: (\S+) -->", lambda m: relink(
        (ROOT / m[1]).read_text(encoding="utf-8"), "", folder), markdown)
    return re.sub(r"<!-- help: (\S+) -->", lambda m: help_text(m[1]), markdown)
