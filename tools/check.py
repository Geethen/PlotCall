"""Every check CI makes, in one command.

    uv run python tools/check.py          about 3 minutes: everything but the browser tests
    uv run python tools/check.py --all    adds the browser tests (Chromium)
    uv run python tools/check.py --static only the checks that run no tests

Prints each check and stops at the first that fails. Node is needed. After a
change in mapper/, also build it as mapper/README.md says.
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BROWSER_TESTS = ["tests/test_label_app.py", "tests/test_map_mode.py",
                 "tests/test_configured_app.py"]


def run(title: str, *command: str) -> None:
    print(f"\n== {title}", flush=True)
    if subprocess.run(command, cwd=ROOT).returncode:
        raise SystemExit(f"FAILED: {title}")


def files(*patterns: str) -> list[str]:
    return [p.relative_to(ROOT).as_posix() for pattern in patterns
            for p in sorted(ROOT.glob(pattern))]


def no_inline_handlers() -> None:
    """Inline handlers need every function to be global and rule out a strict
    content security policy. Use a data-act entry, or wire it in JS."""
    print("\n== No inline event handlers", flush=True)
    found = [f"app/label_app.html:{n}: {line.strip()[:100]}" for n, line in enumerate(
        (ROOT / "app/label_app.html").read_text(encoding="utf-8").splitlines(), 1)
        if re.search(r'\son(click|change|input|load|error|submit|mouse[a-z]+)="', line)]
    if found:
        raise SystemExit("FAILED: inline event handler\n" + "\n".join(found))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--all", action="store_true", help="add the browser tests")
    parser.add_argument("--static", action="store_true", help="run no tests")
    args = parser.parse_args()

    for script in files("app/js/*.js", "app/config.js"):
        run(f"Syntax of {script}", "node", "--check", script)
    run("Configurations", "node", "tools/check_config.js",
        *files("app/plotcall.yaml", "examples/*.yaml", "app/demo/*.yaml"))
    run("Third-party licence list", "node", "tools/third_party_licenses.mjs", "--check")
    no_inline_handlers()
    if not args.static:
        skip = [] if args.all else [f"--ignore={t}" for t in BROWSER_TESTS]
        run("Tests", sys.executable, "-m", "pytest", "-q", "--tb=short", "-rs", *skip)
    print("\nAll checks passed.")


if __name__ == "__main__":
    main()
