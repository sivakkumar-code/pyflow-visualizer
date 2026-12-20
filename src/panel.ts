// The file-map panel, from the extension's side: one panel, beside the editor, reused for every file.
import * as vscode from "vscode";

import { isToExtension, type ToExtension, type ToPanel } from "./webview/messages";

const VIEW_TYPE = "pyflow.fileMap";
const RENDER_TIMEOUT_MS = 30_000;

export type RenderReport = Extract<ToExtension, { type: "rendered" | "failed" }> | { type: "timeout" };

export class FileMapPanel {
  private static current: FileMapPanel | undefined;

  private lastMessage: ToPanel | undefined; // re-sent when the panel's page reloads (hidden, then shown again)
  private waiting: ((report: RenderReport) => void) | undefined;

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

  /** Show `message` in the panel (opening it beside the editor if needed); resolves when it has been drawn. */
  static show(extensionUri: vscode.Uri, log: vscode.LogOutputChannel, message: ToPanel): Promise<RenderReport> {
    let panel = FileMapPanel.current;
    if (panel === undefined) {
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
      panel = new FileMapPanel(webviewPanel, log);
      FileMapPanel.current = panel;
    } else {
      panel.panel.reveal(vscode.ViewColumn.Beside, true);
    }
    return panel.post(message);
  }

  private post(message: ToPanel): Promise<RenderReport> {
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
        if (this.lastMessage !== undefined) void this.panel.webview.postMessage(this.lastMessage);
        break;
      case "rendered":
      case "failed":
        this.waiting?.(message);
        break;
    }
  }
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
<header>
  <span id="title"></span>
  <span id="status" class="status">Reading the file…</span>
  <span class="tools">
    <button id="imports" aria-pressed="false" title="Draw the packages this file imports, and which functions use them">Show imports</button>
    <button id="zoom-out" title="Zoom out (-)" aria-label="Zoom out">−</button>
    <button id="zoom-in" title="Zoom in (+)" aria-label="Zoom in">+</button>
    <button id="fit" title="Fit to the panel (0)">Fit</button>
  </span>
</header>
<svg id="map" role="img" aria-label="File map: functions and classes as boxes, calls as arrows"></svg>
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
