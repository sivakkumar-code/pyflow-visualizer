"""Flowcharts: the control flow of every function in a file, as boxes and labelled arrows.

Reads the source with `ast.parse`; never imports or runs it. Output shape: schema/flowchart-1.schema.json.

How it's built: each statement turns into one or more boxes, and hands back its "loose ends": the arrows still waiting
to be connected to whatever comes next (a decision's "no", a loop's "done", the last action's "next"). A `return`
hands back none: nothing after it runs. Labels are the code *as written* (`ast.get_source_segment`), joined onto one
line, not text regenerated from the syntax tree, so they match the user's file and don't change between Pythons.
"""

import ast
import io
import re
import tokenize
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field, replace
from typing import Any, Literal

from pyflow_analyzer import __version__

SCHEMA = "pyflow.flowchart/1"
MAX_LABEL = 80  # characters per line of a label
MAX_ACTION_LINES = 4  # statements shown in one action box; the rest are summarised as "… N more"

NodeKind = Literal[
    "start",
    "end",
    "action",
    "decision",
    "loop",
    "with",
    "try",
    "except",
    "finally",
    "return",
    "raise",
    "break",
    "continue",
]


@dataclass(frozen=True)
class Node:
    id: str  # "start", "end", or "n1", "n2", ... in the order they were created
    kind: NodeKind
    label: str  # the code as written, joined onto one line; several lines for an action box
    line: int | None  # None for "start"/"end"
    end_line: int | None
    awaits: bool  # contains `await` (outside nested functions)
    unreachable: bool = False  # no path from "start" reaches it (e.g. code after a `return`): it never runs


@dataclass(frozen=True)
class Edge:
    source: str
    target: str
    label: str  # "" for plain flow; "yes"/"no", "each"/"done", "raises", "case ...", "back", ...


@dataclass(frozen=True)
class Flowchart:
    id: str  # the same id as in the file map: "Gateway.call_tool", "build_server.delete_customer"
    name: str
    line: int
    end_line: int
    nodes: list[Node]
    edges: list[Edge]


@dataclass(frozen=True)
class FileFlowcharts:
    path: str
    functions: list[Flowchart]
    schema: str = SCHEMA
    analyzer: str = __version__

    def to_json(self) -> dict[str, Any]:
        return asdict(self)


# A loose end: an arrow from `source` that will point at whatever comes next, with this label.
Exit = tuple[str, str]


@dataclass
class _Loop:
    head: str  # where `continue` and the end of the body go back to
    breaks: list[Exit] = field(default_factory=list)  # `break` arrows, which leave the loop


class _Builder:
    def __init__(self, source: str, function: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        self.source = source
        self.nodes: list[Node] = []
        self.edges: list[Edge] = []
        self.loops: list[_Loop] = []
        self.counter = 0
        signature = f"{'async ' if isinstance(function, ast.AsyncFunctionDef) else ''}{function.name}()"
        self.nodes.append(Node("start", "start", signature, None, None, awaits=False))

    # ---------- nodes and edges ----------

    def node(
        self, kind: NodeKind, label: str, at: ast.AST, *, awaits: bool | None = None, end: ast.AST | None = None
    ) -> str:
        """Add a box for the code at `at` (through `end`, if the box covers several statements)."""
        self.counter += 1
        node_id = f"n{self.counter}"
        line = getattr(at, "lineno", None)
        last = end if end is not None else at
        end_line = getattr(last, "end_lineno", None) or line
        self.nodes.append(Node(node_id, kind, label, line, end_line, _awaits(at) if awaits is None else awaits))
        return node_id

    def connect(self, exits: Sequence[Exit], target: str) -> None:
        for source, label in exits:
            self.edges.append(Edge(source, target, label))

    def text(self, node: ast.AST) -> str:
        """The code for `node` as written in the file, on one line, shortened to MAX_LABEL characters."""
        segment = ast.get_source_segment(self.source, node) or ""
        one_line = re.sub(r"\s*\n\s*", " ", segment).strip()
        return one_line if len(one_line) <= MAX_LABEL else one_line[: MAX_LABEL - 1] + "…"

    # ---------- statements ----------

    def body(self, statements: Sequence[ast.stmt], entry: list[Exit]) -> list[Exit]:
        """Build a block of statements; `entry` are the arrows coming into it. Returns its loose ends."""
        exits = entry
        pending: list[ast.stmt] = []  # simple statements gathered into one action box

        def flush() -> None:
            nonlocal exits
            if pending:
                action = self.action(pending)
                self.connect(exits, action)
                exits = [(action, "")]
                pending.clear()

        for statement in statements:
            if _is_simple(statement):
                pending.append(statement)
                continue
            flush()
            exits = self.statement(statement, exits)
        flush()
        return exits

    def action(self, statements: list[ast.stmt]) -> str:
        shown = [self.text(s) for s in statements[:MAX_ACTION_LINES]]
        hidden = len(statements) - len(shown)
        if hidden:
            shown.append(f"… {hidden} more")
        awaits = any(_awaits(s) for s in statements)
        return self.node("action", "\n".join(shown), statements[0], awaits=awaits, end=statements[-1])

    def statement(self, statement: ast.stmt, entry: list[Exit]) -> list[Exit]:
        if isinstance(statement, ast.If):
            return self.if_(statement, entry, keyword="if")
        if isinstance(statement, ast.For | ast.AsyncFor):
            return self.for_(statement, entry)
        if isinstance(statement, ast.While):
            return self.while_(statement, entry)
        if isinstance(statement, ast.Try) or (_TRY_STAR is not None and isinstance(statement, _TRY_STAR)):
            return self.try_(statement, entry)
        if isinstance(statement, ast.With | ast.AsyncWith):
            return self.with_(statement, entry)
        if isinstance(statement, ast.Match):
            return self.match(statement, entry)
        if isinstance(statement, ast.Return):
            node = self.node("return", self.text(statement), statement)
            self.connect(entry, node)
            self.connect([(node, "")], "end")
            return []
        if isinstance(statement, ast.Raise):
            node = self.node("raise", self.text(statement), statement)
            self.connect(entry, node)
            return []  # the function stops here (a surrounding `try` shows where it can be caught)
        if isinstance(statement, ast.Break | ast.Continue):
            return self.jump(statement, entry)
        # a nested def/class: its definition is one step here (a nested function gets its own flowchart)
        node = self.node("action", _definition_label(statement, self.text(statement)), statement, awaits=False)
        self.connect(entry, node)
        return [(node, "")]

    def if_(self, statement: ast.If, entry: list[Exit], keyword: str) -> list[Exit]:
        decision = self.node("decision", f"{keyword} {self.text(statement.test)}", statement.test)
        self.connect(entry, decision)
        exits = self.body(statement.body, [(decision, "yes")])
        orelse = statement.orelse
        if len(orelse) == 1 and isinstance(orelse[0], ast.If):  # `elif`: a chain of decisions
            exits += self.if_(orelse[0], [(decision, "no")], keyword="elif")
        elif orelse:
            exits += self.body(orelse, [(decision, "no")])
        else:
            exits.append((decision, "no"))
        return exits

    def for_(self, statement: ast.For | ast.AsyncFor, entry: list[Exit]) -> list[Exit]:
        prefix = "async for" if isinstance(statement, ast.AsyncFor) else "for"
        label = f"{prefix} {self.text(statement.target)} in {self.text(statement.iter)}"
        awaits = isinstance(statement, ast.AsyncFor) or _awaits(statement.iter)
        head = self.node("loop", label, statement.iter, awaits=awaits)
        return self.loop(head, statement.body, statement.orelse, entry, into="each", out="done")

    def while_(self, statement: ast.While, entry: list[Exit]) -> list[Exit]:
        head = self.node("loop", f"while {self.text(statement.test)}", statement.test)
        return self.loop(head, statement.body, statement.orelse, entry, into="yes", out="no")

    def loop(
        self, head: str, body: list[ast.stmt], orelse: list[ast.stmt], entry: list[Exit], *, into: str, out: str
    ) -> list[Exit]:
        self.connect(entry, head)
        self.loops.append(_Loop(head))
        body_exits = self.body(body, [(head, into)])
        loop = self.loops.pop()
        self.connect([(source, label or "back") for source, label in body_exits], head)
        # `for ... else` / `while ... else`: the else block runs when the loop ends without `break`
        finished = self.body(orelse, [(head, out)]) if orelse else [(head, out)]
        return finished + loop.breaks

    def jump(self, statement: ast.Break | ast.Continue, entry: list[Exit]) -> list[Exit]:
        kind: NodeKind = "break" if isinstance(statement, ast.Break) else "continue"
        node = self.node(kind, kind, statement, awaits=False)
        self.connect(entry, node)
        if not self.loops:
            # `break`/`continue` outside a loop: Python's compiler rejects it, but ast.parse accepts it (checked on
            # 3.10 and 3.14), so a file can contain it. The flowchart just stops at this box.
            return []
        if kind == "break":
            self.loops[-1].breaks.append((node, ""))
        else:
            self.connect([(node, "")], self.loops[-1].head)
        return []

    def try_(self, statement: ast.Try, entry: list[Exit]) -> list[Exit]:
        star = "*" if _TRY_STAR is not None and isinstance(statement, _TRY_STAR) else ""
        head = self.node("try", "try", statement, awaits=False)
        self.connect(entry, head)
        normal = self.body(statement.body, [(head, "")])
        if statement.orelse:  # runs only when nothing in the try body raised
            normal = self.body(statement.orelse, [(source, label or "no exception") for source, label in normal])
        handled: list[Exit] = []
        for handler in statement.handlers:
            caught = handler.type
            label = f"except{star}" if caught is None else f"except{star} {self.text(caught)}"
            if handler.name:
                label += f" as {handler.name}"
            node = self.node("except", label, handler, awaits=False)
            self.connect([(head, "raises")], node)
            handled += self.body(handler.body, [(node, "")])
        exits = normal + handled
        if statement.finalbody:
            final = self.node("finally", "finally", statement.finalbody[0], awaits=False)
            self.connect(exits, final)
            exits = self.body(statement.finalbody, [(final, "")])
        return exits

    def with_(self, statement: ast.With | ast.AsyncWith, entry: list[Exit]) -> list[Exit]:
        prefix = "async with" if isinstance(statement, ast.AsyncWith) else "with"
        # A `withitem` has no position of its own in the syntax tree, so its text is built from its two parts.
        items = ", ".join(
            self.text(item.context_expr)
            + ("" if item.optional_vars is None else f" as {self.text(item.optional_vars)}")
            for item in statement.items
        )
        awaits = isinstance(statement, ast.AsyncWith) or any(_awaits(i.context_expr) for i in statement.items)
        node = self.node("with", f"{prefix} {items}", statement.items[0].context_expr, awaits=awaits)
        self.connect(entry, node)
        return self.body(statement.body, [(node, "")])

    def match(self, statement: ast.Match, entry: list[Exit]) -> list[Exit]:
        decision = self.node("decision", f"match {self.text(statement.subject)}", statement.subject)
        self.connect(entry, decision)
        exits: list[Exit] = []
        catches_all = False
        for case in statement.cases:
            label = f"case {self.text(case.pattern)}"
            if case.guard is not None:
                label += f" if {self.text(case.guard)}"
            exits += self.body(case.body, [(decision, label)])
            catches_all = catches_all or (case.guard is None and _is_wildcard(case.pattern))
        if not catches_all:
            exits.append((decision, "no case matched"))
        return exits


_TRY_STAR = getattr(ast, "TryStar", None)  # `except*` (Python 3.11+); absent on 3.10


def _is_simple(statement: ast.stmt) -> bool:
    """Statements that just run, one after another: grouped into one action box."""
    compound = (
        ast.If,
        ast.For,
        ast.AsyncFor,
        ast.While,
        ast.Try,
        ast.With,
        ast.AsyncWith,
        ast.Match,
        ast.Return,
        ast.Raise,
        ast.Break,
        ast.Continue,
        ast.FunctionDef,
        ast.AsyncFunctionDef,
        ast.ClassDef,
    )
    if isinstance(statement, compound):
        return False
    return not (_TRY_STAR is not None and isinstance(statement, _TRY_STAR))


def _is_wildcard(pattern: ast.pattern) -> bool:
    """`case _:` or `case name:`: matches anything."""
    return isinstance(pattern, ast.MatchAs) and pattern.pattern is None


def _definition_label(statement: ast.stmt, text: str) -> str:
    if isinstance(statement, ast.FunctionDef | ast.AsyncFunctionDef):
        prefix = "async def" if isinstance(statement, ast.AsyncFunctionDef) else "def"
        return f"{prefix} {statement.name}(…)"
    if isinstance(statement, ast.ClassDef):
        return f"class {statement.name}"
    return text  # pragma: no cover - every other statement kind is handled before this


def _awaits(node: ast.AST) -> bool:
    """Whether `node` contains an `await`, not counting nested functions (they run later, if at all)."""
    stack: list[ast.AST] = [node]
    while stack:
        current = stack.pop()
        if isinstance(current, ast.Await):
            return True
        if current is not node and isinstance(current, ast.FunctionDef | ast.AsyncFunctionDef | ast.Lambda):
            continue
        stack.extend(ast.iter_child_nodes(current))
    return False


def _is_docstring(statement: ast.stmt) -> bool:
    return (
        isinstance(statement, ast.Expr)
        and isinstance(statement.value, ast.Constant)
        and isinstance(statement.value.value, str)
    )


def build_flowchart(source: str, function: ast.FunctionDef | ast.AsyncFunctionDef, function_id: str) -> Flowchart:
    builder = _Builder(source, function)
    statements = function.body[1:] if function.body and _is_docstring(function.body[0]) else function.body
    exits = builder.body(statements, [("start", "")])
    builder.connect(exits, "end")
    builder.nodes.append(Node("end", "end", "end", None, None, awaits=False))
    reached = _reachable(builder.edges)
    nodes = [n if n.id in reached else replace(n, unreachable=True) for n in builder.nodes]
    return Flowchart(
        id=function_id,
        name=function.name,
        line=function.lineno,
        end_line=function.end_lineno or function.lineno,
        nodes=nodes,
        edges=builder.edges,
    )


def _reachable(edges: Sequence[Edge]) -> set[str]:
    """Every node a path from "start" can reach, following the arrows."""
    following: dict[str, list[str]] = {}
    for edge in edges:
        following.setdefault(edge.source, []).append(edge.target)
    reached = {"start"}
    stack = ["start"]
    while stack:
        for target in following.get(stack.pop(), []):
            if target not in reached:
                reached.add(target)
                stack.append(target)
    return reached


def analyze_flowcharts(source: str | bytes, path: str) -> FileFlowcharts:
    """The flowchart of every function and method in the file (nested ones too), in file order.
    Raises SyntaxError (or ValueError for null bytes) if it isn't valid Python."""
    tree = ast.parse(source, filename=path)
    text = _decode(source) if isinstance(source, bytes) else source
    functions: list[Flowchart] = []

    def walk(body: Sequence[ast.stmt], prefix: str) -> None:
        for node in body:
            if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
                node_id = f"{prefix}.{node.name}" if prefix else node.name
                if not isinstance(node, ast.ClassDef):
                    functions.append(build_flowchart(text, node, node_id))
                walk(node.body, node_id)
            else:
                # a def inside an if/try/with block belongs to the same scope (same rule as the file map)
                walk([c for c in ast.iter_child_nodes(node) if isinstance(c, ast.stmt)], prefix)

    walk(tree.body, "")
    functions.sort(key=lambda f: f.line)
    return FileFlowcharts(path=path, functions=functions)


def _decode(source: bytes) -> str:
    """Decode source bytes the way Python does (a `# -*- coding: ... -*-` line, else UTF-8), so that the labels'
    positions (`ast.get_source_segment`) line up with the code."""
    encoding, _ = tokenize.detect_encoding(io.BytesIO(source).readline)
    return source.decode(encoding, errors="replace")
