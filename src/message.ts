// What "PyFlow: Show" tells the user. Plain functions, kept apart from the VS Code API so they can be unit-tested.
import type { Outcome } from "./analyzer/analyze";
import type { InterpreterSource } from "./analyzer/interpreter";
import type { FileMap } from "./analyzer/protocol";

export interface EditorInfo {
  languageId: string; // VS Code's language id, "python" for .py files
  fileName: string; // shown to the user (relative to the workspace when possible)
  isSavedFile: boolean; // false for a new, never-saved editor ("Untitled-1")
}

export interface ShowMessage {
  kind: "info" | "warning" | "error";
  text: string;
}

/** Why the active editor can't be analyzed, or null if it can. */
export function editorProblem(editor: EditorInfo | undefined, workspaceTrusted: boolean): ShowMessage | null {
  if (!workspaceTrusted) {
    return { kind: "warning", text: "PyFlow runs Python to read your code, so it works only in trusted workspaces." };
  }
  if (editor === undefined) {
    return { kind: "warning", text: "PyFlow: open a Python file first." };
  }
  if (editor.languageId !== "python") {
    return { kind: "warning", text: `PyFlow works on Python files. ${editor.fileName} is ${editor.languageId}.` };
  }
  if (!editor.isSavedFile) {
    return { kind: "warning", text: `PyFlow: save ${editor.fileName} first. PyFlow reads the file from disk.` };
  }
  return null;
}

/** What to tell the user when the analysis didn't succeed. (Success is shown as the picture, not as a message.) */
export function outcomeMessage(fileName: string, outcome: Exclude<Outcome, { kind: "ok" }>): ShowMessage {
  switch (outcome.kind) {
    case "too-big":
      return {
        kind: "warning",
        text: `PyFlow: ${fileName} is ${size(outcome.bytes)}, over the ${size(outcome.limitBytes)} limit (setting "pyflow.maxFileSizeKB").`,
      };
    case "no-python":
      return { kind: "error", text: noPythonText(outcome.interpreter.source, outcome.interpreter.path) };
    case "python-too-old":
      return {
        kind: "error",
        text: `PyFlow needs Python 3.10 or newer, but ${outcome.interpreter.path} is Python ${outcome.version}. Select a newer interpreter, or set "pyflow.pythonPath".`,
      };
    case "timeout":
      return {
        kind: "warning",
        text: `PyFlow: reading ${fileName} took longer than ${plural(outcome.seconds, "second")} (setting "pyflow.timeoutSeconds").`,
      };
    case "invalid-python": {
      const where = outcome.error.line === null ? "" : ` (line ${String(outcome.error.line)})`;
      return { kind: "warning", text: `PyFlow: ${fileName} isn't valid Python${where}: ${outcome.error.message}.` };
    }
    case "unreadable":
      return { kind: "error", text: `PyFlow: ${outcome.error.message}.` };
    case "failed":
      return {
        kind: "error",
        text: 'PyFlow\'s analyzer failed unexpectedly. The details are in the "PyFlow" output panel.',
      };
  }
}

/** "2 classes, 9 functions and methods, and 37 calls (5 to code in this file)" */
export function summarize(fileMap: FileMap): string {
  const classes = fileMap.symbols.filter((s) => s.kind === "class").length;
  const functions = fileMap.symbols.length - classes;
  const calls = fileMap.calls.length;
  const local = fileMap.calls.filter((c) => c.kind === "local").length;
  const callsText = calls === 0 ? "no calls" : `${plural(calls, "call")} (${String(local)} to code in this file)`;
  return `${plural(classes, "class", "classes")}, ${plural(functions, "function or method", "functions and methods")}, and ${callsText}`;
}

function noPythonText(source: InterpreterSource, path: string): string {
  switch (source) {
    case "setting":
      return `PyFlow can't run the Python set in "pyflow.pythonPath": ${path}.`;
    case "python-extension":
      return `PyFlow can't run the interpreter selected in the Python extension: ${path}.`;
    case "default":
      return `PyFlow can't find Python ("${path}"). Install Python 3.10 or newer, select an interpreter with the Python extension, or set "pyflow.pythonPath".`;
  }
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function size(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`; // "1 MB", "2.5 MB"
  return `${String(Math.round(bytes / 1024))} KB`;
}
