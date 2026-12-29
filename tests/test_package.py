"""The package: its public functions, its command, and where it looks for files."""
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

import plotcall
from plotcall import build_batch_evidence, build_batch_wayback, cli, project_paths

ROOT = Path(__file__).resolve().parents[1]


def test_public_names_exist():
    for name in plotcall.__all__:
        assert callable(getattr(plotcall, name)), name


def test_files_are_where_the_code_looks():
    """`configured_years` falls back quietly when its file is missing, so a
    wrong path would show up as wrong years and nothing else."""
    assert project_paths.CONFIG.is_file()
    assert project_paths.DEMO_POINTS.is_file()
    assert build_batch_evidence.CONFIG == build_batch_wayback.CONFIG == project_paths.CONFIG


def test_configured_years_reads_the_campaign(tmp_path, monkeypatch):
    path = tmp_path / "plotcall.yaml"
    path.write_text("project: {campaign: mine}\nlabelling: {dates: [2019-06, 2022-06]}\n")
    monkeypatch.setattr(build_batch_evidence, "CONFIG", path)
    assert build_batch_evidence.configured_years("mine") == (2019, 2022)


@pytest.mark.parametrize("command", [c for c in cli.COMMANDS])
def test_every_command_has_help(command, monkeypatch, capsys):
    with pytest.raises(SystemExit) as stop:
        cli.main([command, "--help"])
    assert stop.value.code == 0
    assert f"plotcall {command}" in capsys.readouterr().out


def test_unknown_command_is_refused():
    with pytest.raises(SystemExit, match="no command 'lables'"):
        cli.main(["lables"])


def test_installed_copy(tmp_path):
    """Run by CI against the built wheel (PLOTCALL_WHEEL_PYTHON): the app is
    served from the package, and everything written lands in the working folder."""
    python = os.environ.get("PLOTCALL_WHEEL_PYTHON")
    if not python:
        pytest.skip("PLOTCALL_WHEEL_PYTHON does not name an environment with the wheel")
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PLOTCALL_DATA")}
    where = subprocess.run([python, "-c", "import plotcall; print(plotcall.__file__)"],
                           cwd=tmp_path, env=env, check=True, capture_output=True, encoding="utf-8")
    assert "site-packages" in where.stdout
    subprocess.run([python, "-m", "plotcall", "batches", "--placeholder"],
                   cwd=tmp_path, env=env, check=True, capture_output=True)
    listed = json.loads((tmp_path / "batches" / "index.json").read_text(encoding="utf-8"))["batches"]
    port = 8900 + os.getpid() % 90
    server = subprocess.Popen([python, "-m", "plotcall", "--no-browser", "--port", str(port)],
                              cwd=tmp_path, env=env)
    try:
        def get(path):
            return urllib.request.urlopen(f"http://localhost:{port}/{path}", timeout=5).read()
        for _ in range(50):
            try:
                status = json.loads(get("api/status"))
                break
            except OSError:
                time.sleep(0.2)
        assert status["examples"]
        assert b"<html" in get("label_app.html")
        assert json.loads(get("batches/index.json"))["batches"] == listed
        assert json.loads(get("batches/" + listed[0]["file"]))["points"]
        assert (tmp_path / "plotcall.yaml").is_file()
    finally:
        server.terminate()
        server.wait(10)
