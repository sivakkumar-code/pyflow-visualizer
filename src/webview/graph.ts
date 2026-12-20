// What the file map shows, before any positions: boxes and arrows. Pure data, unit-tested on real files.
//
//   boxes   one per function and class in the file; methods and nested functions sit INSIDE their parent's box;
//           one box per imported package that the file calls into ("mcp", "uuid", ...);
//           "module level" if top-level code calls something
//   arrows  one per (caller, callee) pair, with how many times and on which lines; calls to builtins are left out,
//           unresolved calls are counted on the caller's box instead (there's nothing to point at)
import type { Call, FileMap, PySymbol, SymbolKind } from "../analyzer/protocol";

export const MODULE_NODE = "<module>";
const EXTERNAL_PREFIX = "import:";

export type NodeKind = SymbolKind | "module" | "external";

export interface MapNode {
  id: string;
  kind: NodeKind;
  label: string; // the name shown in the box
  detail: string; // second line: what it is and where, e.g. "async method · lines 83–109"
  line: number | null; // where it starts (click jumps here); null for imported packages and "module level"
  endLine: number | null; // where it ends: the cursor is "in" this box between line and endLine
  info: SymbolInfo | null; // for the hover card; null for imported packages and "module level"
  unresolvedCalls: number;
  children: MapNode[];
}

/** What the hover card shows about a class or function. */
export interface SymbolInfo {
  signature: string; // "call_tool(self, _ctx, params) -> CallToolResult", "class Gateway(Base)"
  decorators: string[]; // as written, without "@"
  docstring: string | null;
}

export interface MapEdge {
  id: string;
  source: string;
  target: string;
  kind: "local" | "import";
  count: number;
  lines: number[];
  awaited: boolean; // at least one of the calls is awaited
}

export interface MapGraph {
  nodes: MapNode[]; // top level; children nested inside
  edges: MapEdge[];
}

const KIND_TEXT: Record<SymbolKind, string> = {
  class: "class",
  function: "function",
  async_function: "async function",
  method: "method",
  async_method: "async method",
};

export interface GraphOptions {
  /** Draw imported packages and the arrows to them. Off by default in the panel: they can crowd out the file's own
   * structure (AgentShield's gateway has 20 such arrows against 6 between its own functions). */
  imports: boolean;
}

export function fileMapToGraph(fileMap: FileMap, options: GraphOptions = { imports: true }): MapGraph {
  const nodes = new Map<string, MapNode>();
  const roots: MapNode[] = [];

  // A redefinition (the same id twice) is drawn once, at its last definition: that's the one Python keeps.
  for (const symbol of fileMap.symbols) {
    nodes.set(symbol.id, symbolNode(symbol));
  }
  for (const symbol of fileMap.symbols) {
    const node = nodes.get(symbol.id);
    if (node === undefined || isAlreadyPlaced(node, roots, nodes)) continue;
    const parent = symbol.parent === null ? undefined : nodes.get(symbol.parent);
    (parent?.children ?? roots).push(node);
  }

  const edges = new Map<string, MapEdge>();
  const externals = new Map<string, MapNode>();
  let moduleNode: MapNode | undefined;

  for (const call of fileMap.calls) {
    const source = call.caller === MODULE_NODE ? MODULE_NODE : call.caller;
    if (source !== MODULE_NODE && !nodes.has(source)) continue; // defensive: unknown caller

    const caller = source === MODULE_NODE ? (moduleNode ??= moduleBox()) : nodes.get(source);
    if (call.kind === "unresolved") {
      if (caller) caller.unresolvedCalls += 1;
      continue;
    }
    if (call.kind === "builtin" || call.target === null) continue;

    let target: string;
    if (call.kind === "local") {
      if (!nodes.has(call.target)) continue;
      target = call.target;
    } else {
      if (!options.imports) continue;
      const pkg = packageOf(call.target);
      target = EXTERNAL_PREFIX + pkg;
      if (!externals.has(target)) externals.set(target, externalBox(target, pkg));
    }
    addCall(edges, source, target, call);
  }

  if (
    moduleNode !== undefined &&
    (moduleNode.unresolvedCalls > 0 || [...edges.values()].some((e) => e.source === MODULE_NODE))
  ) {
    roots.unshift(moduleNode);
  }
  const externalNodes = [...externals.values()].sort((a, b) => a.label.localeCompare(b.label));
  return { nodes: [...roots, ...externalNodes], edges: [...edges.values()] };
}

/** "mcp.types.ListToolsResult" -> "mcp"; ".sibling.run" -> ".sibling"; "..pkg.thing" -> "..pkg" */
export function packageOf(qualified: string): string {
  const dots = /^\.*/.exec(qualified)?.[0] ?? "";
  const first = qualified.slice(dots.length).split(".")[0] ?? "";
  return dots + first;
}

function symbolNode(symbol: PySymbol): MapNode {
  const lines =
    symbol.line === symbol.end_line
      ? `line ${String(symbol.line)}`
      : `lines ${String(symbol.line)}–${String(symbol.end_line)}`;
  return {
    id: symbol.id,
    kind: symbol.kind,
    label: symbol.kind === "class" ? symbol.name : `${symbol.name}()`,
    detail: `${KIND_TEXT[symbol.kind]} · ${lines}`,
    line: symbol.line,
    endLine: symbol.end_line,
    info: { signature: signatureOf(symbol), decorators: symbol.decorators, docstring: symbol.docstring },
    unresolvedCalls: 0,
    children: [],
  };
}

/** "call_tool(self, _ctx, params) -> CallToolResult"; "class Gateway(Base)"; "class Upstream" */
export function signatureOf(symbol: PySymbol): string {
  if (symbol.kind === "class") {
    return symbol.bases.length === 0 ? `class ${symbol.name}` : `class ${symbol.name}(${symbol.bases.join(", ")})`;
  }
  const asyncPrefix = symbol.kind === "async_function" || symbol.kind === "async_method" ? "async " : "";
  const returns = symbol.returns === null ? "" : ` -> ${symbol.returns}`;
  return `${asyncPrefix}${symbol.name}(${symbol.params.join(", ")})${returns}`;
}

function moduleBox(): MapNode {
  return {
    id: MODULE_NODE,
    kind: "module",
    label: "module level",
    detail: "top-level code",
    line: null,
    endLine: null,
    info: null,
    unresolvedCalls: 0,
    children: [],
  };
}

function externalBox(id: string, pkg: string): MapNode {
  return {
    id,
    kind: "external",
    label: pkg,
    detail: "imported",
    line: null,
    endLine: null,
    info: null,
    unresolvedCalls: 0,
    children: [],
  };
}

function addCall(edges: Map<string, MapEdge>, source: string, target: string, call: Call): void {
  const id = `${source}->${target}`;
  const edge = edges.get(id);
  if (edge === undefined) {
    edges.set(id, {
      id,
      source,
      target,
      kind: call.kind === "local" ? "local" : "import",
      count: 1,
      lines: [call.line],
      awaited: call.awaited,
    });
  } else {
    edge.count += 1;
    edge.lines.push(call.line);
    edge.awaited ||= call.awaited;
  }
}

function isAlreadyPlaced(node: MapNode, roots: MapNode[], nodes: Map<string, MapNode>): boolean {
  if (roots.includes(node)) return true;
  for (const other of nodes.values()) {
    if (other.children.includes(node)) return true;
  }
  return false;
}
