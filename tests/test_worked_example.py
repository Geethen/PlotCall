"""The worked example gives what its guide says, run as the guide runs it."""
import json
import re
import shlex
from pathlib import Path

import pytest

from plotcall import cli

ROOT = Path(__file__).resolve().parents[1]
GUIDE = (ROOT / "docs/guides/worked-example.md").read_text(encoding="utf-8")


def commands():
    blocks = re.findall(r"```bash\n(.*?)```", GUIDE, re.S)
    return [shlex.split(b.replace("\\\n", " ")) for b in blocks]


def test_the_commands_give_the_expected_files(tmp_path, monkeypatch, capsys):
    monkeypatch.chdir(ROOT)
    prepare, report = commands()
    for command in (prepare, report):
        assert command[:3] == ["uv", "run", "plotcall"]
        capsys.readouterr()
        cli.main([a.replace("outputs/worked-example", tmp_path.as_posix())
                  for a in command[3:]])
    # The first line names the output file.
    printed = capsys.readouterr().out.split("\n", 1)[1]
    expected = (ROOT / "examples/worked-example/expected_report.txt").read_text(encoding="utf-8")
    assert printed.split() == expected.split()

    points = json.loads((tmp_path / "w001.json").read_text(encoding="utf-8"))["points"]
    assert len(points) == 12
    assert all(p["required_readers"] and set(p["required_readers"]) == {"ann", "ben"}
               for p in points)
    assert all("model_class" in p["meta_after"] and not p["meta"] for p in points)


def test_the_python_code_gives_the_same(monkeypatch):
    monkeypatch.chdir(ROOT)
    code = re.search(r"```python\n(.*?)```", GUIDE, re.S).group(1)
    names = {}
    exec(code, names)
    assert (names["points"], names["rate"]) == (12, 0.75)
    rate = names["plotcall"].yield_by_channel(names["labels"])["Nature -> Built-up"]
    assert rate["random"] == pytest.approx(1 / 6)
    assert rate["uncertainty"] == pytest.approx(0.5)
