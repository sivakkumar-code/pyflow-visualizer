import { describe, expect, it } from "vitest";

import { showMessage } from "../../src/message";

describe("showMessage", () => {
  it("asks for a Python file when no editor is open", () => {
    expect(showMessage(undefined)).toEqual({ kind: "warning", text: "PyFlow: open a Python file first." });
  });

  it("explains that other languages aren't supported", () => {
    const message = showMessage({ languageId: "markdown", fileName: "README.md", lineCount: 40 });
    expect(message).toEqual({
      kind: "warning",
      text: "PyFlow works on Python files. README.md is markdown.",
    });
  });

  it("reports the file and its line count", () => {
    const message = showMessage({ languageId: "python", fileName: "src/app.py", lineCount: 120 });
    expect(message).toEqual({
      kind: "info",
      text: "PyFlow: src/app.py (120 lines). Pictures come in a later version.",
    });
  });

  it("says '1 line', not '1 lines'", () => {
    const message = showMessage({ languageId: "python", fileName: "one.py", lineCount: 1 });
    expect(message.text).toContain("(1 line)");
  });
});
