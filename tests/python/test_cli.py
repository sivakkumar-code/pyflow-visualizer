import json
import os
import platform
import subprocess
import sys
from pathlib import Path

import pytest

from pyflow_analyzer import __version__
from pyflow_analyzer.cli import main

PYTHON_DIR = Path(__file__).resolve().parents[2] / "python"


def test_version_is_json_with_analyzer_and_python(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--version"]) == 0
    assert json.loads(capsys.readouterr().out) == {"analyzer": __version__, "python": platform.python_version()}


def test_no_arguments_prints_usage_and_exits_2(capsys: pytest.CaptureFixture[str]) -> None:
    assert main([]) == 2
    assert capsys.readouterr().out.startswith("usage: pyflow_analyzer")


def test_runs_as_a_module_from_the_python_folder_without_installing() -> None:
    """How the extension will run it: PYTHONPATH pointing at the shipped python/ folder, nothing pip-installed."""
    env = {**os.environ, "PYTHONPATH": str(PYTHON_DIR)}
    result = subprocess.run(
        [sys.executable, "-m", "pyflow_analyzer", "--version"],
        capture_output=True,
        text=True,
        check=False,
        env=env,
        cwd=PYTHON_DIR.parent,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["analyzer"] == __version__
