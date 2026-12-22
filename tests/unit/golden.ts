// The analyzer's real output for each fixture (tests/fixtures/expected/), for tests that need real data. The two
// golden files of a fixture are put together the way `analyze` prints them, then read by the extension's own parser.
import { readFileSync } from "node:fs";
import path from "node:path";

import { type Analysis, type FileFlowcharts, type FileMap, parseAnalyzerOutput } from "../../src/analyzer/protocol";

export const EXPECTED = path.join(import.meta.dirname, "../fixtures/expected");

/** What `python -m pyflow_analyzer analyze tests/fixtures/<name>.py` prints, as text. */
export function goldenAnalysisText(name: string): string {
  const read = (suffix: string): unknown =>
    JSON.parse(readFileSync(path.join(EXPECTED, `${name}.${suffix}.json`), "utf8"));
  const filemap = read("filemap") as { analyzer: string };
  return JSON.stringify({
    schema: "pyflow.analysis/1",
    analyzer: filemap.analyzer,
    filemap,
    flowcharts: read("flowchart"),
  });
}

export function goldenAnalysis(name: string): Analysis {
  const parsed = parseAnalyzerOutput(goldenAnalysisText(name));
  if (!parsed.ok) throw new Error(`${name}: ${parsed.error === null ? parsed.problem : parsed.error.message}`);
  return parsed.analysis;
}

export function golden(name: string): FileMap {
  return goldenAnalysis(name).fileMap;
}

export function goldenFlowcharts(name: string): FileFlowcharts {
  return goldenAnalysis(name).flowcharts;
}
