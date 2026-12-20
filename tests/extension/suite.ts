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
      assert.deepEqual(pyflowTabs(), ["PyFlow: sample.py"]);
    },
  ],
  [
    "showing another file reuses the same panel",
    async () => {
      await open("shapes.py");
      const message = await runShow();
      assert.equal(message?.kind, "info");
      assert.match(message.text, /^PyFlow: showing shapes\.py: 1 class, 3 functions and methods/);
      assert.deepEqual(pyflowTabs(), ["PyFlow: shapes.py"]);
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
