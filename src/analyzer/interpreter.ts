// Which Python runs the analyzer, in this order:
//   1. the "pyflow.pythonPath" setting, if the user set one
//   2. the interpreter selected in the Python extension (ms-python.python), if it's installed
//   3. "python3" ("python" on Windows), from PATH
// The analyzer needs Python 3.10+; the version is checked separately (see analyze.ts).

export type InterpreterSource = "setting" | "python-extension" | "default";

export interface Interpreter {
  path: string;
  source: InterpreterSource;
}

export function chooseInterpreter(options: {
  setting: string | undefined;
  fromPythonExtension: string | undefined;
  platform: NodeJS.Platform;
}): Interpreter {
  const setting = options.setting?.trim();
  if (setting) return { path: setting, source: "setting" };
  if (options.fromPythonExtension) return { path: options.fromPythonExtension, source: "python-extension" };
  return { path: options.platform === "win32" ? "python" : "python3", source: "default" };
}

// The two calls we use from the Python extension's API (published as @vscode/python-extension). Declared here
// instead of adding that package: it's all we need, and an extension's exports are untrusted shapes anyway.
export interface PythonExtensionApi {
  environments: {
    getActiveEnvironmentPath(resource?: unknown): { path: string };
    resolveEnvironment(path: { path: string }): Promise<{ executable: { uri?: { fsPath: string } } } | undefined>;
  };
}

export function looksLikePythonExtensionApi(exports: unknown): exports is PythonExtensionApi {
  if (typeof exports !== "object" || exports === null) return false;
  const environments = (exports as { environments?: unknown }).environments;
  if (typeof environments !== "object" || environments === null) return false;
  const e = environments as Record<string, unknown>;
  return typeof e.getActiveEnvironmentPath === "function" && typeof e.resolveEnvironment === "function";
}

/** The selected interpreter's executable from the Python extension, or undefined if anything is missing. */
export async function interpreterFromPythonExtension(
  api: PythonExtensionApi,
  resource: unknown,
): Promise<string | undefined> {
  const active = api.environments.getActiveEnvironmentPath(resource);
  const resolved = await api.environments.resolveEnvironment(active);
  return resolved?.executable.uri?.fsPath;
}
