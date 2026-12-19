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
    "on a Python file it reports the file and its line count",
    async () => {
      const document = await open("sample.py");
      assert.equal(document.languageId, "python");
      assert.deepEqual(await runShow(), {
        kind: "info",
        text: `PyFlow: sample.py (${String(document.lineCount)} lines). Pictures come in a later version.`,
      });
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
