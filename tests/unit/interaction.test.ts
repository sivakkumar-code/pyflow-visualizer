import { describe, expect, it } from "vitest";

import { fileMapToGraph } from "../../src/webview/graph";
import {
  boxAtLine,
  boxCard,
  callLine,
  connections,
  edgeCard,
  indexGraph,
  isClick,
  placeCard,
  searchMatches,
  withDescendants,
} from "../../src/webview/interaction";
import { golden } from "./graph.test";

const gateway = indexGraph(fileMapToGraph(golden("agentshield_gateway_server"), { imports: false }));
const customers = indexGraph(fileMapToGraph(golden("agentshield_customers"), { imports: false }));

function node(id: string) {
  const found = gateway.nodes.get(id);
  if (found === undefined) throw new Error(`no ${id}`);
  return found;
}

describe("indexGraph", () => {
  it("lists every box in file order, with each nested box's parent", () => {
    expect(gateway.order.slice(0, 5)).toEqual([
      "Upstream",
      "Gateway",
      "Gateway.__init__",
      "Gateway.list_tools",
      "Gateway.call_tool",
    ]);
    expect(gateway.parents.get("Gateway.call_tool")).toBe("Gateway");
    expect(gateway.parents.has("Gateway")).toBe(false);
  });

  it("finds a box and everything inside it", () => {
    expect([...withDescendants(gateway, "Gateway")]).toEqual([
      "Gateway",
      "Gateway.__init__",
      "Gateway.list_tools",
      "Gateway.call_tool",
    ]);
  });
});

describe("connections", () => {
  it("lights up a function's callers and callees, and the class around them", () => {
    const lit = connections(gateway, "_log_call");
    expect([...lit.edges]).toEqual(["Gateway.call_tool->_log_call"]);
    expect([...lit.boxes].sort()).toEqual(["Gateway", "Gateway.call_tool", "_log_call"]);
  });

  it("for a class, includes the calls into and out of its methods", () => {
    const lit = connections(gateway, "Gateway");
    expect([...lit.edges].sort()).toEqual([
      "Gateway.call_tool->_error_result",
      "Gateway.call_tool->_log_call",
      "Gateway.list_tools->_all_tools",
      "build_gateway->Gateway",
    ]);
    expect(lit.boxes.has("build_gateway")).toBe(true);
    expect(lit.boxes.has("_health")).toBe(false);
  });

  it("lights only the box itself when nothing calls it and it calls nothing in the file", () => {
    expect(connections(gateway, "_health")).toEqual({ boxes: new Set(["_health"]), edges: new Set() });
  });
});

describe("boxAtLine", () => {
  it.each([
    [90, "Gateway.call_tool"], // inside the method, not just the class
    [59, "Gateway"], // the class line itself
    [64, "Gateway.list_tools"],
    [113, "_all_tools"],
    [57, null], // between definitions
    [1, null], // the module docstring
  ])("line %i -> %s", (line, expected) => {
    expect(boxAtLine(gateway, line)).toBe(expected);
  });

  it("picks the innermost of nested functions", () => {
    expect(boxAtLine(customers, 90)).toBe("build_server.delete_customer");
    expect(boxAtLine(customers, 70)).toBe("build_server");
  });
});

describe("searchMatches", () => {
  it("finds names containing the text, ignoring case, in file order", () => {
    expect(searchMatches(gateway, "TOOL")).toEqual(["Gateway.list_tools", "Gateway.call_tool", "_all_tools"]);
  });

  it.each(["", "   ", "nothing_like_this"])("finds nothing for %j", (query) => {
    expect(searchMatches(gateway, query)).toEqual([]);
  });
});

describe("callLine", () => {
  const edge = gateway.edges.get("Gateway.call_tool->_log_call");
  it("goes through the calls one after another, then round again", () => {
    if (edge === undefined) throw new Error("edge missing");
    expect([0, 1, 2, 3].map((clicks) => callLine(edge, clicks))).toEqual([89, 106, 89, 106]);
  });

  it("is null for an arrow without lines", () => {
    if (edge === undefined) throw new Error("edge missing");
    expect(callLine({ ...edge, lines: [] }, 0)).toBeNull();
  });
});

describe("cards", () => {
  it("shows a function's signature, docstring and unresolved calls", () => {
    expect(boxCard(node("Gateway.call_tool"))).toEqual({
      title: "call_tool()",
      subtitle: "async method · lines 83–109",
      code: "async call_tool(self, _ctx, params) -> CallToolResult",
      decorators: [],
      docstring: null,
      footer: "4 unresolved calls · click to open",
    });
  });

  it("shows a class's decorators and docstring", () => {
    expect(boxCard(node("Upstream"))).toMatchObject({
      code: "class Upstream",
      decorators: ["@dataclass(frozen=True)"],
    });
    expect(boxCard(node("_all_tools")).docstring).toBe("Every page of an upstream's tool list.");
  });

  it("shortens a very long docstring", () => {
    const long = { ...node("_all_tools"), info: { signature: "f()", decorators: [], docstring: "x".repeat(700) } };
    const docstring = boxCard(long).docstring ?? "";
    expect(docstring).toHaveLength(601);
    expect(docstring.endsWith("…")).toBe(true);
  });

  it("says what an arrow is and that clicking goes through its calls", () => {
    const edge = gateway.edges.get("Gateway.call_tool->_log_call");
    if (edge === undefined) throw new Error("edge missing");
    expect(edgeCard(edge, gateway)).toMatchObject({
      title: "call_tool() → _log_call()",
      subtitle: "2 calls",
      footer: "lines 89, 106 · click to open the next call",
    });
    const awaited = gateway.edges.get("Gateway.list_tools->_all_tools");
    if (awaited === undefined) throw new Error("edge missing");
    expect(edgeCard(awaited, gateway)).toMatchObject({
      subtitle: "1 call, awaited",
      footer: "line 70 · click to open the call",
    });
  });
});

describe("isClick", () => {
  it.each([
    [{ x: 10, y: 10 }, { x: 10, y: 10 }, true],
    [{ x: 10, y: 10 }, { x: 12, y: 12 }, true],
    [{ x: 10, y: 10 }, { x: 14, y: 10 }, false],
    [{ x: 10, y: 10 }, { x: 40, y: 50 }, false],
  ])("%o -> %o is a click: %s", (down, up, expected) => {
    expect(isClick(down, up)).toBe(expected);
  });
});

describe("with imported packages in the map", () => {
  const withImports = indexGraph(fileMapToGraph(golden("agentshield_gateway_server"), { imports: true }));

  it("an imported package has a card without code or a click hint", () => {
    const mcp = withImports.nodes.get("import:mcp");
    if (mcp === undefined) throw new Error("no mcp box");
    expect(boxCard(mcp)).toEqual({
      title: "mcp",
      subtitle: "imported",
      code: null,
      decorators: [],
      docstring: null,
      footer: null,
    });
  });

  it("the cursor never lands in an imported package's box", () => {
    expect(boxAtLine(withImports, 90)).toBe("Gateway.call_tool");
  });

  it("an arrow card names ids it can't find as they are", () => {
    const edge = withImports.edges.get("Gateway.call_tool->_log_call");
    if (edge === undefined) throw new Error("edge missing");
    expect(edgeCard({ ...edge, source: "ghost" }, withImports).title).toBe("ghost → _log_call()");
  });
});

describe("placeCard", () => {
  const viewport = { width: 1000, height: 600 };
  const card = { width: 300, height: 120 };

  it("goes to the right of the box, top-aligned, so it covers neither the box nor its arrows", () => {
    expect(placeCard({ left: 100, top: 200, right: 260, bottom: 252 }, card, viewport)).toEqual({
      left: 270,
      top: 200,
    });
  });

  it("goes to the left when there's no room on the right", () => {
    expect(placeCard({ left: 600, top: 200, right: 800, bottom: 252 }, card, viewport)).toEqual({
      left: 290,
      top: 200,
    });
  });

  it("moves up instead of running off the bottom of the panel", () => {
    expect(placeCard({ left: 100, top: 550, right: 260, bottom: 590 }, card, viewport).top).toBe(470);
  });

  it("uses the side with more room when it fits on neither, staying inside the panel", () => {
    const wide = { width: 900, height: 100 };
    expect(placeCard({ left: 50, top: 10, right: 200, bottom: 60 }, wide, viewport)).toEqual({ left: 90, top: 10 });
    expect(placeCard({ left: 800, top: 10, right: 950, bottom: 60 }, wide, viewport)).toEqual({ left: 10, top: 10 });
  });

  it("never goes above or left of the panel's edge", () => {
    expect(placeCard({ left: -50, top: -40, right: 0, bottom: 0 }, card, viewport)).toEqual({ left: 10, top: 10 });
  });
});
