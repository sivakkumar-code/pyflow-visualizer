// From "this file, this interpreter" to one Outcome. No VS Code API here, so it's unit-testable with real processes.
import { stat } from "node:fs/promises";

import type { Interpreter } from "./interpreter";
import { type Analysis, type AnalyzerError, parseAnalyzerOutput } from "./protocol";
import { analyzerArgs, type RunResult, runPython, VERSION_CHECK_ARGS } from "./runner";

export const MIN_PYTHON = [3, 10] as const;
const PROBE_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export interface AnalyzeRequest {
  file: string; // absolute path of the .py file
  interpreter: Interpreter;
  analyzerDir: string;
  timeoutMs: number;
  maxFileBytes: number;
}

export type Outcome =
  | { kind: "ok"; analysis: Analysis; python: string; durationMs: number }
  | { kind: "too-big"; bytes: number; limitBytes: number }
  | { kind: "no-python"; interpreter: Interpreter }
  | { kind: "python-too-old"; interpreter: Interpreter; version: string }
  | { kind: "timeout"; seconds: number }
  | { kind: "invalid-python"; error: AnalyzerError } // the file isn't valid Python (analyzer error kind "syntax")
  | { kind: "unreadable"; error: AnalyzerError } // analyzer error kind "read"
  | { kind: "failed"; detail: string }; // anything unexpected; `detail` goes to the log, not the user

interface Probe {
  python: string; // e.g. "3.14.2"
}

/** Runs analyses; remembers each interpreter's version check so it runs once per interpreter, not once per file. */
export class Analyzer {
  private readonly probes = new Map<string, Promise<Probe | Outcome>>();

  /** Forget the version checks, e.g. after the user changes interpreter or settings. */
  reset(): void {
    this.probes.clear();
  }

  async analyze(request: AnalyzeRequest): Promise<Outcome> {
    const started = Date.now();
    let bytes: number;
    try {
      bytes = (await stat(request.file)).size;
    } catch (error) {
      return { kind: "failed", detail: `cannot read ${request.file}: ${String(error)}` };
    }
    if (bytes > request.maxFileBytes) {
      return { kind: "too-big", bytes, limitBytes: request.maxFileBytes };
    }

    const probe = await this.probe(request);
    if ("kind" in probe) return probe;

    const run = await runPython({
      python: request.interpreter.path,
      analyzerDir: request.analyzerDir,
      args: analyzerArgs("analyze", request.file), // the file map and the flowcharts, from one read of the file
      timeoutMs: request.timeoutMs,
      maxOutputBytes: MAX_OUTPUT_BYTES,
    });
    if (run.kind !== "exited") return runProblem(run, request);

    const parsed = parseAnalyzerOutput(run.stdout);
    if (parsed.ok) {
      return { kind: "ok", analysis: parsed.analysis, python: probe.python, durationMs: Date.now() - started };
    }
    if (parsed.error === null) {
      return {
        kind: "failed",
        detail: `${parsed.problem} (exit ${String(run.code)}): ${tail(run.stderr || run.stdout)}`,
      };
    }
    return parsed.error.kind === "syntax"
      ? { kind: "invalid-python", error: parsed.error }
      : { kind: "unreadable", error: parsed.error };
  }

  private probe(request: AnalyzeRequest): Promise<Probe | Outcome> {
    const key = request.interpreter.path;
    let probe = this.probes.get(key);
    if (probe === undefined) {
      probe = runProbe(request);
      this.probes.set(key, probe);
      // a failed check isn't remembered: the user may install Python or fix the setting and try again
      void probe.then((result) => {
        if ("kind" in result) this.probes.delete(key);
      });
    }
    return probe;
  }
}

async function runProbe(request: AnalyzeRequest): Promise<Probe | Outcome> {
  const run = await runPython({
    python: request.interpreter.path,
    analyzerDir: request.analyzerDir,
    args: VERSION_CHECK_ARGS, // works on any Python, so an old one is reported as old, not as a crash
    timeoutMs: PROBE_TIMEOUT_MS,
    maxOutputBytes: 64 * 1024,
  });
  if (run.kind !== "exited") return runProblem(run, { ...request, timeoutMs: PROBE_TIMEOUT_MS });

  const version = run.stdout.trim();
  if (run.code !== 0 || !/^\d+\.\d+\.\d+$/.test(version)) {
    return {
      kind: "failed",
      detail: `${request.interpreter.path} didn't report a Python version (exit ${String(run.code)}): ${tail(run.stderr || run.stdout)}`,
    };
  }
  if (!atLeast(version, MIN_PYTHON)) {
    return { kind: "python-too-old", interpreter: request.interpreter, version };
  }
  return { python: version };
}

/** What went wrong when Python didn't run to the end. */
function runProblem(run: Exclude<RunResult, { kind: "exited" }>, request: AnalyzeRequest): Outcome {
  switch (run.kind) {
    case "not-found":
      return { kind: "no-python", interpreter: request.interpreter };
    case "timeout":
      return { kind: "timeout", seconds: request.timeoutMs / 1000 };
    case "too-much-output":
      return { kind: "failed", detail: "the analyzer printed more than 64 MB" };
    case "failed-to-start":
      return { kind: "failed", detail: `could not start ${request.interpreter.path}: ${run.message}` };
  }
}

/** "3.10.4" >= [3, 10] */
export function atLeast(version: string, minimum: readonly [number, number]): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major > minimum[0] || (major === minimum[0] && minor >= minimum[1]);
}

function tail(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > 500 ? `…${trimmed.slice(-500)}` : trimmed;
}
