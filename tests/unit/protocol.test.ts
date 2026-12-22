// The contract between the two halves: the TypeScript parser must accept exactly what the Python analyzer prints.
// The golden files are the analyzer's real output (tests/fixtures/expected/), so a change on either side that
// breaks the other fails here.
import { readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseAnalyzerOutput } from "../../src/analyzer/protocol";
import { EXPECTED, goldenAnalysis, goldenAnalysisText } from "./golden";

const fixtures = readdirSync(EXPECTED)
  .filter((name) => name.endsWith(".filemap.json"))
  .map((name) => name.replace(".filemap.json", ""));

/** A valid analysis with one tiny flowchart, to break one field at a time. */
function analysis(change: { filemap?: object; flowcharts?: object; chart?: object } = {}): string {
  const chart = {
    id: "f",
    name: "f",
    line: 1,
    end_line: 2,
    nodes: [
      { id: "start", kind: "start", label: "f()", line: null, end_line: null, awaits: false, unreachable: false },
      { id: "n1", kind: "return", label: "return 1", line: 2, end_line: 2, awaits: false, unreachable: false },
      { id: "end", kind: "end", label: "end", line: null, end_line: null, awaits: false, unreachable: false },
    ],
    edges: [
      { source: "start", target: "n1", label: "" },
      { source: "n1", target: "end", label: "" },
    ],
    ...change.chart,
  };
  return JSON.stringify({
    schema: "pyflow.analysis/1",
    analyzer: "0.0.1",
    filemap: {
      schema: "pyflow.filemap/1",
      analyzer: "0.0.1",
      path: "a.py",
      lines: 2,
      docstring: null,
      imports: [],
      symbols: [],
      calls: [],
      ...change.filemap,
    },
    flowcharts: {
      schema: "pyflow.flowchart/1",
      analyzer: "0.0.1",
      path: "a.py",
      functions: [chart],
      ...change.flowcharts,
    },
  });
}

describe("parseAnalyzerOutput", () => {
  it.each(fixtures)("accepts the analyzer's real output: %s", (name) => {
    expect(parseAnalyzerOutput(goldenAnalysisText(name)).ok).toBe(true);
  });

  it("accepts the small valid analysis the other tests break", () => {
    expect(parseAnalyzerOutput(analysis()).ok).toBe(true);
  });

  it("reads the gateway's symbols with their kinds and lines", () => {
    const callTool = goldenAnalysis("agentshield_gateway_server").fileMap.symbols.find(
      (s) => s.id === "Gateway.call_tool",
    );
    expect(callTool).toMatchObject({ kind: "async_method", line: 83, end_line: 109 });
  });

  it("reads each function's flowchart, with the same id as in the file map", () => {
    const { fileMap, flowcharts } = goldenAnalysis("agentshield_gateway_server");
    const chart = flowcharts.functions.find((f) => f.id === "Gateway.call_tool");
    expect(chart).toMatchObject({ name: "call_tool", line: 83, end_line: 109 });
    expect(chart?.nodes[0]).toMatchObject({ id: "start", kind: "start" });
    const functionIds = fileMap.symbols.filter((s) => s.kind !== "class").map((s) => s.id);
    expect(flowcharts.functions.map((f) => f.id).sort()).toEqual([...functionIds].sort());
  });

  it("returns the analyzer's own error document as an error", () => {
    const stdout = JSON.stringify({
      schema: "pyflow.error/1",
      error: { kind: "syntax", message: "invalid syntax", line: 2, column: 12 },
    });
    expect(parseAnalyzerOutput(stdout)).toEqual({
      ok: false,
      error: { kind: "syntax", message: "invalid syntax", line: 2, column: 12 },
    });
  });

  it.each([
    ["not JSON", "Traceback (most recent call last):", "not JSON"],
    ["an array", "[]", "not a JSON object"],
    ["an unknown schema", '{"schema": "pyflow.analysis/2"}', 'unknown schema "pyflow.analysis/2"'],
    ["a bare file map (the older command)", '{"schema": "pyflow.filemap/1"}', 'unknown schema "pyflow.filemap/1"'],
    ["a malformed error", '{"schema": "pyflow.error/1", "error": {"kind": "boom"}}', "unexpected shape"],
    ["no file map", '{"schema": "pyflow.analysis/1", "flowcharts": {}}', "the analysis has no file map"],
    [
      "no flowcharts",
      '{"schema": "pyflow.analysis/1", "filemap": {"schema": "pyflow.filemap/1"}}',
      "the analysis has no flowcharts",
    ],
  ])("rejects %s with a reason", (_label, stdout, problem) => {
    const parsed = parseAnalyzerOutput(stdout);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error === null && parsed.problem).toContain(problem);
  });

  it.each([
    ["path", { path: 1 }],
    ["lines", { lines: -1 }],
    ["docstring", { docstring: 5 }],
    ["imports", { imports: [{ kind: "import", module: "", level: 0, names: [{ name: 1 }], line: 1 }] }],
    ["symbols", { symbols: [{ id: "f", kind: "lambda" }] }],
    ["calls", { calls: [{ caller: "f", callee: "g", kind: "local", target: null, line: 0, awaited: false }] }],
  ])("names the first wrong field of the file map: %s", (field, filemap) => {
    const parsed = parseAnalyzerOutput(analysis({ filemap }));
    expect(!parsed.ok && parsed.error === null && parsed.problem).toBe(
      `the file map has an unexpected shape: ${field}`,
    );
  });

  it.each([
    ["path", { path: null }, "path"],
    ["functions", { functions: {} }, "functions"],
    ["a function that isn't an object", { functions: [7] }, "?: not an object"],
  ])("names what's wrong with the flowcharts: %s", (_label, flowcharts, problem) => {
    const parsed = parseAnalyzerOutput(analysis({ flowcharts }));
    expect(!parsed.ok && parsed.error === null && parsed.problem).toBe(
      `the flowcharts have an unexpected shape: ${problem}`,
    );
  });

  const box = { id: "n1", kind: "action", label: "x", line: 1, end_line: 1, awaits: false, unreachable: false };
  it.each([
    ["id", { name: 3 }],
    ["line", { line: 0 }],
    ["nodes", { nodes: [{ ...box, kind: "goto" }] }],
    ["nodes", { nodes: [{ ...box, unreachable: "no" }] }],
    ["edges", { edges: [{ source: "start", target: "end" }] }],
    ["duplicate box id", { nodes: [box, box] }],
    ["no start or end", { nodes: [box], edges: [] }],
    ["an arrow to a box that doesn't exist", { edges: [{ source: "start", target: "n9", label: "" }] }],
  ])("checks each flowchart: %s", (problem, chart) => {
    const parsed = parseAnalyzerOutput(analysis({ chart }));
    expect(!parsed.ok && parsed.error === null && parsed.problem).toBe(
      `the flowcharts have an unexpected shape: f: ${problem}`,
    );
  });
});
