import { describe, expect, it } from "vitest";

import {
  chooseInterpreter,
  interpreterFromPythonExtension,
  looksLikePythonExtensionApi,
  type PythonExtensionApi,
} from "../../src/analyzer/interpreter";

describe("chooseInterpreter", () => {
  it("prefers the pythonPath setting", () => {
    expect(
      chooseInterpreter({ setting: " /opt/py/bin/python ", fromPythonExtension: "/venv/python", platform: "darwin" }),
    ).toEqual({ path: "/opt/py/bin/python", source: "setting" });
  });

  it("then the Python extension's selected interpreter", () => {
    expect(chooseInterpreter({ setting: "", fromPythonExtension: "/venv/bin/python", platform: "linux" })).toEqual({
      path: "/venv/bin/python",
      source: "python-extension",
    });
  });

  it.each([
    ["darwin", "python3"],
    ["linux", "python3"],
    ["win32", "python"],
  ] as const)("falls back to the default for %s: %s", (platform, expected) => {
    expect(chooseInterpreter({ setting: undefined, fromPythonExtension: undefined, platform })).toEqual({
      path: expected,
      source: "default",
    });
  });
});

describe("the Python extension's API", () => {
  const fakeApi = (fsPath: string | undefined): PythonExtensionApi => ({
    environments: {
      getActiveEnvironmentPath: () => ({ path: "/venv" }),
      resolveEnvironment: () => Promise.resolve({ executable: fsPath === undefined ? {} : { uri: { fsPath } } }),
    },
  });

  it("recognises the two calls we use", () => {
    expect(looksLikePythonExtensionApi(fakeApi("/venv/bin/python"))).toBe(true);
  });

  it.each([
    ["undefined", undefined],
    ["a string", "api"],
    ["no environments", {}],
    ["environments is null", { environments: null }],
    ["a missing function", { environments: { getActiveEnvironmentPath: () => ({ path: "" }) } }],
  ])("rejects an unexpected shape: %s", (_label, exports) => {
    expect(looksLikePythonExtensionApi(exports)).toBe(false);
  });

  it("returns the selected executable", async () => {
    await expect(interpreterFromPythonExtension(fakeApi("/venv/bin/python"), undefined)).resolves.toBe(
      "/venv/bin/python",
    );
  });

  it("returns undefined for an environment without an executable", async () => {
    await expect(interpreterFromPythonExtension(fakeApi(undefined), undefined)).resolves.toBeUndefined();
  });
});
