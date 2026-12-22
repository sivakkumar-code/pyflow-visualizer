// Runs INSIDE a real VS Code started by runTest.mjs. VS Code calls run(); a rejected promise = failed tests.
// A tiny runner instead of mocha: a list of named async checks, each reported as ✓ or ✗.
import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import type { ShowMessage } from "../../src/message";

const EXTENSION_ID = "sivakkumar-code.pyflow-visualizer";

function workspaceFile(name: string): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, "the test workspace is open");
  return vscode.Uri.joinPath(folder.uri, name);
}

async function open(name: string): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument(workspaceFile(name));
  await vscode.window.showTextDocument(document);
  return document;
}

interface DebugState {
  file: string | null;
  renders: number;
  cursorLine: number | null;
  error: string | null;
  view: "map" | "flow" | null;
  flowchart: string | null;
}

/** The panel's state, from the hidden pyflow.debugState command (the test can't see inside the panel itself). */
let lastDebug: DebugState | null = null;
function debugState(): DebugState | null {
  return lastDebug;
}

/** Wait until `check()` is true (re-reading the panel's state), or fail after `ms`. */
async function waitFor(check: () => boolean, what: string, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  for (;;) {
    lastDebug = (await vscode.commands.executeCommand<DebugState | null>("pyflow.debugState")) ?? null;
    if (check()) return;
    if (Date.now() > deadline)
      throw new Error(`timed out waiting for ${what}; panel state: ${JSON.stringify(lastDebug)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

let fresh = 0;
/**
 * A new file name for each test. Reusing one name fails: VS Code keeps a deleted file's document in memory, and a
 * re-created file with the same name gets that stale document back, which then refuses edits.
 */
function freshFile(): vscode.Uri {
  fresh += 1;
  return workspaceFile(`live-test-${String(Date.now())}-${String(fresh)}.py`);
}

/** Append `text` to the end of `document` (in the editor, not yet saved). */
async function edit(document: vscode.TextDocument, text: string): Promise<void> {
  const end = document.lineAt(document.lineCount - 1).range.end;
  const change = new vscode.WorkspaceEdit();
  change.insert(document.uri, end, text);
  assert.ok(await vscode.workspace.applyEdit(change), "the edit was applied");
}

/** The labels of every open PyFlow panel tab. */
function pyflowTabs(): string[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputWebview && tab.label.startsWith("PyFlow"))
    .map((tab) => tab.label);
}

async function runShow(): Promise<ShowMessage | undefined> {
  return vscode.commands.executeCommand<ShowMessage | undefined>("pyflow.show");
}

const checks: [string, () => Promise<void>][] = [
  [
    "the extension is installed and activates",
    async () => {
      const extension = vscode.extensions.getExtension(EXTENSION_ID);
      assert.ok(extension, `${EXTENSION_ID} is loaded`);
      await extension.activate();
      assert.equal(extension.isActive, true);
    },
  ],
  [
    "the pyflow.show command is registered",
    async () => {
      const commands = await vscode.commands.getCommands(true);
      assert.ok(commands.includes("pyflow.show"));
      assert.ok(commands.includes("pyflow.showFlowchart"));
    },
  ],
  [
    "on a Python file it draws the file map in a panel beside the editor",
    async () => {
      const document = await open("sample.py");
      assert.equal(document.languageId, "python");
      // This text is only returned after the panel reports that it has drawn the picture.
      assert.deepEqual(await runShow(), {
        kind: "info",
        text: "PyFlow: showing sample.py: 0 classes, 1 function or method, and 1 call (1 to code in this file).",
      });
      await waitFor(() => pyflowTabs().join() === "PyFlow: sample.py", "the tab titled sample.py");
    },
  ],
  [
    "showing another file reuses the same panel",
    async () => {
      await open("shapes.py");
      const message = await runShow();
      assert.equal(message?.kind, "info");
      assert.match(message.text, /^PyFlow: showing shapes\.py: 1 class, 3 functions and methods/);
      await waitFor(() => pyflowTabs().join() === "PyFlow: shapes.py", "the tab titled shapes.py");
    },
  ],
  [
    "on a file that isn't valid Python it says where the error is",
    async () => {
      await open("broken.py");
      const message = await runShow();
      assert.equal(message?.kind, "warning");
      assert.match(message.text, /^PyFlow: broken\.py isn't valid Python \(line 2\): /);
    },
  ],
  [
    "on a new, unsaved Python editor it asks to save first",
    async () => {
      const document = await vscode.workspace.openTextDocument({ language: "python", content: "x = 1\n" });
      await vscode.window.showTextDocument(document);
      const message = await runShow();
      assert.equal(message?.kind, "warning");
      assert.match(message.text, /save Untitled-\d+ first/);
    },
  ],
  [
    "with a pythonPath setting that doesn't exist it names the setting",
    async () => {
      const settings = vscode.workspace.getConfiguration("pyflow");
      await settings.update("pythonPath", "/no/such/python", vscode.ConfigurationTarget.Global);
      try {
        await open("sample.py");
        assert.deepEqual(await runShow(), {
          kind: "error",
          text: 'PyFlow can\'t run the Python set in "pyflow.pythonPath": /no/such/python.',
        });
      } finally {
        await settings.update("pythonPath", undefined, vscode.ConfigurationTarget.Global);
      }
    },
  ],
  [
    "on another language it explains instead of failing",
    async () => {
      await open("notes.md");
      assert.deepEqual(await runShow(), {
        kind: "warning",
        text: "PyFlow works on Python files. notes.md is markdown.",
      });
    },
  ],
  [
    "clicking in the map opens that line in the editor",
    async () => {
      const uri = workspaceFile("shapes.py");
      const line = await vscode.commands.executeCommand<number>("pyflow.revealInEditor", uri, 5);
      assert.equal(line, 5);
      const editor = vscode.window.activeTextEditor;
      assert.equal(editor?.document.uri.toString(), uri.toString());
      assert.equal(editor.selection.active.line, 4); // 0-based
      assert.equal(editor.selection.active.character, 4); // at the first non-blank character of `def describe`
    },
  ],
  [
    "the cursor's line in the shown file reaches the panel",
    async () => {
      const editor = await vscode.window.showTextDocument(workspaceFile("shapes.py"));
      editor.selection = new vscode.Selection(2, 0, 2, 0); // line 3: inside Shape.area
      await waitFor(() => debugState()?.cursorLine === 3, "cursor line 3");
    },
  ],
  [
    "switching to another Python file switches the map",
    async () => {
      await open("sample.py");
      await waitFor(() => debugState()?.file?.endsWith("sample.py") === true, "the map follows to sample.py");
      // VS Code's tab list learns the panel's new title a moment later than the panel itself
      await waitFor(() => pyflowTabs().join() === "PyFlow: sample.py", "the tab titled sample.py");
    },
  ],
  [
    "switching to another file and straight back ends on the file you're in",
    async () => {
      await open("shapes.py");
      await waitFor(() => debugState()?.file?.endsWith("shapes.py") === true, "the panel on shapes.py");
      await open("sample.py");
      await new Promise((resolve) => setTimeout(resolve, 300)); // past the tab-switch delay: sample.py is being read
      await open("shapes.py"); // back before that reading finishes
      await new Promise((resolve) => setTimeout(resolve, 2000)); // let anything still running finish
      await waitFor(() => debugState()?.file?.endsWith("shapes.py") === true, "the panel back on shapes.py");
      await waitFor(() => pyflowTabs().join() === "PyFlow: shapes.py", "the tab titled shapes.py");
    },
  ],
  [
    "Show Flowchart draws the flowchart of the function the cursor is in",
    async () => {
      const editor = await vscode.window.showTextDocument(workspaceFile("shapes.py"));
      editor.selection = new vscode.Selection(2, 4, 2, 4); // line 3: inside Shape.area
      const message = await vscode.commands.executeCommand<ShowMessage | undefined>("pyflow.showFlowchart");
      assert.equal(message?.kind, "info");
      await waitFor(
        () => debugState()?.view === "flow" && debugState()?.flowchart === "Shape.area",
        "the flowchart of Shape.area",
      );
    },
  ],
  [
    "the flowchart follows the cursor into another function",
    async () => {
      const editor = await vscode.window.showTextDocument(workspaceFile("shapes.py"));
      editor.selection = new vscode.Selection(9, 4, 9, 4); // line 10: inside total
      await waitFor(() => debugState()?.flowchart === "total", "the flowchart of total");
    },
  ],
  [
    "PyFlow: Show keeps the flowchart view, at the new file's function",
    async () => {
      const document = await open("sample.py");
      const editor = await vscode.window.showTextDocument(document);
      editor.selection = new vscode.Selection(1, 4, 1, 4); // line 2: inside greet
      assert.equal((await runShow())?.kind, "info");
      await waitFor(
        () => debugState()?.view === "flow" && debugState()?.flowchart === "greet",
        "the flowchart of greet",
      );
    },
  ],
  [
    "saving the shown file redraws it",
    async () => {
      const uri = freshFile();
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode("def one():\n    return 1\n"));
      try {
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(document);
        await waitFor(() => debugState()?.file === uri.fsPath, "the map follows to the new file");
        const before = debugState()?.renders ?? 0;
        await edit(document, "\ndef two():\n    return one()\n");
        await document.save();
        await waitFor(() => (debugState()?.renders ?? 0) > before, "a redraw after the save");
        assert.equal(debugState()?.error, null);
      } finally {
        await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
        await vscode.workspace.fs.delete(uri);
      }
    },
  ],
  [
    "saving the shown file with a syntax error keeps the last picture and shows the problem",
    async () => {
      const uri = freshFile();
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode("def one():\n    return 1\n"));
      try {
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(document);
        await waitFor(() => debugState()?.file === uri.fsPath, "the map follows to the new file");
        await waitFor(() => (debugState()?.renders ?? 0) > 0 && debugState()?.error === null, "the first picture");
        await edit(document, "\ndef broken(:\n");
        await document.save();
        await waitFor(() => debugState()?.error?.includes("isn't valid Python (line 4)") === true, "the problem shown");
        assert.equal(debugState()?.file, uri.fsPath);
      } finally {
        await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
        await vscode.workspace.fs.delete(uri);
      }
    },
  ],
  [
    "with no editor open it asks for a Python file",
    async () => {
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
      assert.deepEqual(await runShow(), { kind: "warning", text: "PyFlow: open a Python file first." });
    },
  ],
];

export async function run(): Promise<void> {
  const failures: string[] = [];
  for (const [name, check] of checks) {
    try {
      await check();
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failures.push(name);
      console.error(`  ✗ ${name}\n`, error);
    }
  }
  console.log(`${String(checks.length - failures.length)} passed, ${String(failures.length)} failed`);
  if (failures.length > 0) {
    throw new Error(`${String(failures.length)} extension check(s) failed: ${failures.join("; ")}`);
  }
}
