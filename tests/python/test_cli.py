import json
import os
import platform
import subprocess
import sys
from pathlib import Path
from typing import Any

import jsonschema
import pytest
from referencing import Registry, Resource

from pyflow_analyzer import __version__
from pyflow_analyzer.cli import main

ROOT = Path(__file__).resolve().parents[2]
PYTHON_DIR = ROOT / "python"
FILEMAP_SCHEMA = json.loads((ROOT / "schema" / "filemap-1.schema.json").read_text())
FLOWCHART_SCHEMA = json.loads((ROOT / "schema" / "flowchart-1.schema.json").read_text())
ERROR_SCHEMA = json.loads((ROOT / "schema" / "error-1.schema.json").read_text())
ANALYSIS_SCHEMA = json.loads((ROOT / "schema" / "analysis-1.schema.json").read_text())


def run_main(argv: list[str], capsys: pytest.CaptureFixture[str]) -> tuple[int, dict[str, object]]:
    code = main(argv)
    out = capsys.readouterr().out
    assert out.count("\n") == 1, "exactly one JSON document, on one line"
    return code, json.loads(out)


def test_version_is_json_with_analyzer_and_python(capsys: pytest.CaptureFixture[str]) -> None:
    assert run_main(["--version"], capsys) == (0, {"analyzer": __version__, "python": platform.python_version()})


def test_no_arguments_prints_usage_and_exits_2(capsys: pytest.CaptureFixture[str]) -> None:
    assert main([]) == 2
    assert capsys.readouterr().out.startswith("usage: pyflow_analyzer")


def test_filemap_prints_a_schema_valid_document(capsys: pytest.CaptureFixture[str]) -> None:
    code, document = run_main(["filemap", str(ROOT / "tests" / "fixtures" / "agentshield_gateway_server.py")], capsys)
    assert code == 0
    jsonschema.validate(document, FILEMAP_SCHEMA)


def test_flowchart_prints_a_schema_valid_document(capsys: pytest.CaptureFixture[str]) -> None:
    code, document = run_main(["flowchart", str(ROOT / "tests" / "fixtures" / "flow_cases.py")], capsys)
    assert code == 0
    jsonschema.validate(document, FLOWCHART_SCHEMA)


def test_analyze_prints_a_schema_valid_document(capsys: pytest.CaptureFixture[str]) -> None:
    code, document = run_main(["analyze", str(ROOT / "tests" / "fixtures" / "agentshield_gateway_server.py")], capsys)
    assert code == 0
    # analysis-1 refers to the other two schemas by file name: resolve them from schema/, never from the network
    registry: Registry[Any] = Registry().with_resources(
        (schema["$id"], Resource.from_contents(schema)) for schema in (FILEMAP_SCHEMA, FLOWCHART_SCHEMA)
    )
    jsonschema.Draft202012Validator(ANALYSIS_SCHEMA, registry=registry).validate(document)


@pytest.mark.parametrize("fixture", ["flow_cases.py", "edge_cases.py"])
def test_analyze_is_the_filemap_and_the_flowcharts_together(fixture: str, capsys: pytest.CaptureFixture[str]) -> None:
    path = str(ROOT / "tests" / "fixtures" / fixture)
    _, together = run_main(["analyze", path], capsys)
    _, file_map = run_main(["filemap", path], capsys)
    _, flowcharts = run_main(["flowchart", path], capsys)
    assert together == {
        "schema": "pyflow.analysis/1",
        "analyzer": __version__,
        "filemap": file_map,
        "flowcharts": flowcharts,
    }


def test_analyze_of_invalid_python_is_one_json_error(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    broken = tmp_path / "broken.py"
    broken.write_text("def broken(:\n")
    code, document = run_main(["analyze", str(broken)], capsys)
    assert code == 1
    jsonschema.validate(document, ERROR_SCHEMA)


def test_flowchart_of_invalid_python_is_a_json_error(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    broken = tmp_path / "broken.py"
    broken.write_text("def broken(:\n")
    code, document = run_main(["flowchart", str(broken)], capsys)
    assert code == 1
    jsonschema.validate(document, ERROR_SCHEMA)


def test_filemap_keeps_non_ascii_text_readable(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    source = tmp_path / "accents.py"
    source.write_text('def café():\n    """Prix: 5 €."""\n', encoding="utf-8")
    main(["filemap", str(source)])
    out = capsys.readouterr().out
    assert "café" in out
    assert "5 €" in out


def test_syntax_error_is_a_json_error_with_its_position(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    broken = tmp_path / "broken.py"
    broken.write_text("x = 1\ndef broken(:\n    pass\n")
    code, document = run_main(["filemap", str(broken)], capsys)
    assert code == 1
    jsonschema.validate(document, ERROR_SCHEMA)
    error = document["error"]
    assert isinstance(error, dict)
    assert (error["kind"], error["line"]) == ("syntax", 2)


def test_null_bytes_are_a_syntax_error(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """Python 3.12+ raises SyntaxError for this, older versions ValueError: the answer must be the same."""
    binary = tmp_path / "binary.py"
    binary.write_bytes(b"x = 1\x00\n")
    code, document = run_main(["filemap", str(binary)], capsys)
    assert code == 1
    jsonschema.validate(document, ERROR_SCHEMA)
    error = document["error"]
    assert isinstance(error, dict)
    assert error["kind"] == "syntax"


def test_missing_file_is_a_json_read_error(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code, document = run_main(["filemap", str(tmp_path / "nope.py")], capsys)
    assert code == 1
    jsonschema.validate(document, ERROR_SCHEMA)
    error = document["error"]
    assert isinstance(error, dict)
    assert error["kind"] == "read"
    assert "No such file or directory" in str(error["message"])


def test_runs_as_a_module_from_the_python_folder_without_installing() -> None:
    """How the extension will run it: PYTHONPATH pointing at the shipped python/ folder, nothing pip-installed."""
    env = {**os.environ, "PYTHONPATH": str(PYTHON_DIR)}
    result = subprocess.run(
        [sys.executable, "-m", "pyflow_analyzer", "filemap", str(ROOT / "tests" / "fixtures" / "edge_cases.py")],
        capture_output=True,
        text=True,
        check=False,
        env=env,
        cwd=ROOT,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["schema"] == "pyflow.filemap/1"
