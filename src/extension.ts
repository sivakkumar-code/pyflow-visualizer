// Entry point. VS Code calls activate() the first time one of our commands is used, and deactivate() on shutdown.
import * as vscode from "vscode";

import { showMessage } from "./message";

export function activate(context: vscode.ExtensionContext): void {
  // Command palette: "PyFlow: Show" (only listed while a Python file is active), or the button in the editor title.
  const show = vscode.commands.registerCommand("pyflow.show", async () => {
    const editor = vscode.window.activeTextEditor;
    const message = showMessage(
      editor && {
        languageId: editor.document.languageId,
        fileName: vscode.workspace.asRelativePath(editor.document.uri),
        lineCount: editor.document.lineCount,
      },
    );
    if (message.kind === "warning") {
      await vscode.window.showWarningMessage(message.text);
    } else {
      await vscode.window.showInformationMessage(message.text);
    }
  });
  // Everything pushed here is cleaned up when the extension is deactivated.
  context.subscriptions.push(show);
}

export function deactivate(): void {
  // Nothing to clean up yet: the command is disposed through context.subscriptions.
}
