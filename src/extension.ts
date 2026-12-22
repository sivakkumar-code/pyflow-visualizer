// Entry point. VS Code calls activate() the first time one of our commands is used, and deactivate() on shutdown.
import * as vscode from "vscode";

import { Analyzer } from "./analyzer/analyze";
import {
  chooseInterpreter,
  type Interpreter,
  interpreterFromPythonExtension,
  looksLikePythonExtensionApi,
} from "./analyzer/interpreter";
import { editorProblem, outcomeMessage, type ShowMessage, summarize } from "./message";
import { FileMapPanel, revealLine } from "./panel";
import type { PanelView } from "./webview/messages";

const PYTHON_EXTENSION_ID = "ms-python.python";
const PYTHON_EXTENSION_TIMEOUT_MS = 10_000;

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("PyFlow", { log: true });
  const pyflow = new PyFlow(
    new Analyzer(),
    vscode.Uri.joinPath(context.extensionUri, "python").fsPath,
    context.extensionUri,
    log,
  );

  context.subscriptions.push(
    log,
    // Command palette: "PyFlow: Show" (listed while a Python file is active), or the button in the editor title.
    // "PyFlow: Show" keeps the picture last chosen in the panel; "PyFlow: Show Flowchart" (also in the editor's
    // right-click menu) shows the flowchart of the function the cursor is in.
    vscode.commands.registerCommand("pyflow.show", () => notify(pyflow.showActiveEditor(null))),
    vscode.commands.registerCommand("pyflow.showFlowchart", () => notify(pyflow.showActiveEditor("flow"))),
    // Hidden from the command palette (package.json): what clicking in the panel does, and test/diagnostic access.
    vscode.commands.registerCommand("pyflow.revealInEditor", async (uri: vscode.Uri, line: number) => {
      const editor = await revealLine(uri, line);
      return editor.selection.active.line + 1;
    }),
    vscode.commands.registerCommand("pyflow.debugState", () => FileMapPanel.debugState()),

    // Saving the shown file redraws it, keeping the zoom.
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (FileMapPanel.shownFile()?.toString() === document.uri.toString()) void pyflow.refresh(document, "save");
    }),
    // Switching to another Python file switches the map (only while the panel is open).
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      pyflow.followEditor(editor);
    }),
    // The function under the cursor is highlighted in the map.
    vscode.window.onDidChangeTextEditorSelection((event) => {
      pyflow.sendCursor(event.textEditor);
    }),
    // A changed setting (e.g. a new pythonPath) means the version checks must run again.
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("pyflow")) pyflow.analyzer.reset();
    }),
  );
}

/** Pop up a problem; success needs no pop-up, the picture in the panel is the answer. */
async function notify(result: Promise<ShowMessage>): Promise<ShowMessage> {
  const message = await result;
  // Not awaited: the promise only settles when the user closes the notification, and the command
  // shouldn't wait for that. Returning the message lets the extension tests check what was shown.
  if (message.kind === "warning") void vscode.window.showWarningMessage(message.text);
  if (message.kind === "error") void vscode.window.showErrorMessage(message.text);
  return message;
}

export function deactivate(): void {
  // Nothing to clean up by hand: everything is disposed through context.subscriptions.
}

/** Why the map is being drawn: the command (problems pop up), a save or a tab switch (problems go in the panel). */
type Reason = "command" | "save" | "follow";

const FOLLOW_DELAY_MS = 250; // switching tabs quickly analyses only the tab you stop on

class PyFlow {
  private ticket = 0; // increases with each request: an older request finishing late can't overwrite a newer one
  private followTimer: ReturnType<typeof setTimeout> | undefined;
  private heading: vscode.Uri | undefined; // the file the newest unfinished request will show, if any

  constructor(
    readonly analyzer: Analyzer,
    private readonly analyzerDir: string,
    private readonly extensionUri: vscode.Uri,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  async showActiveEditor(view: PanelView | null): Promise<ShowMessage> {
    const document = vscode.window.activeTextEditor?.document;
    const fileName = document ? vscode.workspace.asRelativePath(document.uri) : "";
    const problem = editorProblem(
      document && { languageId: document.languageId, fileName, isSavedFile: document.uri.scheme === "file" },
      vscode.workspace.isTrusted,
    );
    if (problem !== null) return problem;
    if (document === undefined) return { kind: "warning", text: "PyFlow: open a Python file first." }; // for the type checker
    return this.refresh(document, "command", view);
  }

  followEditor(editor: vscode.TextEditor | undefined): void {
    if (editor === undefined || !FileMapPanel.isOpen() || !vscode.workspace.isTrusted) return;
    const document = editor.document;
    if (document.languageId !== "python" || document.uri.scheme !== "file") return;
    clearTimeout(this.followTimer); // only the tab you stop on counts
    // Compare with the file the panel is about to show, not only the one it shows now: switching to another file and
    // back while that file is still being read must end on this file, not on the other one.
    const target = this.heading ?? FileMapPanel.shownFile();
    if (target?.toString() === document.uri.toString()) {
      this.sendCursor(editor);
      return;
    }
    if (FileMapPanel.shownFile()?.toString() === document.uri.toString()) {
      // back to the shown file while another one is on its way: start a request for this file, so the other is dropped
      void this.refresh(document, "follow");
      return;
    }
    this.followTimer = setTimeout(() => {
      // check again: in the meantime a command may have started reading this file (open a file, run "PyFlow: Show"
      // at once); a second read would replace the command's, and the command would report "skipped"
      if ((this.heading ?? FileMapPanel.shownFile())?.toString() === document.uri.toString()) {
        this.sendCursor(vscode.window.activeTextEditor);
        return;
      }
      void this.refresh(document, "follow");
    }, FOLLOW_DELAY_MS);
  }

  sendCursor(editor: vscode.TextEditor | undefined): void {
    if (!FileMapPanel.isOpen()) return;
    const shown = FileMapPanel.shownFile();
    const inShownFile = editor !== undefined && shown?.toString() === editor.document.uri.toString();
    FileMapPanel.sendCursor(inShownFile ? editor.selection.active.line + 1 : null);
  }

  async refresh(document: vscode.TextDocument, reason: Reason, view: PanelView | null = null): Promise<ShowMessage> {
    const ticket = ++this.ticket;
    this.heading = document.uri;
    try {
      return await this.draw(document, reason, view, ticket);
    } finally {
      if (ticket === this.ticket) this.heading = undefined;
    }
  }

  private async draw(
    document: vscode.TextDocument,
    reason: Reason,
    view: PanelView | null,
    ticket: number,
  ): Promise<ShowMessage> {
    const fileName = vscode.workspace.asRelativePath(document.uri);
    const settings = vscode.workspace.getConfiguration("pyflow", document.uri);
    const interpreter = await findInterpreter(settings, document.uri, this.log);
    const outcome = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: `PyFlow: reading ${fileName}` },
      () =>
        this.analyzer.analyze({
          file: document.uri.fsPath,
          interpreter,
          analyzerDir: this.analyzerDir,
          timeoutMs: settings.get<number>("timeoutSeconds", 10) * 1000,
          maxFileBytes: settings.get<number>("maxFileSizeKB", 1024) * 1024,
        }),
    );
    const outdated: ShowMessage = { kind: "info", text: `PyFlow: skipped ${fileName}: a newer request replaced it.` };
    if (ticket !== this.ticket) return outdated;

    if (outcome.kind !== "ok") {
      if (outcome.kind === "failed") this.log.error(`${fileName}: ${outcome.detail}`);
      else this.log.warn(`${fileName}: ${outcome.kind} (${reason})`);
      const message = outcomeMessage(fileName, outcome);
      if (reason !== "command") {
        const sameFile = FileMapPanel.shownFile()?.toString() === document.uri.toString();
        FileMapPanel.showError({ uri: document.uri, name: fileName, text: message.text, keepDrawing: sameFile });
      }
      return message;
    }

    this.log.info(
      `${fileName}: analyzed in ${String(outcome.durationMs)} ms with ${interpreter.path} (Python ${outcome.python}) (${reason})`,
    );
    const editor = vscode.window.activeTextEditor;
    const report = await FileMapPanel.show(this.extensionUri, this.log, {
      uri: document.uri,
      name: fileName,
      analysis: outcome.analysis,
      keepView: reason === "save",
      // where the cursor is, so the flowchart starts at the function you're in
      cursor: editor?.document.uri.toString() === document.uri.toString() ? editor.selection.active.line + 1 : null,
      view,
    });
    if (ticket !== this.ticket) return outdated;
    this.sendCursor(vscode.window.activeTextEditor);
    switch (report.type) {
      case "rendered":
        this.log.info(
          `${fileName}: drew ${report.view === "flow" ? `the flowchart of ${report.flowchart ?? "(none)"}` : "the file map"}: ${String(report.boxes)} boxes and ${String(report.arrows)} arrows in ${String(report.ms)} ms`,
        );
        return { kind: "info", text: `PyFlow: showing ${fileName}: ${summarize(outcome.analysis.fileMap)}.` };
      case "failed":
        this.log.error(`${fileName}: the panel couldn't draw it: ${report.message}`);
        return {
          kind: "error",
          text: 'PyFlow couldn\'t draw this file. The details are in the "PyFlow" output panel.',
        };
      case "timeout":
        this.log.error(`${fileName}: the panel didn't report back within 30 seconds`);
        return { kind: "error", text: `PyFlow: drawing ${fileName} took too long. Try a smaller file.` };
    }
  }
}

async function findInterpreter(
  settings: vscode.WorkspaceConfiguration,
  resource: vscode.Uri,
  log: vscode.LogOutputChannel,
): Promise<Interpreter> {
  const interpreter = chooseInterpreter({
    setting: settings.get<string>("pythonPath"),
    fromPythonExtension: await fromPythonExtension(resource, log),
    platform: process.platform,
  });
  log.info(`interpreter: ${interpreter.path} (from ${interpreter.source})`);
  return interpreter;
}

async function fromPythonExtension(resource: vscode.Uri, log: vscode.LogOutputChannel): Promise<string | undefined> {
  const extension = vscode.extensions.getExtension<unknown>(PYTHON_EXTENSION_ID); // unknown: checked below
  if (extension === undefined) return undefined;
  try {
    const exports = await withTimeout(Promise.resolve(extension.activate()), PYTHON_EXTENSION_TIMEOUT_MS);
    if (!looksLikePythonExtensionApi(exports)) {
      log.warn("the Python extension's API has an unexpected shape; using the default interpreter");
      return undefined;
    }
    return await withTimeout(interpreterFromPythonExtension(exports, resource), PYTHON_EXTENSION_TIMEOUT_MS);
  } catch (error) {
    log.warn(`could not ask the Python extension for its interpreter: ${String(error)}`);
    return undefined;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`no answer within ${String(ms / 1000)} s`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
