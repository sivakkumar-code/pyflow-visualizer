// The contract between the two halves: the TypeScript parser must accept exactly what the Python analyzer prints.
// The golden files are the analyzer's real output (tests/fixtures/expected/), so a change on either side that
// breaks the other fails here.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseAnalyzerOutput } from "../../src/analyzer/protocol";

const EXPECTED = path.join(import.meta.dirname, "../fixtures/expected");
const goldenFiles = readdirSync(EXPECTED).filter((name) => name.endsWith(".filemap.json"));

describe("parseAnalyzerOutput", () => {
  it.each(goldenFiles)("accepts the analyzer's real output: %s", (name) => {
    const parsed = parseAnalyzerOutput(readFileSync(path.join(EXPECTED, name), "utf8"));
    expect(parsed.ok).toBe(true);
  });

  it("reads the gateway's symbols with their kinds and lines", () => {
    const parsed = parseAnalyzerOutput(
      readFileSync(path.join(EXPECTED, "agentshield_gateway_server.filemap.json"), "utf8"),
    );
    if (!parsed.ok) throw new Error("expected a file map");
    const callTool = parsed.fileMap.symbols.find((s) => s.id === "Gateway.call_tool");
    expect(callTool).toMatchObject({ kind: "async_method", line: 83, end_line: 109 });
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
    ["an unknown schema", '{"schema": "pyflow.filemap/2"}', 'unknown schema "pyflow.filemap/2"'],
    ["a malformed error", '{"schema": "pyflow.error/1", "error": {"kind": "boom"}}', "unexpected shape"],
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
  ])("names the first wrong field: %s", (field, override) => {
    const valid = { schema: "pyflow.filemap/1", analyzer: "0.0.1", path: "a.py", lines: 0, docstring: null };
    const parsed = parseAnalyzerOutput(JSON.stringify({ ...valid, imports: [], symbols: [], calls: [], ...override }));
    expect(!parsed.ok && parsed.error === null && parsed.problem).toBe(
      `the file map has an unexpected shape: ${field}`,
    );
  });
});
