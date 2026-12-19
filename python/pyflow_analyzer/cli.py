"""Command line for the analyzer. The extension runs it as `python -m pyflow_analyzer ...` with the user's Python.

python -m pyflow_analyzer --version       prints the analyzer version and the Python running it, as JSON
"""

import argparse
import json
import platform
from collections.abc import Sequence

from pyflow_analyzer import __version__


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pyflow_analyzer", description="Describe a Python file's structure as JSON. Never runs the file."
    )
    # python -m pyflow_analyzer --version
    parser.add_argument(
        "--version", action="store_true", help="print the analyzer and Python versions as JSON (the extension's probe)"
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Run the analyzer. Returns the process exit code."""
    args = build_parser().parse_args(argv)
    if args.version:
        # JSON, not text: the extension reads this to check that the selected Python can run the analyzer.
        print(json.dumps({"analyzer": __version__, "python": platform.python_version()}))
        return 0
    build_parser().print_usage()
    return 2
