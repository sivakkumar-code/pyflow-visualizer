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
import { FileMapPanel } from "./panel";

const PYTHON_EXTENSION_ID = "ms-python.python";
const PYTHON_EXTENSION_TIMEOUT_MS = 10_000;

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("PyFlow", { log: true });
  const analyzer = new Analyzer();
  const analyzerDir = vscode.Uri.joinPath(context.extensionUri, "python").fsPath;

  // Command palette: "PyFlow: Show" (listed while a Python file is active), or the button in the editor title.
  const show = vscode.commands.registerCommand("pyflow.show", async (): Promise<ShowMessage> => {
    const message = await showActiveFile(analyzer, analyzerDir, context.extensionUri, log);
    // Not awaited: the promise only settles when the user closes the notification, and the command
    // shouldn't wait for that. Returning the message lets the extension tests check what was shown.
    switch (message.kind) {
      case "info":
        break; // success: the picture in the panel is the answer, no pop-up needed
      case "warning":
        void vscode.window.showWarningMessage(message.text);
        break;
      case "error":
        void vscode.window.showErrorMessage(message.text);
        break;
    }
    return message;
  });

  // A changed setting (e.g. a new pythonPath) means the version checks must run again.
  const settingsChanged = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("pyflow")) analyzer.reset();
  });

  // Everything pushed here is cleaned up when the extension is deactivated.
  context.subscriptions.push(show, settingsChanged, log);
}

export function deactivate(): void {
  // Nothing to clean up by hand: everything is disposed through context.subscriptions.
}

async function showActiveFile(
  analyzer: Analyzer,
  analyzerDir: string,
  extensionUri: vscode.Uri,
  log: vscode.LogOutputChannel,
): Promise<ShowMessage> {
  const editor = vscode.window.activeTextEditor;
  const document = editor?.document;
  const fileName = document ? vscode.workspace.asRelativePath(document.uri) : "";
  const problem = editorProblem(
    document && { languageId: document.languageId, fileName, isSavedFile: document.uri.scheme === "file" },
    vscode.workspace.isTrusted,
  );
  if (problem !== null) return problem;
  if (document === undefined) return { kind: "warning", text: "PyFlow: open a Python file first." }; // for the type checker: editorProblem already covers this

  const settings = vscode.workspace.getConfiguration("pyflow", document.uri);
  const interpreter = await findInterpreter(settings, document.uri, log);
  const outcome = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: `PyFlow: reading ${fileName}` },
    () =>
      analyzer.analyze({
        file: document.uri.fsPath,
        interpreter,
        analyzerDir,
        timeoutMs: settings.get<number>("timeoutSeconds", 10) * 1000,
        maxFileBytes: settings.get<number>("maxFileSizeKB", 1024) * 1024,
      }),
  );

  if (outcome.kind !== "ok") {
    if (outcome.kind === "failed") log.error(`${fileName}: ${outcome.detail}`);
    else log.warn(`${fileName}: ${outcome.kind}`);
    return outcomeMessage(fileName, outcome);
  }

  log.info(
    `${fileName}: analyzed in ${String(outcome.durationMs)} ms with ${interpreter.path} (Python ${outcome.python})`,
  );
  const report = await FileMapPanel.show(extensionUri, log, { type: "show", fileName, fileMap: outcome.fileMap });
  switch (report.type) {
    case "rendered":
      log.info(
        `${fileName}: drew ${String(report.boxes)} boxes and ${String(report.arrows)} arrows in ${String(report.ms)} ms`,
      );
      return { kind: "info", text: `PyFlow: showing ${fileName}: ${summarize(outcome.fileMap)}.` };
    case "failed":
      log.error(`${fileName}: the panel couldn't draw it: ${report.message}`);
      return { kind: "error", text: 'PyFlow couldn\'t draw this file. The details are in the "PyFlow" output panel.' };
    case "timeout":
      log.error(`${fileName}: the panel didn't report back within 30 seconds`);
      return { kind: "error", text: `PyFlow: drawing ${fileName} took too long. Try a smaller file.` };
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
