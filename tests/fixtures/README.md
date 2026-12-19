# Test fixtures

Python files the analyzer is tested **on**. They are input data: never imported or run, and excluded from ruff and
mypy (they may use undefined names or odd style on purpose).

| File                            | What                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `agentshield_gateway_server.py` | an unchanged copy of `src/agentshield/gateway/server.py` from AgentShield (commit `e7c77d9`, MIT license)    |
| `agentshield_customers.py`      | an unchanged copy of `src/agentshield/samples/customers.py` from AgentShield (commit `e7c77d9`, MIT license) |
| `edge_cases.py`                 | hand-written: every way a call can be resolved or left unresolved; `# MARK:name` labels the lines tests use  |
| `expected/*.filemap.json`       | golden files: the analyzer's full output for each fixture (see `tests/python/test_golden.py`)                |

Keep the copies byte-identical: tests check real line numbers in them.

After an intended change to the analyzer's output, regenerate the golden files and review the diff:

```bash
UPDATE_GOLDEN=1 .venv/bin/pytest tests/python/test_golden.py
git diff tests/fixtures/expected/
```
