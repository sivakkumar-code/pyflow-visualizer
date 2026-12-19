// The analyzer's JSON, as TypeScript types: schema/filemap-1.schema.json and schema/error-1.schema.json.
// Output from another process is untrusted input, so parseAnalyzerOutput() checks the shape before anything uses it.

export const FILEMAP_SCHEMA = "pyflow.filemap/1";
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

export interface AnalyzerError {
  kind: "read" | "syntax";
  message: string;
  line: number | null;
  column: number | null;
}

export type ParsedOutput =
  { ok: true; fileMap: FileMap } | { ok: false; error: AnalyzerError } | { ok: false; error: null; problem: string }; // not something the analyzer would ever print

const SYMBOL_KINDS = new Set(["class", "function", "async_function", "method", "async_method"]);
const CALL_KINDS = new Set(["local", "import", "builtin", "unresolved"]);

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
  if (value.schema !== FILEMAP_SCHEMA) {
    return { ok: false, error: null, problem: `unknown schema ${JSON.stringify(value.schema)}` };
  }
  const problem = fileMapProblem(value);
  if (problem !== null) {
    return { ok: false, error: null, problem: `the file map has an unexpected shape: ${problem}` };
  }
  return { ok: true, fileMap: value as unknown as FileMap };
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
