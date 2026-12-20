"""Flowcharts, tested on a hand-made file of every control-flow construct, and on AgentShield's gateway."""

import json
import sys
from pathlib import Path
from typing import Any

import jsonschema
import pytest

from pyflow_analyzer.filemap import analyze_source
from pyflow_analyzer.flowchart import SCHEMA, FileFlowcharts, Flowchart, analyze_flowcharts

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests" / "fixtures"
FLOWCHART_SCHEMA = json.loads((ROOT / "schema" / "flowchart-1.schema.json").read_text())
ALL_FIXTURES = sorted(p.name for p in FIXTURES.glob("*.py"))


def analyze(name: str) -> FileFlowcharts:
    return analyze_flowcharts((FIXTURES / name).read_bytes(), name)


def chart(name: str, function_id: str) -> Flowchart:
    matches = [f for f in analyze(name).functions if f.id == function_id]
    assert len(matches) == 1, function_id
    return matches[0]


def arrows(flowchart: Flowchart) -> list[tuple[str, str, str]]:
    """Each arrow as (from, to, label), where a box is "kind: first line of its label"."""
    name = {n.id: f"{n.kind}: {n.label.splitlines()[0]}" for n in flowchart.nodes}
    return [(name[e.source], name[e.target], e.label) for e in flowchart.edges]


def flow(function_id: str) -> list[tuple[str, str, str]]:
    return arrows(chart("flow_cases.py", function_id))


# ---------- the output contract ----------


@pytest.mark.parametrize("name", ALL_FIXTURES)
def test_output_matches_the_json_schema(name: str) -> None:
    document: dict[str, Any] = analyze(name).to_json()
    jsonschema.validate(document, FLOWCHART_SCHEMA)
    assert document["schema"] == SCHEMA


@pytest.mark.parametrize("name", ALL_FIXTURES)
def test_every_function_has_the_same_id_as_in_the_file_map(name: str) -> None:
    """Both views name a function the same way, so the extension can link them. A function defined twice (in an
    if/else) appears twice in both."""
    file_map = analyze_source((FIXTURES / name).read_bytes(), name)
    in_file_map = sorted(s.id for s in file_map.symbols if s.kind != "class")
    assert sorted(f.id for f in analyze(name).functions) == in_file_map


@pytest.mark.parametrize("name", ALL_FIXTURES)
def test_every_flowchart_is_well_formed(name: str) -> None:
    for flowchart in analyze(name).functions:
        ids = [n.id for n in flowchart.nodes]
        assert len(ids) == len(set(ids)), f"{flowchart.id}: duplicate node ids"
        assert ids[0] == "start"
        assert ids[-1] == "end"
        for edge in flowchart.edges:
            assert edge.source in ids, f"{flowchart.id}: arrow from unknown {edge.source}"
            assert edge.target in ids, f"{flowchart.id}: arrow to unknown {edge.target}"
        has_out = {e.source for e in flowchart.edges}
        has_in = {e.target for e in flowchart.edges}
        for node in flowchart.nodes:
            if node.kind not in ("end", "raise", "break", "continue"):
                assert node.id in has_out, f"{flowchart.id}: {node.kind} {node.label!r} leads nowhere"
            if node.kind != "start" and not node.unreachable:
                assert node.id in has_in, f"{flowchart.id}: {node.kind} {node.label!r} has no way in"
            if node.kind not in ("start", "end"):
                assert node.line is not None
                assert node.end_line is not None
                assert flowchart.line <= node.line <= node.end_line <= flowchart.end_line


# ---------- each construct (flow_cases.py) ----------


def test_straight_line_code_is_one_action_box_and_the_docstring_is_not_a_step() -> None:
    flowchart = chart("flow_cases.py", "straight_line")
    action = next(n for n in flowchart.nodes if n.kind == "action")
    assert action.label == "total = a + b\ntotal *= 2\nprint(total)"
    assert (action.line, action.end_line) == (6, 8)
    assert flow("straight_line") == [
        ("start: straight_line()", "action: total = a + b", ""),
        ("action: total = a + b", "return: return total", ""),
        ("return: return total", "end: end", ""),
    ]


def test_if_elif_else_is_a_chain_of_decisions() -> None:
    assert flow("if_elif_else") == [
        ("start: if_elif_else()", "decision: if n < 0", ""),
        ("decision: if n < 0", 'action: sign = "negative"', "yes"),
        ("decision: if n < 0", "decision: elif n == 0", "no"),
        ("decision: elif n == 0", 'action: sign = "zero"', "yes"),
        ("decision: elif n == 0", 'action: sign = "positive"', "no"),
        ('action: sign = "negative"', "return: return sign", ""),
        ('action: sign = "zero"', "return: return sign", ""),
        ('action: sign = "positive"', "return: return sign", ""),
        ("return: return sign", "end: end", ""),
    ]


def test_if_without_else_continues_on_no() -> None:
    assert ("decision: if not items", "action: first = items[0]", "no") in flow("if_without_else")


def test_for_loop_with_continue_break_and_else() -> None:
    assert flow("for_with_break_continue_else") == [
        ("start: for_with_break_continue_else()", "loop: for item in items", ""),
        ("loop: for item in items", "decision: if item is None", "each"),
        ("decision: if item is None", "continue: continue", "yes"),
        ("continue: continue", "loop: for item in items", ""),
        ("decision: if item is None", 'decision: if item == "stop"', "no"),
        ('decision: if item == "stop"', "break: break", "yes"),
        ('decision: if item == "stop"', "action: print(item)", "no"),
        ("action: print(item)", "loop: for item in items", "back"),
        ("loop: for item in items", 'action: print("no stop")', "done"),
        ('action: print("no stop")', 'return: return "done"', ""),
        ("break: break", 'return: return "done"', ""),  # break skips the loop's else
        ('return: return "done"', "end: end", ""),
    ]


def test_while_loop_with_else() -> None:
    assert flow("while_with_else") == [
        ("start: while_with_else()", "loop: while n > 0", ""),
        ("loop: while n > 0", "action: n -= 1", "yes"),
        ("action: n -= 1", "loop: while n > 0", "back"),
        ("loop: while n > 0", 'action: print("finished")', "no"),
        ('action: print("finished")', "end: end", ""),
    ]


def test_try_with_handlers_else_and_finally() -> None:
    assert flow("try_everything") == [
        ("start: try_everything()", "try: try", ""),
        ("try: try", "action: data = open(path).read()", ""),
        ("action: data = open(path).read()", 'action: print("read", len(data))', "no exception"),
        ("try: try", "except: except FileNotFoundError", "raises"),
        ("except: except FileNotFoundError", 'action: data = ""', ""),
        ("try: try", "except: except (PermissionError, IsADirectoryError) as error", "raises"),
        (
            "except: except (PermissionError, IsADirectoryError) as error",
            "raise: raise RuntimeError(path) from error",
            "",
        ),
        ("try: try", "except: except", "raises"),
        ("except: except", "raise: raise", ""),
        ('action: print("read", len(data))', "finally: finally", ""),
        ('action: data = ""', "finally: finally", ""),
        ("finally: finally", 'action: print("cleanup")', ""),
        ('action: print("cleanup")', "return: return data", ""),
        ("return: return data", "end: end", ""),
    ]


def test_async_with_async_for_and_await_are_marked() -> None:
    flowchart = chart("flow_cases.py", "async_things")
    awaited = {n.label.splitlines()[0]: n.awaits for n in flowchart.nodes}
    assert awaited == {
        "async async_things()": False,
        "async with client.session() as session, client.lock()": True,
        "async for url in session.stream(urls)": True,
        "await session.fetch(url)": True,
        "result = await client.close()": True,
        "return result": False,
        "end": False,
    }


def test_match_draws_one_arrow_per_case_and_no_fall_through_after_a_wildcard() -> None:
    labels = [label for _, _, label in flow("match_with_cases")]
    assert labels[1:5] == ['case ["go", direction]', 'case ["stop"] | ["halt"]', "case [name, *rest] if rest", "case _"]
    assert "no case matched" not in labels


def test_match_without_a_wildcard_can_match_nothing() -> None:
    assert ("decision: match value", 'return: return "other"', "no case matched") in flow("match_without_wildcard")


def test_nested_definitions_are_one_step_and_get_their_own_flowchart() -> None:
    assert flow("nested_definitions")[:2] == [
        ("start: nested_definitions()", "action: def helper(…)", ""),
        ("action: def helper(…)", "action: class Local", ""),
    ]
    assert flow("nested_definitions.helper") == [
        ("start: helper()", "return: return 1", ""),
        ("return: return 1", "end: end", ""),
    ]


def test_code_after_a_return_is_marked_unreachable() -> None:
    nodes = {n.label: n.unreachable for n in chart("flow_cases.py", "unreachable_after_return").nodes}
    assert nodes == {"unreachable_after_return()": False, "return 1": False, 'print("never runs")': True, "end": False}


def test_a_long_action_shows_four_statements_and_counts_the_rest() -> None:
    action = next(n for n in chart("flow_cases.py", "many_statements").nodes if n.kind == "action")
    assert action.label == "a = 1\nb = 2\nc = 3\nd = 4\n… 2 more"
    lines = (FIXTURES / "flow_cases.py").read_text().splitlines()
    assert (action.line, action.end_line) == (lines.index("    a = 1") + 1, lines.index("    f = 6") + 1)


def test_labels_are_one_line_and_shortened() -> None:
    action = next(n for n in chart("flow_cases.py", "long_and_multiline_labels").nodes if n.kind == "action")
    message, config = action.label.splitlines()
    assert len(message) == 80
    assert message.endswith("…")
    assert config == 'config = { "name": "pyflow", "version": 1, }'  # the multi-line dict, joined


def test_methods_are_named_by_their_class() -> None:
    assert chart("flow_cases.py", "Holder.method").name == "method"


# ---------- a real file: AgentShield's gateway ----------


def test_agentshield_call_tool_matches_the_hand_drawn_flowchart() -> None:
    assert arrows(chart("agentshield_gateway_server.py", "Gateway.call_tool")) == [
        ("start: async call_tool()", "action: correlation_id = uuid.uuid4().hex", ""),
        ("action: correlation_id = uuid.uuid4().hex", "decision: if upstream is None", ""),
        (
            "decision: if upstream is None",
            'action: _log_call(correlation_id, params.name, "unknown_tool", started)',
            "yes",
        ),
        (
            'action: _log_call(correlation_id, params.name, "unknown_tool", started)',
            'raise: raise MCPError(INVALID_PARAMS, f"unknown tool: {params.name}")',
            "",
        ),
        (
            "decision: if upstream is None",
            "action: meta = cast(RequestParamsMeta, {CORRELATION_ID_KEY: correlation_id})",
            "no",
        ),
        ("action: meta = cast(RequestParamsMeta, {CORRELATION_ID_KEY: correlation_id})", "try: try", ""),
        ("try: try", "with: async with Client(upstream.target) as client", ""),
        (
            "with: async with Client(upstream.target) as client",
            "action: result = await client.call_tool(tool_name, params.arguments or {}, meta=meta)",
            "",
        ),
        (
            "action: result = await client.call_tool(tool_name, params.arguments or {}, meta=meta)",
            'action: outcome = "tool_error" if result.is_error else "ok"',
            "",
        ),
        ("try: try", "except: except Exception as error", "raises"),
        ("except: except Exception as error", "decision: if not is_mcp_connection_failure(error)", ""),
        ("decision: if not is_mcp_connection_failure(error)", "raise: raise", "yes"),
        (
            "decision: if not is_mcp_connection_failure(error)",
            "action: result = _error_result(f\"upstream '{upstream.name}' is unavailable\")",
            "no",
        ),
        (
            'action: outcome = "tool_error" if result.is_error else "ok"',
            "action: _log_call(correlation_id, params.name, outcome, started)",
            "",
        ),
        (
            "action: result = _error_result(f\"upstream '{upstream.name}' is unavailable\")",
            "action: _log_call(correlation_id, params.name, outcome, started)",
            "",
        ),
        (
            "action: _log_call(correlation_id, params.name, outcome, started)",
            'return: return result.model_copy(update={"meta": {CORRELATION_ID_KEY: correlation_id}})',
            "",
        ),
        ('return: return result.model_copy(update={"meta": {CORRELATION_ID_KEY: correlation_id}})', "end: end", ""),
    ]


# ---------- input that isn't plain ----------


@pytest.mark.skipif(sys.version_info < (3, 11), reason="except* is Python 3.11+ syntax")
def test_except_star_groups() -> None:
    source = "def f():\n    try:\n        g()\n    except* ValueError as group:\n        h(group)\n"
    [flowchart] = analyze_flowcharts(source, "star.py").functions
    assert ("try: try", "except: except* ValueError as group", "raises") in arrows(flowchart)


def test_labels_keep_non_utf8_source_text_as_written() -> None:
    source = "# -*- coding: latin-1 -*-\ndef f():\n    return 'café'\n".encode("latin-1")
    [flowchart] = analyze_flowcharts(source, "latin.py").functions
    assert "return 'café'" in [n.label for n in flowchart.nodes]


def test_break_outside_a_loop_stops_the_flowchart() -> None:
    """ast.parse accepts it (only the compiler rejects it), so the analyzer must cope."""
    [flowchart] = analyze_flowcharts("def f():\n    break\n    x = 1\n", "odd.py").functions
    # x = 1 still leads to end, but nothing leads to x = 1: both are marked unreachable
    assert arrows(flowchart) == [("start: f()", "break: break", ""), ("action: x = 1", "end: end", "")]
    assert [n.label for n in flowchart.nodes if n.unreachable] == ["x = 1", "end"]


def test_an_empty_file_has_no_flowcharts() -> None:
    assert analyze_flowcharts("", "empty.py").functions == []


def test_a_syntax_error_raises() -> None:
    with pytest.raises(SyntaxError):
        analyze_flowcharts("def broken(:\n", "broken.py")
