"""Golden files: the analyzer's full output for each fixture, saved in tests/fixtures/expected/.

Any change to the output shows up as a diff here, on every Python version CI runs (3.10 and 3.14), so a change in
how a Python version parses or prints code can't slip through unnoticed.

After an intended change to the output, regenerate the files and review the diff before committing:

    UPDATE_GOLDEN=1 .venv/bin/pytest tests/python/test_golden.py
"""

import json
import os
from pathlib import Path

import pytest

from pyflow_analyzer.filemap import analyze_source

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests" / "fixtures"
EXPECTED = FIXTURES / "expected"


@pytest.mark.parametrize("fixture", sorted(p.name for p in FIXTURES.glob("*.py")))
def test_filemap_matches_the_golden_file(fixture: str) -> None:
    relative = f"tests/fixtures/{fixture}"  # a relative path, so the files don't depend on where the repo lives
    actual = analyze_source((FIXTURES / fixture).read_bytes(), relative).to_json()
    actual["analyzer"] = "<version>"  # a version bump alone shouldn't rewrite every golden file
    golden = EXPECTED / f"{Path(fixture).stem}.filemap.json"
    if os.environ.get("UPDATE_GOLDEN") == "1":
        EXPECTED.mkdir(exist_ok=True)
        golden.write_text(json.dumps(actual, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    assert actual == json.loads(golden.read_text(encoding="utf-8"))
