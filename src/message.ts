// What "PyFlow: Show" says about the active editor. Kept apart from the VS Code API, so it can be tested
// without starting VS Code.

export interface EditorInfo {
  languageId: string; // VS Code's language id, "python" for .py files
  fileName: string; // path shown to the user (relative to the workspace when possible)
  lineCount: number;
}

export type ShowMessage = { kind: "info"; text: string } | { kind: "warning"; text: string };

export function showMessage(editor: EditorInfo | undefined): ShowMessage {
  if (editor === undefined) {
    return { kind: "warning", text: "PyFlow: open a Python file first." };
  }
  if (editor.languageId !== "python") {
    return { kind: "warning", text: `PyFlow works on Python files. ${editor.fileName} is ${editor.languageId}.` };
  }
  const lines = editor.lineCount === 1 ? "1 line" : `${String(editor.lineCount)} lines`;
  return { kind: "info", text: `PyFlow: ${editor.fileName} (${lines}). Pictures come in a later version.` };
}
