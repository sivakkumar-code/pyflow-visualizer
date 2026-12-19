"""The file map, tested on a hand-made file of edge cases and on two real files copied from AgentShield."""

import json
from pathlib import Path
from typing import Any

import jsonschema
import pytest

from pyflow_analyzer.filemap import MODULE, SCHEMA, Call, FileMap, Symbol, analyze_source

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests" / "fixtures"
FILEMAP_SCHEMA = json.loads((ROOT / "schema" / "filemap-1.schema.json").read_text())


def analyze(name: str) -> FileMap:
    path = FIXTURES / name
    return analyze_source(path.read_bytes(), str(path))


def line_of(name: str, marker: str) -> int:
    for number, text in enumerate((FIXTURES / name).read_text().splitlines(), start=1):
        if text.rstrip().endswith(f"# MARK:{marker}"):
            return number
    raise AssertionError(f"no MARK:{marker} in {name}")


def calls_at(result: FileMap, line: int) -> list[Call]:
    return [c for c in result.calls if c.line == line]


def symbol(result: FileMap, symbol_id: str) -> Symbol:
    matches = [s for s in result.symbols if s.id == symbol_id]
    assert len(matches) == 1, f"{symbol_id}: {len(matches)} symbols"
    return matches[0]


def resolution(result: FileMap, marker: str, callee: str) -> tuple[str, str, str | None, bool]:
    """(caller, kind, target, awaited) of the call to `callee` on the line marked `marker` in edge_cases.py."""
    on_line = calls_at(result, line_of("edge_cases.py", marker))
    matches = [c for c in on_line if c.callee == callee]
    assert len(matches) == 1, f"MARK:{marker} {callee}: calls on that line: {[c.callee for c in on_line]}"
    call = matches[0]
    return call.caller, call.kind, call.target, call.awaited


@pytest.fixture(scope="module")
def edge() -> FileMap:
    return analyze("edge_cases.py")


# ---------- the output contract ----------


@pytest.mark.parametrize("name", ["edge_cases.py", "agentshield_gateway_server.py", "agentshield_customers.py"])
def test_output_matches_the_json_schema(name: str) -> None:
    document: dict[str, Any] = analyze(name).to_json()
    jsonschema.validate(document, FILEMAP_SCHEMA)
    assert document["schema"] == SCHEMA


# ---------- how calls are resolved (edge_cases.py) ----------

EXPECTED = [
    # marker,                       callee,                      caller,                      kind,        target
    ("local", "helper", "uses_everything", "local", "helper"),
    ("parameter", "callback", "uses_everything", "unresolved", None),
    ("dotted-module", "os.path.join", "uses_everything", "import", "os.path.join"),
    ("aliased-module", "osp.exists", "uses_everything", "import", "os.path.exists"),
    ("aliased-module-2", "j.dumps", "uses_everything", "import", "json.dumps"),
    ("aliased-from", "OD", "uses_everything", "import", "collections.OrderedDict"),
    ("relative-module", "sibling.run", "uses_everything", "import", ".sibling.run"),
    ("relative-alias", "other", "uses_everything", "import", "..pkg.thing"),
    ("shadowed-builtin", "open", "uses_everything", "unresolved", None),
    ("builtin", "print", "uses_everything", "builtin", "print"),
    ("def-in-if", "conditional", "uses_everything", "local", "conditional"),
    ("defined-below", "later", "uses_everything", "local", "later"),
    ("lambda", "<lambda>", "uses_everything", "unresolved", None),
    ("lambda", "helper", "uses_everything", "local", "helper"),
    ("in-nested", "helper", "uses_everything.inner", "local", "helper"),
    ("nested-def", "inner", "uses_everything", "local", "uses_everything.inner"),
    ("attribute-on-parameter", "items.append", "uses_everything", "unresolved", None),
    ("class-decorator", "decorate", MODULE, "unresolved", None),
    ("class-body", "helper", "Thing", "local", "helper"),
    ("self-method", "self.other_method", "Thing.method", "local", "Thing.other_method"),
    ("self-missing", "self.missing", "Thing.method", "unresolved", None),
    ("class-method", "Thing.static", "Thing.method", "local", "Thing.static"),
    ("super", "super", "Thing.method", "builtin", "super"),
    ("super", "super(...).method", "Thing.method", "unresolved", None),
    ("comprehension", "helper", "Thing.run", "local", "helper"),
    ("comprehension", "range", "Thing.run", "builtin", "range"),
    ("parameter-named-like-import", "os.getcwd", "shadowing", "unresolved", None),
    ("module-level", "uses_everything", MODULE, "local", "uses_everything"),
]


@pytest.mark.parametrize(("marker", "callee", "caller", "kind", "target"), EXPECTED)
def test_call_resolution(edge: FileMap, marker: str, callee: str, caller: str, kind: str, target: str | None) -> None:
    assert resolution(edge, marker, callee)[:3] == (caller, kind, target)


def test_await_is_recorded_only_on_the_awaited_call(edge: FileMap) -> None:
    assert resolution(edge, "awaited", "self.method") == ("Thing.run", "local", "Thing.method", True)
    assert resolution(edge, "awaited-unknown", "asyncio.sleep") == ("Thing.run", "unresolved", None, True)
    assert resolution(edge, "local", "helper")[3] is False


def test_every_call_in_the_file_is_listed_once(edge: FileMap) -> None:
    # The calls in EXPECTED, the two awaited calls, and len(x) inside helper. Nothing else in the file is a call:
    # `decorate(helper)` passes helper without calling it, and `sys.version_info >= ...` is a comparison.
    assert len(edge.calls) == len(EXPECTED) + 2 + 1


# ---------- imports and symbols (edge_cases.py) ----------


def test_imports(edge: FileMap) -> None:
    summary = [(i.kind, i.module, i.level, [(n.name, n.alias) for n in i.names]) for i in edge.imports]
    assert summary == [
        ("import", "", 0, [("os", None)]),
        ("import", "", 0, [("os.path", "osp")]),
        ("import", "", 0, [("json", "j"), ("sys", None)]),
        ("from", "collections", 0, [("OrderedDict", "OD")]),
        ("from", "", 1, [("sibling", None)]),
        ("from", "pkg", 2, [("thing", "other")]),
        ("from", "typing", 0, [("*", None)]),
    ]


def test_symbol_kinds_parents_and_decorators(edge: FileMap) -> None:
    thing = symbol(edge, "Thing")
    assert (thing.kind, thing.bases, thing.decorators, thing.docstring) == (
        "class",
        ["Base"],
        ["decorate(helper)"],
        "A class.",
    )
    assert symbol(edge, "Thing.static").decorators == ["staticmethod"]
    assert symbol(edge, "Thing.static").kind == "method"
    assert symbol(edge, "Thing.run").kind == "async_method"
    inner = symbol(edge, "uses_everything.inner")
    assert (inner.kind, inner.parent) == ("function", "uses_everything")


def test_params_and_return_annotation(edge: FileMap) -> None:
    uses = symbol(edge, "uses_everything")
    assert uses.params == ["callback", "items", "args", "key", "kwargs"]
    assert uses.returns == "list[int]"
    assert symbol(edge, "helper").returns is None


def test_a_redefinition_is_listed_twice(edge: FileMap) -> None:
    assert [s.line for s in edge.symbols if s.id == "conditional"] == [14, 16]


def test_module_facts(edge: FileMap) -> None:
    assert edge.docstring is not None
    assert edge.docstring.startswith("Edge cases for the file map")
    assert edge.lines == len((FIXTURES / "edge_cases.py").read_text().splitlines())


# ---------- a real file: AgentShield's gateway (line numbers from the code guide) ----------


def test_agentshield_gateway_symbols() -> None:
    result = analyze("agentshield_gateway_server.py")
    summary = [(s.id, s.kind, s.line, s.end_line) for s in result.symbols]
    assert summary == [
        ("Upstream", "class", 54, 56),
        ("Gateway", "class", 59, 109),
        ("Gateway.__init__", "method", 60, 61),
        ("Gateway.list_tools", "async_method", 63, 81),
        ("Gateway.call_tool", "async_method", 83, 109),
        ("_all_tools", "async_function", 112, 122),
        ("_error_result", "function", 125, 126),
        ("_log_call", "function", 129, 133),
        ("build_gateway", "function", 136, 144),
        ("_health", "async_function", 147, 149),
        ("build_gateway_app", "function", 152, 156),
    ]
    assert symbol(result, "Upstream").decorators == ["dataclass(frozen=True)"]


def test_agentshield_gateway_calls_inside_the_file() -> None:
    result = analyze("agentshield_gateway_server.py")
    local = sorted({(c.caller, c.target) for c in result.calls if c.kind == "local"})
    assert local == [
        ("Gateway.call_tool", "_error_result"),
        ("Gateway.call_tool", "_log_call"),
        ("Gateway.list_tools", "_all_tools"),
        ("build_gateway", "Gateway"),
        ("build_gateway_app", "build_gateway"),
    ]
    log_calls = [c.line for c in result.calls if c.caller == "Gateway.call_tool" and c.target == "_log_call"]
    assert log_calls == [89, 106]
    awaited = sorted((c.caller, c.callee) for c in result.calls if c.awaited)
    assert awaited == [
        ("Gateway.call_tool", "client.call_tool"),
        ("Gateway.list_tools", "_all_tools"),
        ("_all_tools", "client.list_tools"),
    ]


def test_agentshield_customers_nested_tools() -> None:
    """The four MCP tools are functions nested in build_server, decorated with @server.tool(...)."""
    result = analyze("agentshield_customers.py")
    nested = [(s.id, s.decorators[0].split("(")[0]) for s in result.symbols if s.parent == "build_server"]
    assert nested == [
        ("build_server.list_customers", "server.tool"),
        ("build_server.get_customer", "server.tool"),
        ("build_server.update_customer_email", "server.tool"),
        ("build_server.delete_customer", "server.tool"),
    ]
    store_calls = sorted(c.callee for c in result.calls if c.caller == "build_server.delete_customer")
    assert store_calls == ["Deleted", "store.delete"]


# ---------- input that isn't plain, valid Python ----------


def test_syntax_error_raises() -> None:
    with pytest.raises(SyntaxError):
        analyze_source("def broken(:\n", "broken.py")


def test_encoding_declaration_is_honoured() -> None:
    source = "# -*- coding: latin-1 -*-\ndef caf\xe9():\n    pass\n".encode("latin-1")
    assert [s.name for s in analyze_source(source, "latin.py").symbols] == ["café"]


def test_empty_file() -> None:
    result = analyze_source("", "empty.py")
    assert (result.lines, result.symbols, result.calls, result.docstring) == (0, [], [], None)


def test_awaiting_something_that_is_not_a_call() -> None:
    source = "async def f(task):\n    await task\n    await g()\n"
    assert [(c.callee, c.awaited) for c in analyze_source(source, "a.py").calls] == [("g", True)]


def test_keyword_only_parameter_without_default() -> None:
    [function] = analyze_source("def f(*, required, optional=len([])):\n    pass\n", "k.py").symbols
    assert function.params == ["required", "optional"]


def test_an_import_inside_a_function_resolves_there_only() -> None:
    source = (
        "def uses_json():\n"
        "    import json\n"
        "    from os import path as p\n"
        "    json.dumps({})\n"
        "    p.join('a')\n"
        "\n"
        "def no_import_here():\n"
        "    json.dumps({})\n"
    )
    calls = [(c.caller, c.callee, c.kind, c.target) for c in analyze_source(source, "i.py").calls]
    assert calls == [
        ("uses_json", "json.dumps", "import", "json.dumps"),
        ("uses_json", "p.join", "import", "os.path.join"),
        ("no_import_here", "json.dumps", "unresolved", None),  # json was imported in the other function only
    ]


def test_an_import_further_down_the_module_still_counts() -> None:
    source = "def f():\n    return dumps({})\n\nfrom json import dumps\n"
    [call] = analyze_source(source, "late.py").calls
    assert (call.kind, call.target) == ("import", "json.dumps")


def test_bare_except_binds_nothing() -> None:
    source = "def f():\n    try:\n        pass\n    except Exception:\n        handle()\n"
    [call] = analyze_source(source, "e.py").calls
    assert (call.callee, call.kind) == ("handle", "unresolved")


def test_long_callee_text_is_shortened() -> None:
    chain = ".".join(["a"] * 80)
    [call] = analyze_source(f"{chain}()\n", "long.py").calls
    assert len(call.callee) == 120
    assert call.callee.endswith("...")
