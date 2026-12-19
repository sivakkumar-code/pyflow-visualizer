// Runs the analyzer with the user's Python, safely.
//
// Why each choice (see docs/steps/03-bridge.md for the demonstration):
// - cwd = the analyzer's own folder: `python -m` puts the current folder first on the import path, so running from
//   the user's workspace would let a file there named json.py replace the real json module and run its code.
// - -E: ignore PYTHONPATH, PYTHONSTARTUP and other PYTHON* variables that could redirect imports.
// - -s, -S: no user site-packages, no site module (.pth files run code at startup); the analyzer is stdlib only.
// - -B: don't write .pyc files into the installed extension.
// - execFile, no shell: the file path is one argument and can never be read as a command.
import { execFile } from "node:child_process";

export const PYTHON_FLAGS = ["-B", "-E", "-s", "-S"] as const;

export interface RunOptions {
  python: string; // the interpreter: a path, or a command on PATH such as "python3"
  analyzerDir: string; // the folder that contains the pyflow_analyzer package (also the working folder)
  args: readonly string[]; // after the flags, e.g. ["-m", "pyflow_analyzer", "filemap", file]
  timeoutMs: number;
  maxOutputBytes: number;
}

/** Arguments to run the analyzer: `-m pyflow_analyzer ...` */
export function analyzerArgs(...args: string[]): string[] {
  return ["-m", "pyflow_analyzer", ...args];
}

/** A version check that runs on ANY Python (2.x included), unlike the analyzer, which needs 3.10+ to even load. */
export const VERSION_CHECK_ARGS = ["-c", "import sys; sys.stdout.write('%d.%d.%d' % tuple(sys.version_info[:3]))"];

export type RunResult =
  | { kind: "exited"; code: number; stdout: string; stderr: string } // ran to the end (any exit code)
  | { kind: "not-found" } // no such interpreter
  | { kind: "timeout" }
  | { kind: "too-much-output" }
  | { kind: "failed-to-start"; message: string };

export function runPython(options: RunOptions): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      options.python,
      [...PYTHON_FLAGS, ...options.args],
      {
        cwd: options.analyzerDir,
        timeout: options.timeoutMs,
        maxBuffer: options.maxOutputBytes,
        encoding: "utf8",
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ kind: "exited", code: 0, stdout, stderr });
          return;
        }
        resolve(classify(error, stdout, stderr));
      },
    );
  });
}

interface ExecError extends Error {
  code?: number | string | null;
  killed?: boolean;
  signal?: NodeJS.Signals | null;
}

function classify(error: ExecError, stdout: string, stderr: string): RunResult {
  if (error.code === "ENOENT") return { kind: "not-found" };
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return { kind: "too-much-output" };
  if (error.killed === true && error.signal === "SIGTERM") return { kind: "timeout" };
  if (typeof error.code === "number") return { kind: "exited", code: error.code, stdout, stderr };
  return { kind: "failed-to-start", message: error.message };
}
