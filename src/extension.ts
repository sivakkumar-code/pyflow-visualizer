// Entry point. VS Code calls activate() the first time one of our commands is used, and deactivate() on shutdown.
import * as vscode from "vscode";

import { type ShowMessage, showMessage } from "./message";

export function activate(context: vscode.ExtensionContext): void {
  // Command palette: "PyFlow: Show" (only listed while a Python file is active), or the button in the editor title.
  const show = vscode.commands.registerCommand("pyflow.show", (): ShowMessage => {
    const editor = vscode.window.activeTextEditor;
    const message = showMessage(
      editor && {
        languageId: editor.document.languageId,
        fileName: vscode.workspace.asRelativePath(editor.document.uri),
        lineCount: editor.document.lineCount,
      },
    );
    // Not awaited: the promise only settles when the user closes the notification, and the command
    // shouldn't wait for that. Returning the message lets the extension tests check what was shown.
    if (message.kind === "warning") {
      void vscode.window.showWarningMessage(message.text);
    } else {
      void vscode.window.showInformationMessage(message.text);
    }
    return message;
  });
  // Everything pushed here is cleaned up when the extension is deactivated.
  context.subscriptions.push(show);
}

export function deactivate(): void {
  // Nothing to clean up yet: the command is disposed through context.subscriptions.
}
