// The analyzer's JSON, as TypeScript types: schema/analysis-1.schema.json (which holds filemap-1 and flowchart-1) and
// schema/error-1.schema.json. Output from another process is untrusted input, so parseAnalyzerOutput() checks the
// shape before anything uses it.

export const ANALYSIS_SCHEMA = "pyflow.analysis/1";
export const FILEMAP_SCHEMA = "pyflow.filemap/1";
export const FLOWCHART_SCHEMA = "pyflow.flowchart/1";
export const ERROR_SCHEMA = "pyflow.error/1";

export type SymbolKind = "class" | "function" | "async_function" | "method" | "async_method";
export type CallKind = "local" | "import" | "builtin" | "unresolved";

export interface ImportedName {
  name: string;
  alias: string | null;
}

export interface Import {
  kind: "import" | "from";
  module: string;
  level: number;
  names: ImportedName[];
  line: number;
}

export interface PySymbol {
  id: string;
  kind: SymbolKind;
  name: string;
  parent: string | null;
  line: number;
  end_line: number;
  decorators: string[];
  docstring: string | null;
  params: string[];
  returns: string | null;
  bases: string[];
}

export interface Call {
  caller: string;
  callee: string;
  kind: CallKind;
  target: string | null;
  line: number;
  awaited: boolean;
}

export interface FileMap {
  schema: typeof FILEMAP_SCHEMA;
  analyzer: string;
  path: string;
  lines: number;
  docstring: string | null;
  imports: Import[];
  symbols: PySymbol[];
  calls: Call[];
}

export type FlowNodeKind =
  | "start"
  | "end"
  | "action"
  | "decision"
  | "loop"
  | "with"
  | "try"
  | "except"
  | "finally"
  | "return"
  | "raise"
  | "break"
  | "continue";

export interface FlowNode {
  id: string; // "start", "end", or "n1", "n2", ...
  kind: FlowNodeKind;
  label: string; // the code as written; an action box has one line per statement ("\n" between them)
  line: number | null; // null for start and end
  end_line: number | null;
  awaits: boolean;
  unreachable: boolean;
}

export interface FlowEdge {
  source: string;
  target: string;
  label: string; // "" for plain flow; yes/no, each/done, back, raises, no exception, case ..., no case matched
}

export interface Flowchart {
  id: string; // the same id as the function's symbol in the file map
  name: string;
  line: number;
  end_line: number;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export interface FileFlowcharts {
  schema: typeof FLOWCHART_SCHEMA;
  analyzer: string;
  path: string;
  functions: Flowchart[];
}

/** Both views of one file, from one read of it. */
export interface Analysis {
  fileMap: FileMap;
  flowcharts: FileFlowcharts;
}

export interface AnalyzerError {
  kind: "read" | "syntax";
  message: string;
  line: number | null;
  column: number | null;
}

export type ParsedOutput =
  { ok: true; analysis: Analysis } | { ok: false; error: AnalyzerError } | { ok: false; error: null; problem: string }; // not something the analyzer would ever print

const SYMBOL_KINDS = new Set(["class", "function", "async_function", "method", "async_method"]);
const CALL_KINDS = new Set(["local", "import", "builtin", "unresolved"]);
const FLOW_NODE_KINDS = new Set<string>([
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
] satisfies FlowNodeKind[]);

export function parseAnalyzerOutput(stdout: string): ParsedOutput {
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    return { ok: false, error: null, problem: "the analyzer's output is not JSON" };
  }
  if (!isRecord(value)) {
    return { ok: false, error: null, problem: "the analyzer's output is not a JSON object" };
  }
  if (value.schema === ERROR_SCHEMA) {
    const error = value.error;
    if (isRecord(error) && isAnalyzerError(error)) {
      return { ok: false, error };
    }
    return { ok: false, error: null, problem: "the analyzer's error has an unexpected shape" };
  }
  if (value.schema !== ANALYSIS_SCHEMA) {
    return { ok: false, error: null, problem: `unknown schema ${JSON.stringify(value.schema)}` };
  }
  const { filemap, flowcharts } = value;
  if (!isRecord(filemap) || filemap.schema !== FILEMAP_SCHEMA) {
    return { ok: false, error: null, problem: "the analysis has no file map" };
  }
  if (!isRecord(flowcharts) || flowcharts.schema !== FLOWCHART_SCHEMA) {
    return { ok: false, error: null, problem: "the analysis has no flowcharts" };
  }
  const mapProblem = fileMapProblem(filemap);
  if (mapProblem !== null) {
    return { ok: false, error: null, problem: `the file map has an unexpected shape: ${mapProblem}` };
  }
  const flowProblem = flowchartsProblem(flowcharts);
  if (flowProblem !== null) {
    return { ok: false, error: null, problem: `the flowcharts have an unexpected shape: ${flowProblem}` };
  }
  return {
    ok: true,
    analysis: { fileMap: filemap as unknown as FileMap, flowcharts: flowcharts as unknown as FileFlowcharts },
  };
}

// ---------- shape checks (only what the extension relies on; the JSON Schema is the full contract) ----------

function fileMapProblem(value: Record<string, unknown>): string | null {
  if (typeof value.path !== "string") return "path";
  if (!isCount(value.lines)) return "lines";
  if (!isStringOrNull(value.docstring)) return "docstring";
  if (!Array.isArray(value.imports) || !value.imports.every(isImport)) return "imports";
  if (!Array.isArray(value.symbols) || !value.symbols.every(isSymbol)) return "symbols";
  if (!Array.isArray(value.calls) || !value.calls.every(isCall)) return "calls";
  return null;
}

function isImport(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.kind === "import" || value.kind === "from") &&
    typeof value.module === "string" &&
    isCount(value.level) &&
    Array.isArray(value.names) &&
    value.names.every((n) => isRecord(n) && typeof n.name === "string" && isStringOrNull(n.alias)) &&
    isLine(value.line)
  );
}

function isSymbol(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.kind === "string" &&
    SYMBOL_KINDS.has(value.kind) &&
    typeof value.name === "string" &&
    isStringOrNull(value.parent) &&
    isLine(value.line) &&
    isLine(value.end_line) &&
    isStringArray(value.decorators) &&
    isStringOrNull(value.docstring) &&
    isStringArray(value.params) &&
    isStringOrNull(value.returns) &&
    isStringArray(value.bases)
  );
}

function isCall(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.caller === "string" &&
    typeof value.callee === "string" &&
    typeof value.kind === "string" &&
    CALL_KINDS.has(value.kind) &&
    isStringOrNull(value.target) &&
    isLine(value.line) &&
    typeof value.awaited === "boolean"
  );
}

function flowchartsProblem(value: Record<string, unknown>): string | null {
  if (typeof value.path !== "string") return "path";
  if (!Array.isArray(value.functions)) return "functions";
  for (const chart of value.functions) {
    const problem = flowchartProblem(chart);
    if (problem !== null) {
      const id = isRecord(chart) && typeof chart.id === "string" ? chart.id : "?";
      return `${id}: ${problem}`;
    }
  }
  return null;
}

function flowchartProblem(chart: unknown): string | null {
  if (!isRecord(chart)) return "not an object";
  if (typeof chart.id !== "string" || typeof chart.name !== "string") return "id";
  if (!isLine(chart.line) || !isLine(chart.end_line)) return "line";
  if (!Array.isArray(chart.nodes) || !chart.nodes.every(isFlowNode)) return "nodes";
  if (!Array.isArray(chart.edges) || !chart.edges.every(isFlowEdge)) return "edges";
  // every arrow must join two boxes of this flowchart: the drawing code relies on it
  const ids = new Set(chart.nodes.map((node) => (node as FlowNode).id));
  if (ids.size !== chart.nodes.length) return "duplicate box id";
  if (!ids.has("start") || !ids.has("end")) return "no start or end";
  if (!chart.edges.every((edge) => ids.has((edge as FlowEdge).source) && ids.has((edge as FlowEdge).target))) {
    return "an arrow to a box that doesn't exist";
  }
  return null;
}

function isFlowNode(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.kind === "string" &&
    FLOW_NODE_KINDS.has(value.kind) &&
    typeof value.label === "string" &&
    (value.line === null || isLine(value.line)) &&
    (value.end_line === null || isLine(value.end_line)) &&
    typeof value.awaits === "boolean" &&
    typeof value.unreachable === "boolean"
  );
}

function isFlowEdge(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.source === "string" &&
    typeof value.target === "string" &&
    typeof value.label === "string"
  );
}

function isAnalyzerError(value: Record<string, unknown>): value is Record<string, unknown> & AnalyzerError {
  return (
    (value.kind === "read" || value.kind === "syntax") &&
    typeof value.message === "string" &&
    (value.line === null || isLine(value.line)) &&
    (value.column === null || isCount(value.column))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringOrNull(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isStringArray(value: unknown): boolean {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isLine(value: unknown): boolean {
  return isCount(value) && (value as number) >= 1;
}
