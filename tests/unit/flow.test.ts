// @vitest-environment happy-dom
// The flowchart view's logic, layout and drawing, on the analyzer's real flowcharts (tests/fixtures/expected/).
import { describe, expect, it } from "vitest";

import type { Flowchart, FlowNode } from "../../src/analyzer/protocol";
import {
  arrowAt,
  arrowMeaning,
  flowArrowCard,
  flowBoxAtLine,
  flowBoxCard,
  flowClickLine,
  flowConnections,
  flowSearch,
  flowSummary,
  flowText,
  functionAtLine,
} from "../../src/webview/flow";
import { FLOW_SIZES, flowBoxSize, flowToElk, layoutFlowchart } from "../../src/webview/flowLayout";
import { renderFlow } from "../../src/webview/flowRender";
import { goldenFlowcharts } from "./golden";

const GATEWAY = goldenFlowcharts("agentshield_gateway_server").functions;
const CASES = goldenFlowcharts("flow_cases").functions;

function chart(charts: Flowchart[], id: string): Flowchart {
  const found = charts.find((c) => c.id === id);
  if (found === undefined) throw new Error(`no flowchart ${id}`);
  return found;
}
const CALL_TOOL = chart(GATEWAY, "Gateway.call_tool");

function node(of: Flowchart, id: string): FlowNode {
  const found = of.nodes.find((n) => n.id === id);
  if (found === undefined) throw new Error(`no box ${id}`);
  return found;
}

describe("which function and which box", () => {
  it("finds the innermost function containing a line", () => {
    expect(functionAtLine(GATEWAY, 90)).toBe("Gateway.call_tool");
    expect(functionAtLine(GATEWAY, 57)).toBeNull(); // between functions
    expect(functionAtLine(GATEWAY, null)).toBeNull();
    // a nested function wins over the function around it
    const helper = chart(CASES, "nested_definitions.helper");
    expect(functionAtLine(CASES, helper.line + 1)).toBe("nested_definitions.helper");
    expect(functionAtLine(CASES, chart(CASES, "nested_definitions").end_line)).toBe("nested_definitions");
  });

  it("finds the innermost box containing a line", () => {
    expect(flowBoxAtLine(CALL_TOOL, 85)).toBe("n1"); // inside the 4-statement action box (84–87)
    expect(flowBoxAtLine(CALL_TOOL, 97)).toBe("n8"); // inside the try (95–104): the statement, not the try
    expect(flowBoxAtLine(CALL_TOOL, 102)).toBe("n10"); // the comment line inside the except: the except box
    expect(flowBoxAtLine(CALL_TOOL, 92)).toBeNull(); // a blank line between boxes
    expect(flowBoxAtLine(CALL_TOOL, null)).toBeNull();
  });
});

describe("hover, click and search", () => {
  it("a box lights its arrows and their other ends; an arrow its two ends", () => {
    expect(flowConnections(CALL_TOOL, "n6")?.sort()).toEqual(["a5", "a6", "a9", "n10", "n5", "n6", "n7"]);
    expect(flowConnections(CALL_TOOL, "a9")).toEqual(["a9", "n6", "n10"]);
    expect(flowConnections(CALL_TOOL, "nope")).toBeNull();
    expect(flowConnections(CALL_TOOL, "a99")).toBeNull();
  });

  it("arrow ids are their positions", () => {
    expect(arrowAt(CALL_TOOL, "a2")).toEqual({ source: "n2", target: "n3", label: "yes" });
    expect(arrowAt(CALL_TOOL, "n2")).toBeUndefined();
  });

  it("a click opens the box's line; start opens the def line; end opens nothing", () => {
    expect(flowClickLine(CALL_TOOL, "n8")).toBe(97);
    expect(flowClickLine(CALL_TOOL, "start")).toBe(83);
    expect(flowClickLine(CALL_TOOL, "end")).toBeNull();
    expect(flowClickLine(CALL_TOOL, "a1")).toBeNull();
  });

  it("search matches the code, case-insensitively, in order", () => {
    expect(flowSearch(CALL_TOOL, "RAISE")).toEqual(["n4", "n12"]);
    expect(flowSearch(CALL_TOOL, "  ")).toEqual([]);
  });
});

describe("cards and text", () => {
  it("a box's card names its kind and lines, with notes for await and dead code", () => {
    expect(flowBoxCard(CALL_TOOL, node(CALL_TOOL, "n8"))).toMatchObject({
      title: "Step",
      subtitle: "line 97",
      docstring: "waits (await) here",
      footer: "click to open",
    });
    expect(flowBoxCard(CALL_TOOL, node(CALL_TOOL, "n1")).subtitle).toBe("lines 84–87");
    expect(flowBoxCard(CALL_TOOL, node(CALL_TOOL, "start"))).toMatchObject({
      subtitle: "Gateway.call_tool · lines 83–109",
      code: "async call_tool()",
      footer: "click to open the def line",
    });
    expect(flowBoxCard(CALL_TOOL, node(CALL_TOOL, "end"))).toMatchObject({ code: null, footer: null });
    const dead = chart(CASES, "unreachable_after_return");
    const never = dead.nodes.find((n) => n.unreachable);
    if (never === undefined) throw new Error("no unreachable box");
    expect(flowBoxCard(dead, never).docstring).toBe("never runs: no path from the start reaches it");
  });

  it("an arrow's card says where it goes and what its label means", () => {
    const yes = arrowAt(CALL_TOOL, "a11");
    if (yes === undefined) throw new Error("no arrow");
    expect(flowArrowCard(CALL_TOOL, yes)).toMatchObject({
      title: "if not is_mcp_connection_failure(error) → raise",
      subtitle: "yes",
      footer: "taken when the condition is true",
    });
    expect(flowArrowCard(CALL_TOOL, { source: "ghost", target: "end", label: "" }).title).toBe("ghost → end");
  });

  it.each([
    ["", "then"],
    ["no", "taken when the condition is false"],
    ["each", "runs the loop body, once per item"],
    ["done", "the loop has finished"],
    ["back", "back to the top of the loop"],
    ["raises", "the try block raised an exception this handler may catch"],
    ["no exception", "the try block finished without an exception"],
    ['case ["stop"] | ["halt"]', "taken when this case matches"],
    ["no case matched", "no case matched"],
    ["something new", "something new"],
  ])("explains the arrow label %j", (label, meaning) => {
    expect(arrowMeaning(label)).toBe(meaning);
  });

  it("a loop's text starts with ↻; an action box has one line per statement", () => {
    expect(flowText(node(chart(CASES, "for_with_break_continue_else"), "n1"))).toEqual(["↻ for item in items"]);
    expect(flowText(node(chart(CASES, "many_statements"), "n1"))).toEqual([
      "a = 1",
      "b = 2",
      "c = 3",
      "d = 4",
      "… 2 more",
    ]);
  });

  it("summarises a flowchart in the status line", () => {
    expect(flowSummary(CALL_TOOL)).toBe("Gateway.call_tool · lines 83–109 · 15 steps, 2 decisions");
    expect(flowSummary(chart(CASES, "for_with_break_continue_else"))).toBe(
      "for_with_break_continue_else · lines 29–38 · 8 steps, 2 decisions, 1 loop",
    );
    expect(flowSummary(chart(CASES, "unreachable_after_return"))).toBe(
      "unreachable_after_return · lines 103–105 · 2 steps, 1 never run",
    );
    expect(flowSummary(chart(GATEWAY, "Gateway.__init__"))).toBe("Gateway.__init__ · lines 60–61 · 1 step");
  });
});

describe("layout", () => {
  it("sizes boxes for their text, with room for pointed sides, round ends and the await tag", () => {
    const plain = flowBoxSize(node(CALL_TOOL, "n9"));
    expect(plain.height).toBe(FLOW_SIZES.lineHeight + 2 * FLOW_SIZES.paddingY);
    const four = flowBoxSize(node(CALL_TOOL, "n1"));
    expect(four.height).toBe(4 * FLOW_SIZES.lineHeight + 2 * FLOW_SIZES.paddingY);
    const label = "if upstream is None";
    const decision = flowBoxSize(node(CALL_TOOL, "n2"));
    expect(decision.width).toBe(
      Math.ceil(label.length * FLOW_SIZES.char + 2 * FLOW_SIZES.paddingX + 2 * FLOW_SIZES.tip),
    );
    const awaits = node(CALL_TOOL, "n8");
    expect(flowBoxSize(awaits).width - flowBoxSize({ ...awaits, awaits: false }).width).toBe(FLOW_SIZES.awaitTag);
    const end = flowBoxSize(node(CALL_TOOL, "end"));
    expect(end.width).toBe(Math.ceil(3 * FLOW_SIZES.char + 2 * FLOW_SIZES.paddingX + end.height / 2)); // round ends
    const tiny = flowBoxSize({ ...node(CALL_TOOL, "n9"), label: "x" });
    expect(tiny.width).toBe(FLOW_SIZES.minWidth);
  });

  it("gives elkjs every box, and a label only to labelled arrows", () => {
    const elk = flowToElk(CALL_TOOL);
    expect(elk.children?.map((c) => c.id)).toEqual(CALL_TOOL.nodes.map((n) => n.id));
    expect(elk.edges?.map((e) => e.labels?.[0]?.text ?? "")).toEqual(CALL_TOOL.edges.map((e) => e.label));
  });

  it.each([...GATEWAY, ...CASES].map((c) => [c.id, c] as const))(
    "lays out %s top to bottom, every arrow routed and labelled",
    async (_id, flow) => {
      const scene = await layoutFlowchart(flow);
      expect(scene.boxes).toHaveLength(flow.nodes.length);
      expect(scene.arrows).toHaveLength(flow.edges.length);
      const y = (id: string): number => scene.boxes.find((b) => b.id === id)?.y ?? NaN;
      expect(y("start")).toBeLessThan(y("end"));
      for (const arrow of scene.arrows) {
        expect(arrow.points.length).toBeGreaterThanOrEqual(2);
        expect(arrow.labelBox === null).toBe(arrow.label === "");
      }
      for (const box of scene.boxes) {
        expect(box.x + box.width).toBeLessThanOrEqual(scene.width);
        expect(box.y + box.height).toBeLessThanOrEqual(scene.height);
      }
    },
  );
});

describe("drawing", () => {
  it("draws arrows under boxes, each box with its shape, and code as text, never markup", async () => {
    const hostile: Flowchart = {
      ...CALL_TOOL,
      nodes: CALL_TOOL.nodes.map((n) => (n.id === "n9" ? { ...n, label: "<img src=x onerror=alert(1)>" } : n)),
    };
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const size = renderFlow(svg, await layoutFlowchart(hostile));
    expect(size.width).toBeGreaterThan(0);
    const world = svg.querySelector(".world");
    const kinds = [...(world?.children ?? [])].map((el) => el.getAttribute("class")?.split(" ")[0]);
    expect(kinds.indexOf("step")).toBeGreaterThan(kinds.lastIndexOf("flow-arrow")); // every arrow before any box
    expect(svg.querySelector('[data-id="start"] rect')?.getAttribute("rx")).toBe(
      String(Math.round((FLOW_SIZES.lineHeight + 2 * FLOW_SIZES.paddingY) * 5) / 10),
    ); // a pill: radius = half the height
    expect(svg.querySelector('[data-id="n2"] polygon')?.getAttribute("points")?.split(" ")).toHaveLength(6);
    expect(svg.querySelector('[data-id="n9"]')?.getAttribute("data-line")).toBe("98");
    expect(svg.querySelector('[data-id="start"]')?.hasAttribute("data-line")).toBe(false);
    expect(svg.querySelector("img")).toBeNull();
    expect(svg.querySelector('[data-id="n9"] .code')?.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(svg.querySelector('[data-id="n8"]')?.getAttribute("aria-label")).toBe(
      "step: result = await client.call_tool(tool_name, params.arguments or {}, meta=meta), line 97, awaits",
    );
    expect(svg.querySelector('[data-id="a2"]')?.classList.contains("arrow-yes")).toBe(true);
    expect(svg.querySelectorAll('[data-id="n1"] .code')).toHaveLength(4); // one text line per statement
    expect(svg.querySelector('[data-id="n1"] .code')?.getAttribute("text-anchor")).toBe("start");
  });

  it("marks unreachable boxes, and the arrows out of them", async () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    renderFlow(svg, await layoutFlowchart(chart(CASES, "unreachable_after_return")));
    const dead = [...svg.querySelectorAll(".unreachable")];
    expect(dead.map((el) => el.getAttribute("class")?.split(" ")[0])).toEqual(["flow-arrow", "step"]);
    expect(dead[1]?.getAttribute("aria-label")).toContain("never runs");
  });

  it("colours a label by its exact text: 'no exception' is not 'no'", async () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    renderFlow(svg, await layoutFlowchart(chart(CASES, "try_everything")));
    const toned = (label: string): string[] =>
      [...svg.querySelectorAll(".flow-arrow")]
        .filter((el) => el.getAttribute("aria-label") === label)
        .map((el) => el.getAttribute("class") ?? "");
    expect(toned("no exception")).toEqual(["flow-arrow"]);
    expect(toned("raises")).toEqual(["flow-arrow arrow-raises", "flow-arrow arrow-raises", "flow-arrow arrow-raises"]);
  });
});
