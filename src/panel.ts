// The PyFlow panel, from the extension's side: one panel, beside the editor, reused for every file. It shows the
// file map or a function's flowchart; the panel's own buttons switch between them.
import * as vscode from "vscode";

import type { Analysis } from "./analyzer/protocol";
import { isToExtension, type PanelView, type ToExtension, type ToPanel } from "./webview/messages";
import { PANEL_BODY } from "./webview/page";

const VIEW_TYPE = "pyflow.fileMap";
const RENDER_TIMEOUT_MS = 30_000;

export type RenderReport = Extract<ToExtension, { type: "rendered" | "failed" }> | { type: "timeout" };

/** What the panel shows and has done: for the log, and for the hidden `pyflow.debugState` command (tests). */
export interface PanelDebugState {
  file: string | null; // the file shown (fsPath), or null when the panel shows nothing
  renders: number; // pictures drawn since the panel opened
  lastReport: RenderReport | null;
  cursorLine: number | null; // the last cursor line sent to the panel
  error: string | null; // the problem shown in the panel, if any
  view: PanelView | null; // the picture drawn last (also after the panel's own buttons or the cursor redrew it)
  flowchart: string | null; // the function whose flowchart was drawn last, in the flowchart view
}

export class FileMapPanel {
  private static current: FileMapPanel | undefined;

  private uri: vscode.Uri | undefined; // the file shown
  private lastMessage: ToPanel | undefined; // re-sent when the panel's page reloads (hidden, then shown again)
  private cursorLine: number | null = null;
  private waiting: ((report: RenderReport) => void) | undefined;
  private readonly debug: PanelDebugState = {
    file: null,
    renders: 0,
    lastReport: null,
    cursorLine: null,
    error: null,
    view: null,
    flowchart: null,
  };

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly log: vscode.LogOutputChannel,
  ) {
    panel.onDidDispose(() => {
      FileMapPanel.current = undefined;
      this.waiting?.({ type: "failed", message: "the panel was closed" });
    });
    panel.webview.onDidReceiveMessage((message: unknown) => {
      this.receive(message);
    });
  }

  /** The file the open panel shows, or undefined if no panel is open. */
  static shownFile(): vscode.Uri | undefined {
    return FileMapPanel.current?.uri;
  }

  static isOpen(): boolean {
    return FileMapPanel.current !== undefined;
  }

  static debugState(): PanelDebugState | null {
    return FileMapPanel.current ? { ...FileMapPanel.current.debug } : null;
  }

  /** Draw a file (opening the panel beside the editor if needed); resolves when it has been drawn. */
  static show(
    extensionUri: vscode.Uri,
    log: vscode.LogOutputChannel,
    file: {
      uri: vscode.Uri;
      name: string;
      analysis: Analysis;
      keepView: boolean;
      cursor: number | null;
      view: PanelView | null;
    },
  ): Promise<RenderReport> {
    const panel = FileMapPanel.open(extensionUri, log);
    panel.uri = file.uri;
    panel.debug.file = file.uri.fsPath;
    panel.debug.error = null;
    panel.cursorLine = file.cursor; // the panel gets it with the drawing: no separate cursor message needed
    panel.debug.cursorLine = file.cursor;
    return panel.post({
      type: "show",
      fileName: file.name,
      fileMap: file.analysis.fileMap,
      flowcharts: file.analysis.flowcharts,
      keepView: file.keepView,
      cursor: file.cursor,
      view: file.view,
    });
  }

  /** Show a problem in the open panel instead of a picture (or above the last picture, with keepDrawing). */
  static showError(file: { uri: vscode.Uri; name: string; text: string; keepDrawing: boolean }): void {
    const panel = FileMapPanel.current;
    if (panel === undefined) return;
    panel.uri = file.uri;
    panel.debug.file = file.uri.fsPath;
    panel.debug.error = file.text;
    const message: ToPanel = { type: "error", fileName: file.name, text: file.text, keepDrawing: file.keepDrawing };
    panel.lastMessage = file.keepDrawing ? panel.lastMessage : message;
    void panel.panel.webview.postMessage(message);
  }

  /** Tell the panel which line the cursor is on in the shown file (null: in another file). */
  static sendCursor(line: number | null): void {
    const panel = FileMapPanel.current;
    if (panel === undefined || panel.cursorLine === line) return;
    panel.cursorLine = line;
    panel.debug.cursorLine = line;
    void panel.panel.webview.postMessage({ type: "cursor", line } satisfies ToPanel);
  }

  private static open(extensionUri: vscode.Uri, log: vscode.LogOutputChannel): FileMapPanel {
    const existing = FileMapPanel.current;
    if (existing !== undefined) {
      if (!existing.panel.visible) existing.panel.reveal(vscode.ViewColumn.Beside, true);
      return existing;
    }
    const webviewPanel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      "PyFlow",
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, "dist"), vscode.Uri.joinPath(extensionUri, "media")],
      },
    );
    webviewPanel.webview.html = panelHtml(webviewPanel.webview, extensionUri);
    const panel = new FileMapPanel(webviewPanel, log);
    FileMapPanel.current = panel;
    return panel;
  }

  private post(message: Extract<ToPanel, { type: "show" }>): Promise<RenderReport> {
    this.panel.title = `PyFlow: ${baseName(message.fileName)}`;
    this.lastMessage = message;
    this.waiting?.({ type: "failed", message: "replaced by a newer file" });
    const report = new Promise<RenderReport>((resolve) => {
      const timer = setTimeout(() => {
        resolve({ type: "timeout" });
      }, RENDER_TIMEOUT_MS);
      this.waiting = (result) => {
        clearTimeout(timer);
        this.waiting = undefined;
        this.debug.lastReport = result;
        if (result.type === "rendered") this.debug.renders += 1;
        resolve(result);
      };
    });
    void this.panel.webview.postMessage(message); // if the page isn't ready yet, "ready" re-sends lastMessage
    return report;
  }

  private receive(message: unknown): void {
    if (!isToExtension(message)) {
      this.log.warn(`unexpected message from the panel: ${JSON.stringify(message)}`);
      return;
    }
    switch (message.type) {
      case "ready":
        if (this.lastMessage !== undefined) {
          // view: null, so a reload keeps the picture the user chose since (the page remembers it), rather than
          // the one the command that drew this file asked for
          const again = this.lastMessage.type === "show" ? { ...this.lastMessage, view: null } : this.lastMessage;
          void this.panel.webview.postMessage(again);
        }
        if (this.cursorLine !== null) void this.panel.webview.postMessage({ type: "cursor", line: this.cursorLine });
        break;
      case "rendered":
        this.debug.view = message.view;
        this.debug.flowchart = message.flowchart;
        this.waiting?.(message);
        break;
      case "failed":
        this.waiting?.(message);
        break;
      case "reveal":
        if (this.uri !== undefined) void revealLine(this.uri, message.line);
        break;
    }
  }
}

/** Show `line` (1-based) of `uri` in an editor (not in the panel's column), with the cursor at its start. */
export async function revealLine(uri: vscode.Uri, line: number): Promise<vscode.TextEditor> {
  const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
  const document = await vscode.workspace.openTextDocument(uri);
  const target = Math.min(Math.max(line - 1, 0), document.lineCount - 1);
  const start = new vscode.Position(target, document.lineAt(target).firstNonWhitespaceCharacterIndex);
  const editor = await vscode.window.showTextDocument(document, {
    viewColumn: visible?.viewColumn ?? vscode.ViewColumn.One,
    selection: new vscode.Range(start, start),
    preserveFocus: false,
  });
  editor.revealRange(new vscode.Range(start, start), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  return editor;
}

function panelHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = makeNonce();
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "dist", "webview.js"));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "media", "webview.css"));
  // Only our own script (with this page's nonce) and stylesheet may load; nothing from the network.
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
    `font-src ${webview.cspSource}`,
  ].join("; ");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style.toString()}">
<title>PyFlow</title>
</head>
<body>
${PANEL_BODY}
<script nonce="${nonce}" src="${script.toString()}"></script>
</body>
</html>`;
}

function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64");
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
