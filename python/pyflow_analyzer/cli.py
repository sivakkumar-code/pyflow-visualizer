"""Command line for the analyzer. The extension runs it as `python -m pyflow_analyzer ...` with the user's Python.

Every answer is one JSON document on stdout, encoded as UTF-8, so the extension can always parse it:
- success: the result, exit code 0
- failure: {"schema": "pyflow.error/1", "error": {"kind": ..., "message": ..., "line": ..., "column": ...}}, exit 1
"""

import argparse
import json
import platform
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from pyflow_analyzer import __version__
from pyflow_analyzer.filemap import FileMap, analyze_source
from pyflow_analyzer.flowchart import FileFlowcharts, analyze_flowcharts

ERROR_SCHEMA = "pyflow.error/1"
ANALYSIS_SCHEMA = "pyflow.analysis/1"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pyflow_analyzer", description="Describe a Python file's structure as JSON. Never runs the file."
    )
    # python -m pyflow_analyzer --version
    parser.add_argument(
        "--version", action="store_true", help="print the analyzer and Python versions as JSON (the extension's probe)"
    )
    commands = parser.add_subparsers(dest="command")

    # python -m pyflow_analyzer filemap src/agentshield/gateway/server.py
    filemap = commands.add_parser("filemap", help="imports, classes, functions and calls of one file, as JSON")
    filemap.add_argument("path", type=Path, help="the Python file to read")

    # python -m pyflow_analyzer flowchart src/agentshield/gateway/server.py
    flowchart = commands.add_parser("flowchart", help="the control flow of every function in one file, as JSON")
    flowchart.add_argument("path", type=Path, help="the Python file to read")

    # python -m pyflow_analyzer analyze src/agentshield/gateway/server.py
    analyze = commands.add_parser(
        "analyze", help="the file map and the flowcharts together, from one read of the file (what the extension uses)"
    )
    analyze.add_argument("path", type=Path, help="the Python file to read")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Run the analyzer. Returns the process exit code."""
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.version:
        # JSON, not text: the extension reads this to check that the selected Python can run the analyzer.
        _print({"analyzer": __version__, "python": platform.python_version()})
        return 0
    if args.command == "filemap":
        return _analyze(args.path, analyze_source)
    if args.command == "flowchart":
        return _analyze(args.path, analyze_flowcharts)
    if args.command == "analyze":
        return _analyze(args.path, analyze_both)
    parser.print_usage()
    return 2


class _Result(Protocol):
    def to_json(self) -> dict[str, Any]: ...


@dataclass(frozen=True)
class Analysis:
    """Both views of one file, from the same bytes: they can't disagree because the file changed in between."""

    file_map: FileMap
    flowcharts: FileFlowcharts

    def to_json(self) -> dict[str, Any]:
        return {
            "schema": ANALYSIS_SCHEMA,
            "analyzer": __version__,
            "filemap": self.file_map.to_json(),
            "flowcharts": self.flowcharts.to_json(),
        }


def analyze_both(source: bytes, path: str) -> Analysis:
    return Analysis(file_map=analyze_source(source, path), flowcharts=analyze_flowcharts(source, path))


def _analyze(path: Path, analyze: Callable[[bytes, str], _Result]) -> int:
    """Read `path`, run one analysis on it, print the result or the error."""
    try:
        source = path.read_bytes()  # bytes: Python itself then honours a `# -*- coding: ... -*-` line
    except OSError as error:
        return _error("read", f"cannot read {path}: {error.strerror or error}")
    try:
        result = analyze(source, str(path))
    except SyntaxError as error:
        return _error("syntax", error.msg, line=error.lineno, column=error.offset)
    # Null bytes in the source: ValueError on Python 3.10/3.11, SyntaxError from 3.12. Only the 3.10 CI job reaches
    # this branch, so it's left out of coverage on newer Pythons.
    except ValueError as error:  # pragma: no cover
        return _error("syntax", str(error))
    _print(result.to_json())
    return 0


def _error(kind: str, message: str, *, line: int | None = None, column: int | None = None) -> int:
    _print({"schema": ERROR_SCHEMA, "error": {"kind": kind, "message": message, "line": line, "column": column}})
    return 1


def _print(document: dict[str, Any]) -> None:
    # Always UTF-8, whatever the console's encoding: the extension runs Python with -E (so PYTHONIOENCODING is
    # ignored), and on Windows the default could be cp1252, which can't print every name or docstring.
    sys.stdout.buffer.write((json.dumps(document, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.flush()
