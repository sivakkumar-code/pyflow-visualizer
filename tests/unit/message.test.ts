import { describe, expect, it } from "vitest";

import type { Outcome } from "../../src/analyzer/analyze";
import type { FileMap } from "../../src/analyzer/protocol";
import { editorProblem, outcomeMessage, summarize } from "../../src/message";

const python = { languageId: "python", fileName: "src/app.py", isSavedFile: true };

describe("editorProblem", () => {
  it("is null for a saved Python file in a trusted workspace", () => {
    expect(editorProblem(python, true)).toBeNull();
  });

  it.each([
    ["an untrusted workspace", python, false, "only in trusted workspaces"],
    ["no editor", undefined, true, "open a Python file first"],
    ["another language", { ...python, languageId: "markdown", fileName: "README.md" }, true, "README.md is markdown"],
    ["an unsaved editor", { ...python, fileName: "Untitled-1", isSavedFile: false }, true, "save Untitled-1 first"],
  ])("explains %s", (_label, editor, trusted, text) => {
    const message = editorProblem(editor, trusted);
    expect(message?.kind).toBe("warning");
    expect(message?.text).toContain(text);
  });
});

function fileMap(symbols: FileMap["symbols"], calls: FileMap["calls"]): FileMap {
  return {
    schema: "pyflow.filemap/1",
    analyzer: "0.0.1",
    path: "a.py",
    lines: 1,
    docstring: null,
    imports: [],
    symbols,
    calls,
  };
}

const symbol = (id: string, kind: FileMap["symbols"][number]["kind"]): FileMap["symbols"][number] => ({
  id,
  kind,
  name: id,
  parent: null,
  line: 1,
  end_line: 1,
  decorators: [],
  docstring: null,
  params: [],
  returns: null,
  bases: [],
});

const call = (kind: FileMap["calls"][number]["kind"]): FileMap["calls"][number] => ({
  caller: "f",
  callee: "g",
  kind,
  target: null,
  line: 1,
  awaited: false,
});

describe("summarize", () => {
  it("counts classes, functions and calls, and calls into the file", () => {
    const map = fileMap(
      [symbol("A", "class"), symbol("A.m", "method"), symbol("f", "function"), symbol("g", "async_function")],
      [call("local"), call("import"), call("builtin")],
    );
    expect(summarize(map)).toBe("1 class, 3 functions and methods, and 3 calls (1 to code in this file)");
  });

  it("uses singular words for one, and says 'no calls'", () => {
    expect(summarize(fileMap([symbol("f", "function")], []))).toBe("0 classes, 1 function or method, and no calls");
  });
});

describe("outcomeMessage", () => {
  const interpreter = { path: "/usr/bin/python3", source: "default" } as const;
  const cases: [string, Outcome, "info" | "warning" | "error", string][] = [
    ["ok", { kind: "ok", fileMap: fileMap([], []), python: "3.14.2", durationMs: 12 }, "info", "app.py has 0 classes"],
    [
      "too big",
      { kind: "too-big", bytes: 2_621_440, limitBytes: 1_048_576 },
      "warning",
      "is 2.5 MB, over the 1 MB limit",
    ],
    ["too big, in KB", { kind: "too-big", bytes: 3_000, limitBytes: 2_048 }, "warning", "is 3 KB, over the 2 KB limit"],
    ["no python (default)", { kind: "no-python", interpreter }, "error", "Install Python 3.10 or newer"],
    [
      "no python (setting)",
      { kind: "no-python", interpreter: { path: "/x", source: "setting" } },
      "error",
      '"pyflow.pythonPath": /x',
    ],
    [
      "no python (Python extension)",
      { kind: "no-python", interpreter: { path: "/venv/python", source: "python-extension" } },
      "error",
      "selected in the Python extension: /venv/python",
    ],
    ["too old", { kind: "python-too-old", interpreter, version: "3.8.10" }, "error", "is Python 3.8.10"],
    ["timeout", { kind: "timeout", seconds: 10 }, "warning", "longer than 10 seconds"],
    ["one second", { kind: "timeout", seconds: 1 }, "warning", "longer than 1 second ("],
    [
      "invalid Python",
      { kind: "invalid-python", error: { kind: "syntax", message: "invalid syntax", line: 3, column: 7 } },
      "warning",
      "isn't valid Python (line 3): invalid syntax.",
    ],
    [
      "invalid Python, no line",
      { kind: "invalid-python", error: { kind: "syntax", message: "null bytes", line: null, column: null } },
      "warning",
      "isn't valid Python: null bytes.",
    ],
    [
      "unreadable",
      {
        kind: "unreadable",
        error: { kind: "read", message: "cannot read a.py: Permission denied", line: null, column: null },
      },
      "error",
      "cannot read a.py: Permission denied.",
    ],
    ["failed", { kind: "failed", detail: "Traceback" }, "error", '"PyFlow" output panel'],
  ];

  it.each(cases)("%s", (_label, outcome, kind, text) => {
    const message = outcomeMessage("src/app.py", outcome);
    expect(message.kind).toBe(kind);
    expect(message.text).toContain(text);
  });

  it("never shows a technical detail to the user", () => {
    expect(outcomeMessage("a.py", { kind: "failed", detail: "Traceback: secret stack" }).text).not.toContain(
      "Traceback",
    );
  });
});
