"""The file map: what one Python file contains, and which of its parts call which.

Reads the source with `ast.parse`; never imports or runs it. Output shape: schema/filemap-1.schema.json.

How a call is resolved (inside this one file only):

| Kind         | Example                                                    | Target                       |
|--------------|------------------------------------------------------------|------------------------------|
| `local`      | `_log_call(...)`, `self.helper()`, `Gateway(...)`          | the symbol's id in this file |
| `import`     | `Client(...)` after `from mcp import Client`; `uuid.uuid4()` | `mcp.Client`, `uuid.uuid4`   |
| `builtin`    | `len(...)`, `isinstance(...)`                              | the builtin's name           |
| `unresolved` | `client.call_tool(...)`; a parameter called like a function | none: we don't guess         |
"""

import ast
import builtins
import copy
from collections.abc import Iterator, Sequence
from dataclasses import asdict, dataclass, field
from typing import Any, Literal

from pyflow_analyzer import __version__

SCHEMA = "pyflow.filemap/1"
MODULE = "<module>"  # the caller id for code at the top level of the file
MAX_CALLEE_TEXT = 120

SymbolKind = Literal["class", "function", "async_function", "method", "async_method"]
CallKind = Literal["local", "import", "builtin", "unresolved"]
_BUILTINS = frozenset(dir(builtins))
_FUNCTION_KINDS: dict[tuple[bool, bool], SymbolKind] = {  # (defined in a class body?, async?) -> kind
    (False, False): "function",
    (False, True): "async_function",
    (True, False): "method",
    (True, True): "async_method",
}


@dataclass(frozen=True)
class ImportedName:
    name: str  # for `import a.b as c`: "a.b"; for `from x import y as z`: "y"
    alias: str | None


@dataclass(frozen=True)
class Import:
    kind: Literal["import", "from"]
    module: str  # `from` only: the module after `from` ("" for `from . import x`); "" for plain `import`
    level: int  # `from` only: 0 = absolute, 1 = `from .`, 2 = `from ..`
    names: list[ImportedName]
    line: int


@dataclass(frozen=True)
class Symbol:
    id: str  # dotted path inside the file: "Gateway.call_tool", "build_server.list_customers"
    kind: SymbolKind
    name: str
    parent: str | None  # the id of the enclosing class or function; None at the top level
    line: int
    end_line: int
    decorators: list[str]
    docstring: str | None
    params: list[str]  # empty for classes
    returns: str | None  # the return annotation as written, if any
    bases: list[str]  # classes only


@dataclass(frozen=True)
class Call:
    caller: str  # a symbol id, or "<module>"
    callee: str  # the called expression as written (arguments shortened to ...), e.g. "self.helper"
    kind: CallKind
    target: str | None  # see the table in the module docstring
    line: int
    awaited: bool  # directly under `await`


@dataclass(frozen=True)
class FileMap:
    path: str
    lines: int
    docstring: str | None
    imports: list[Import]
    symbols: list[Symbol]
    calls: list[Call]
    schema: str = SCHEMA
    analyzer: str = __version__

    def to_json(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class _Scope:
    """Where the visitor is: the module, a class body, or a function body."""

    id: str
    kind: Literal["module", "class", "function"]
    class_id: str | None = None  # inside a method: its class, so `self.x()` can be resolved
    # names this scope binds by import: local name -> qualified name, e.g. "Client" -> "mcp.Client"
    imported: dict[str, str] = field(default_factory=dict)
    # other names this scope binds: variables and parameters (and, for functions, nested defs)
    local_names: set[str] = field(default_factory=set)


@dataclass(frozen=True)
class _Defs:
    """Every def/class in the file, collected before the walk so that a call to something defined further down
    still resolves."""

    all_ids: frozenset[str]  # "Gateway", "Gateway.call_tool", "build_server.list_customers", ...
    method_ids: frozenset[str]  # the "Class.method" ones


class _Visitor(ast.NodeVisitor):
    def __init__(self, defs: _Defs, module_body: Sequence[ast.stmt]) -> None:
        self.imports: list[Import] = []
        self.symbols: list[Symbol] = []
        self.calls: list[Call] = []
        self._defs = defs
        self._scopes: list[_Scope] = [
            _Scope(
                id=MODULE,
                kind="module",
                imported=_import_bindings(module_body),
                local_names=_bound_names(module_body, include_defs=False),  # defs are in self._defs
            )
        ]
        self._awaited: set[int] = set()  # id() of Call nodes directly under `await`

    # ---------- imports (listed here; their bindings were collected per scope before the walk) ----------

    def visit_Import(self, node: ast.Import) -> None:
        names = [ImportedName(a.name, a.asname) for a in node.names]
        self.imports.append(Import(kind="import", module="", level=0, names=names, line=node.lineno))

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        names = [ImportedName(a.name, a.asname) for a in node.names]
        self.imports.append(
            Import(kind="from", module=node.module or "", level=node.level, names=names, line=node.lineno)
        )

    # ---------- symbols ----------

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        parent = self._scopes[-1]
        symbol_id = self._child_id(node.name)
        # decorators and bases are evaluated in the enclosing scope
        for expression in [*node.decorator_list, *node.bases, *(k.value for k in node.keywords)]:
            self.visit(expression)
        self.symbols.append(
            Symbol(
                id=symbol_id,
                kind="class",
                name=node.name,
                parent=None if parent.kind == "module" else parent.id,
                line=node.lineno,
                end_line=node.end_lineno or node.lineno,
                decorators=[ast.unparse(d) for d in node.decorator_list],
                docstring=ast.get_docstring(node),
                params=[],
                returns=None,
                bases=[ast.unparse(b) for b in node.bases],
            )
        )
        self._scopes.append(_Scope(id=symbol_id, kind="class", class_id=symbol_id))
        for statement in node.body:
            self.visit(statement)
        self._scopes.pop()

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self._function(node, is_async=False)

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        self._function(node, is_async=True)

    def _function(self, node: ast.FunctionDef | ast.AsyncFunctionDef, *, is_async: bool) -> None:
        parent = self._scopes[-1]
        symbol_id = self._child_id(node.name)
        in_class = parent.kind == "class"
        kind = _FUNCTION_KINDS[in_class, is_async]
        # decorators and default values are evaluated in the enclosing scope
        for expression in [*node.decorator_list, *node.args.defaults, *node.args.kw_defaults]:
            if expression is not None:
                self.visit(expression)
        params = _param_names(node.args)
        self.symbols.append(
            Symbol(
                id=symbol_id,
                kind=kind,
                name=node.name,
                parent=None if parent.kind == "module" else parent.id,
                line=node.lineno,
                end_line=node.end_lineno or node.lineno,
                decorators=[ast.unparse(d) for d in node.decorator_list],
                docstring=ast.get_docstring(node),
                params=params,
                returns=ast.unparse(node.returns) if node.returns else None,
                bases=[],
            )
        )
        self._scopes.append(
            _Scope(
                id=symbol_id,
                kind="function",
                # a method's class; a function nested in a method keeps it (closures see the method's `self`)
                class_id=parent.id if in_class else parent.class_id,
                imported=_import_bindings(node.body),
                local_names=set(params) | _bound_names(node.body, include_defs=True),
            )
        )
        for statement in node.body:
            self.visit(statement)
        self._scopes.pop()

    # ---------- calls ----------

    def visit_Await(self, node: ast.Await) -> None:
        if isinstance(node.value, ast.Call):
            self._awaited.add(id(node.value))
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call) -> None:
        kind, target = self._resolve(node.func)
        self.calls.append(
            Call(
                caller=self._scopes[-1].id,
                callee=_callee_text(node.func),
                kind=kind,
                target=target,
                line=node.lineno,
                awaited=id(node) in self._awaited,
            )
        )
        self.generic_visit(node)

    def _resolve(self, func: ast.expr) -> tuple[CallKind, str | None]:
        if isinstance(func, ast.Name):
            return self._resolve_name(func.id)
        if isinstance(func, ast.Attribute):
            return self._resolve_attribute(func)
        return "unresolved", None  # e.g. calling the result of a call: f()()

    def _resolve_name(self, name: str) -> tuple[CallKind, str | None]:
        # Python's lookup order: this function, enclosing functions, the module, then builtins.
        # Class bodies are skipped: their names aren't visible inside their methods.
        for scope in reversed(self._scopes):
            if scope.kind == "class":
                continue
            if name in scope.imported:
                return "import", scope.imported[name]
            if scope.kind == "function" and name in scope.local_names:
                nested = f"{scope.id}.{name}"
                if nested in self._defs.all_ids:
                    return "local", nested  # a def nested in that function
                return "unresolved", None  # a parameter or variable: we can't know what it holds
            if scope.kind == "module":
                if name in self._defs.all_ids:
                    return "local", name
                if name in scope.local_names:
                    return "unresolved", None  # a module-level variable, possibly shadowing a builtin
        if name in _BUILTINS:
            return "builtin", name
        return "unresolved", None

    def _resolve_attribute(self, func: ast.Attribute) -> tuple[CallKind, str | None]:
        dotted = _dotted(func)  # "uuid.uuid4", "os.path.join", "self.helper"; None if not a plain name chain
        if dotted is None:
            return "unresolved", None  # e.g. build_gateway(...).streamable_http_app
        root, _, rest = dotted.partition(".")
        scope = self._scopes[-1]
        if root in ("self", "cls") and scope.class_id is not None:
            candidate = f"{scope.class_id}.{rest}"
            return ("local", candidate) if candidate in self._defs.method_ids else ("unresolved", None)
        bound, qualified = self._lookup(root)
        if qualified is not None:
            return "import", f"{qualified}.{rest}"
        if bound:
            return "unresolved", None  # a variable or parameter: we can't know what it holds
        if dotted in self._defs.method_ids:
            return "local", dotted  # ClassName.method(...) for a class in this file
        return "unresolved", None

    # ---------- helpers ----------

    def _lookup(self, name: str) -> tuple[bool, str | None]:
        """Is `name` bound in a scope visible here (innermost first), and if by an import, to what?
        Defs and classes don't count as bound here: `ClassName.method()` is handled by the caller."""
        for scope in reversed(self._scopes):
            if scope.kind == "class":
                continue
            if name in scope.imported:
                return True, scope.imported[name]
            if name in scope.local_names:
                return True, None
        return False, None

    def _child_id(self, name: str) -> str:
        parent = self._scopes[-1]
        return name if parent.kind == "module" else f"{parent.id}.{name}"


def _param_names(args: ast.arguments) -> list[str]:
    names = [a.arg for a in [*args.posonlyargs, *args.args]]
    if args.vararg:
        names.append(args.vararg.arg)
    names += [a.arg for a in args.kwonlyargs]
    if args.kwarg:
        names.append(args.kwarg.arg)
    return names


def _bound_names(body: Sequence[ast.stmt], *, include_defs: bool) -> set[str]:
    """Names a body binds itself other than by import (assignments, loop targets, `with ... as`, `except ... as`,
    and optionally nested defs), without looking inside nested functions or classes: those have their own scopes."""
    names: set[str] = set()
    for node in _walk_same_scope(body):
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            names.add(node.id)  # x = ..., for x in ..., with ... as x
        elif isinstance(node, ast.ExceptHandler) and node.name:
            names.add(node.name)  # except E as e
        elif include_defs and isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            names.add(node.name)
    return names


def _import_bindings(body: Sequence[ast.stmt]) -> dict[str, str]:
    """What the imports in this scope (not nested ones) bind: local name -> qualified name."""
    bindings: dict[str, str] = {}
    for node in _walk_same_scope(body):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.asname:
                    bindings[alias.asname] = alias.name  # import a.b as c -> c means a.b
                else:
                    root = alias.name.split(".")[0]
                    bindings[root] = root  # import a.b -> binds a (a.b.f() is resolved through a)
        elif isinstance(node, ast.ImportFrom):
            dots = "." * node.level
            module = node.module or ""
            for alias in node.names:
                if alias.name != "*":
                    # from x import y -> x.y;  from .x import y -> .x.y;  from . import y -> .y (no extra dot)
                    qualified = f"{dots}{module}.{alias.name}" if module else f"{dots}{alias.name}"
                    bindings[alias.asname or alias.name] = qualified
    return bindings


def _walk_same_scope(body: Sequence[ast.stmt]) -> Iterator[ast.AST]:
    stack: list[ast.AST] = list(body)
    while stack:
        node = stack.pop()
        yield node
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef | ast.Lambda):
            continue  # its own scope: its name is bound here (reported above), its insides are not
        stack.extend(ast.iter_child_nodes(node))


def _dotted(node: ast.expr) -> str | None:
    """`a.b.c` as "a.b.c" when it's a plain chain of names; None otherwise (calls, subscripts, ...)."""
    parts: list[str] = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if not isinstance(node, ast.Name):
        return None
    parts.append(node.id)
    return ".".join(reversed(parts))


class _ShortenCallArguments(ast.NodeTransformer):
    def visit_Call(self, node: ast.Call) -> ast.AST:
        self.generic_visit(node)
        return ast.Call(func=node.func, args=[ast.Constant(value=...)], keywords=[])


def _callee_text(func: ast.expr) -> str:
    """The called expression as written, with inner calls' arguments shortened: `build_gateway(...).app`.
    A lambda called directly is "<lambda>" (Python's own name for it): ast.unparse prints lambdas differently on
    3.10 ("lambda : x") and later ("lambda: x"), and the text would say nothing useful in a picture anyway."""
    if isinstance(func, ast.Lambda):
        return "<lambda>"
    text = ast.unparse(_ShortenCallArguments().visit(copy.deepcopy(func)))
    return text if len(text) <= MAX_CALLEE_TEXT else text[: MAX_CALLEE_TEXT - 3] + "..."


def _collect_defs(tree: ast.Module) -> _Defs:
    all_ids: set[str] = set()
    method_ids: set[str] = set()

    def walk(body: Sequence[ast.stmt], prefix: str, in_class: bool) -> None:
        for node in body:
            if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
                symbol_id = f"{prefix}.{node.name}" if prefix else node.name
                all_ids.add(symbol_id)
                if in_class and not isinstance(node, ast.ClassDef):
                    method_ids.add(symbol_id)
                walk(node.body, symbol_id, in_class=isinstance(node, ast.ClassDef))
            else:
                # a def inside an if/try/with block still belongs to the same scope
                walk([c for c in ast.iter_child_nodes(node) if isinstance(c, ast.stmt)], prefix, in_class)

    walk(tree.body, "", in_class=False)
    return _Defs(all_ids=frozenset(all_ids), method_ids=frozenset(method_ids))


def analyze_source(source: str | bytes, path: str) -> FileMap:
    """Build the file map for one file's source. Raises SyntaxError (or ValueError for null bytes) if it isn't
    valid Python. Bytes are decoded the way Python does it, including a `# -*- coding: ... -*-` line."""
    tree = ast.parse(source, filename=path)
    visitor = _Visitor(_collect_defs(tree), tree.body)
    visitor.visit(tree)
    text = source.decode("utf-8", errors="replace") if isinstance(source, bytes) else source
    return FileMap(
        path=path,
        lines=len(text.splitlines()),
        docstring=ast.get_docstring(tree),
        imports=visitor.imports,
        symbols=visitor.symbols,
        calls=visitor.calls,
    )
