import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { type FileMap, parseAnalyzerOutput } from "../../src/analyzer/protocol";
import { fileMapToGraph, type MapGraph, type MapNode, MODULE_NODE, packageOf } from "../../src/webview/graph";

const EXPECTED = path.join(import.meta.dirname, "../fixtures/expected");

export function golden(name: string): FileMap {
  const parsed = parseAnalyzerOutput(readFileSync(path.join(EXPECTED, `${name}.filemap.json`), "utf8"));
  if (!parsed.ok) throw new Error(`${name}: not a file map`);
  return parsed.fileMap;
}

function find(graph: MapGraph, id: string): MapNode {
  const search = (nodes: MapNode[]): MapNode | undefined => {
    for (const node of nodes) {
      if (node.id === id) return node;
      const inside = search(node.children);
      if (inside) return inside;
    }
    return undefined;
  };
  const node = search(graph.nodes);
  if (node === undefined) throw new Error(`no node ${id}`);
  return node;
}

describe("fileMapToGraph on AgentShield's gateway", () => {
  const graph = fileMapToGraph(golden("agentshield_gateway_server"));

  it("puts methods inside their class and lists top-level boxes in file order, imports last", () => {
    expect(graph.nodes.map((n) => n.label)).toEqual([
      "module level",
      "Upstream",
      "Gateway",
      "_all_tools()",
      "_error_result()",
      "_log_call()",
      "build_gateway()",
      "_health()",
      "build_gateway_app()",
      "agentshield",
      "dataclasses",
      "logging",
      "mcp",
      "starlette",
      "time",
      "typing",
      "uuid",
    ]);
    expect(find(graph, "Gateway").children.map((c) => c.label)).toEqual(["__init__()", "list_tools()", "call_tool()"]);
  });

  it("describes each box: what it is and where", () => {
    expect(find(graph, "Gateway.call_tool")).toMatchObject({
      kind: "async_method",
      detail: "async method · lines 83–109",
      line: 83,
      unresolvedCalls: 4,
    });
    expect(find(graph, "import:mcp")).toMatchObject({ kind: "external", detail: "imported", line: null });
  });

  it("draws one arrow per caller and callee, counting the calls and keeping their lines", () => {
    const logCalls = graph.edges.find((e) => e.id === "Gateway.call_tool->_log_call");
    expect(logCalls).toMatchObject({ kind: "local", count: 2, lines: [89, 106], awaited: false });
    const allTools = graph.edges.find((e) => e.id === "Gateway.list_tools->_all_tools");
    expect(allTools).toMatchObject({ kind: "local", count: 1, awaited: true });
  });

  it("leaves imported packages out when asked (the panel's default), keeping the file's own calls", () => {
    const plain = fileMapToGraph(golden("agentshield_gateway_server"), { imports: false });
    expect(plain.nodes.some((n) => n.kind === "external")).toBe(false);
    // top-level code here only calls imports (logging.getLogger, dataclass), so "module level" has nothing to show
    expect(plain.nodes.some((n) => n.id === MODULE_NODE)).toBe(false);
    expect(plain.edges.map((e) => e.id).sort()).toEqual([
      "Gateway.call_tool->_error_result",
      "Gateway.call_tool->_log_call",
      "Gateway.list_tools->_all_tools",
      "build_gateway->Gateway",
      "build_gateway_app->build_gateway",
    ]);
    // unresolved calls are still counted: hiding imports doesn't hide what we can't resolve
    expect(find(plain, "Gateway.call_tool").unresolvedCalls).toBe(4);
  });

  it("groups imported calls by package, and leaves builtins out", () => {
    const toMcp = graph.edges.filter((e) => e.target === "import:mcp").map((e) => [e.source, e.count]);
    expect(toMcp).toEqual([
      ["Gateway.list_tools", 1],
      ["Gateway.call_tool", 2],
      ["_all_tools", 1],
      ["_error_result", 2],
      ["build_gateway", 1],
    ]);
    expect(graph.edges.some((e) => e.target.includes("type"))).toBe(false); // type(...) is a builtin
  });
});

describe("fileMapToGraph edge cases", () => {
  it("draws a redefined function once", () => {
    const graph = fileMapToGraph(golden("edge_cases"));
    expect(graph.nodes.filter((n) => n.id === "conditional")).toHaveLength(1);
  });

  it("nests functions defined inside functions", () => {
    const graph = fileMapToGraph(golden("agentshield_customers"));
    expect(find(graph, "build_server").children.map((c) => c.id)).toEqual([
      "build_server.list_customers",
      "build_server.get_customer",
      "build_server.update_customer_email",
      "build_server.delete_customer",
    ]);
  });

  const base: FileMap = {
    schema: "pyflow.filemap/1",
    analyzer: "0.0.1",
    path: "t.py",
    lines: 3,
    docstring: null,
    imports: [],
    symbols: [
      {
        id: "f",
        kind: "function",
        name: "f",
        parent: null,
        line: 1,
        end_line: 1,
        decorators: [],
        docstring: null,
        params: [],
        returns: null,
        bases: [],
      },
    ],
    calls: [],
  };
  const call = (
    caller: string,
    kind: FileMap["calls"][number]["kind"],
    target: string | null,
  ): FileMap["calls"][number] => ({
    caller,
    callee: target ?? "x",
    kind,
    target,
    line: 1,
    awaited: false,
  });

  it("adds a 'module level' box only when top-level code calls something", () => {
    expect(fileMapToGraph(base).nodes.map((n) => n.id)).toEqual(["f"]);
    const graph = fileMapToGraph({ ...base, calls: [call(MODULE_NODE, "local", "f")] });
    expect(graph.nodes.map((n) => n.id)).toEqual([MODULE_NODE, "f"]);
    expect(graph.edges.map((e) => e.id)).toEqual([`${MODULE_NODE}->f`]);
  });

  it("counts unresolved top-level calls on the 'module level' box", () => {
    const graph = fileMapToGraph({ ...base, calls: [call(MODULE_NODE, "unresolved", null)] });
    expect(find(graph, MODULE_NODE).unresolvedCalls).toBe(1);
  });

  it("ignores calls from or to ids that aren't in the file", () => {
    const graph = fileMapToGraph({ ...base, calls: [call("ghost", "local", "f"), call("f", "local", "ghost")] });
    expect(graph.edges).toEqual([]);
  });

  it("singular line text for a one-line definition", () => {
    expect(find(fileMapToGraph(base), "f").detail).toBe("function · line 1");
  });
});

describe("packageOf", () => {
  it.each([
    ["mcp.types.ListToolsResult", "mcp"],
    ["uuid.uuid4", "uuid"],
    ["json", "json"],
    [".sibling.run", ".sibling"],
    ["..pkg.thing", "..pkg"],
  ])("%s -> %s", (qualified, expected) => {
    expect(packageOf(qualified)).toBe(expected);
  });
});
