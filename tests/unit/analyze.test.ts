// The bridge, with real processes: the real Python (python3 on PATH, or $PYFLOW_TEST_PYTHON) for the normal paths,
// and tiny fake "interpreters" (shell scripts) for the cases a real Python won't easily produce: an old version,
// garbage output, a hang. POSIX only (the fakes are /bin/sh scripts); CI runs this on Linux.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { Analyzer, type AnalyzeRequest, atLeast } from "../../src/analyzer/analyze";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ANALYZER_DIR = path.join(ROOT, "python");
const FIXTURE = path.join(ROOT, "tests/fixtures/agentshield_gateway_server.py");
const PYTHON = process.env.PYFLOW_TEST_PYTHON ?? "python3";
const scratch = mkdtempSync(path.join(tmpdir(), "pyflow-analyze-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function request(overrides: Partial<AnalyzeRequest> = {}): AnalyzeRequest {
  return {
    file: FIXTURE,
    interpreter: { path: PYTHON, source: "default" },
    analyzerDir: ANALYZER_DIR,
    timeoutMs: 10_000,
    maxFileBytes: 1024 * 1024,
    ...overrides,
  };
}

/** A fake interpreter: `version` answers the version check (-c); `analyzer` is the shell code run for `-m`. */
function fakePython(name: string, version: string, analyzer: string): string {
  const file = path.join(scratch, name);
  writeFileSync(
    file,
    `#!/bin/sh\nfor arg in "$@"; do\n  if [ "$arg" = "-c" ]; then printf '%s' '${version}'; exit 0; fi\ndone\n${analyzer}\n`,
  );
  chmodSync(file, 0o755);
  return file;
}

function writeScratch(name: string, content: string | Buffer): string {
  const file = path.join(scratch, name);
  writeFileSync(file, content);
  return file;
}

describe("Analyzer.analyze with the real Python", () => {
  it("returns the file map and the flowcharts of a real file", async () => {
    const outcome = await new Analyzer().analyze(request());
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    expect(outcome.analysis.fileMap.symbols.map((s) => s.id)).toContain("Gateway.call_tool");
    expect(outcome.analysis.flowcharts.functions.map((f) => f.id)).toContain("Gateway.call_tool");
    expect(atLeast(outcome.python, [3, 10])).toBe(true);
  });

  it("reports a file that isn't valid Python, with its line", async () => {
    const file = writeScratch("broken.py", "x = 1\ndef broken(:\n");
    const outcome = await new Analyzer().analyze(request({ file }));
    expect(outcome).toMatchObject({ kind: "invalid-python", error: { kind: "syntax", line: 2 } });
  });

  it("refuses a file over the size limit without running Python", async () => {
    const file = writeScratch("big.py", "x = 1\n".repeat(400));
    const outcome = await new Analyzer().analyze(
      request({ file, maxFileBytes: 1000, interpreter: { path: "/nope", source: "default" } }),
    );
    expect(outcome).toEqual({ kind: "too-big", bytes: 2400, limitBytes: 1000 });
  });

  it("reports a missing file as a failure for the log", async () => {
    const outcome = await new Analyzer().analyze(request({ file: path.join(scratch, "missing.py") }));
    expect(outcome.kind).toBe("failed");
  });

  it("never runs code from the analyzed file's folder (no import hijacking)", async () => {
    // A json.py next to the analyzed file would replace the real json module if Python looked in that folder.
    const workspace = mkdtempSync(path.join(scratch, "workspace-"));
    const marker = path.join(workspace, "HIJACKED");
    writeFileSync(path.join(workspace, "json.py"), `open(${JSON.stringify(marker)}, "w").write("ran")\n`);
    writeFileSync(path.join(workspace, "app.py"), "import json\n");
    const outcome = await new Analyzer().analyze(request({ file: path.join(workspace, "app.py") }));
    expect(outcome.kind).toBe("ok");
    expect(existsSync(marker)).toBe(false);
  });
});

describe("Analyzer.analyze when things go wrong", () => {
  it("reports an interpreter that doesn't exist", async () => {
    const interpreter = { path: path.join(scratch, "no-such-python"), source: "setting" } as const;
    expect(await new Analyzer().analyze(request({ interpreter }))).toEqual({ kind: "no-python", interpreter });
  });

  it("reports a Python older than 3.10 by its version, before running the analyzer", async () => {
    const python = fakePython("old-python", "3.8.10", "echo 'must not run' >&2; exit 1");
    const outcome = await new Analyzer().analyze(
      request({ interpreter: { path: python, source: "python-extension" } }),
    );
    expect(outcome).toEqual({
      kind: "python-too-old",
      interpreter: { path: python, source: "python-extension" },
      version: "3.8.10",
    });
  });

  it("reports Python 2 as too old", async () => {
    const python = fakePython("python2", "2.7.18", "exit 1");
    expect(await new Analyzer().analyze(request({ interpreter: { path: python, source: "default" } }))).toMatchObject({
      kind: "python-too-old",
      version: "2.7.18",
    });
  });

  it("gives up after the time limit", async () => {
    const python = fakePython("slow-python", "3.12.0", "sleep 5");
    const outcome = await new Analyzer().analyze(
      request({ interpreter: { path: python, source: "default" }, timeoutMs: 300 }),
    );
    expect(outcome).toEqual({ kind: "timeout", seconds: 0.3 });
  });

  it("turns output that isn't the analyzer's JSON into a failure with details for the log", async () => {
    const python = fakePython("garbage-python", "3.12.0", "echo 'Traceback: boom' >&2; echo 'not json'; exit 3");
    const outcome = await new Analyzer().analyze(request({ interpreter: { path: python, source: "default" } }));
    expect(outcome.kind).toBe("failed");
    expect(outcome.kind === "failed" && outcome.detail).toMatch(/not JSON \(exit 3\): Traceback: boom/);
  });

  it("reports an interpreter path that exists but can't be run", async () => {
    const notExecutable = writeScratch("not-executable", "just text\n"); // no chmod +x
    const outcome = await new Analyzer().analyze(request({ interpreter: { path: notExecutable, source: "setting" } }));
    expect(outcome.kind === "failed" && outcome.detail).toContain(`could not start ${notExecutable}`);
  });

  it("stops reading an analyzer that prints more than 64 MB", async () => {
    const python = fakePython("chatty-python", "3.12.0", "head -c 70000000 /dev/zero");
    const outcome = await new Analyzer().analyze(request({ interpreter: { path: python, source: "default" } }));
    expect(outcome).toEqual({ kind: "failed", detail: "the analyzer printed more than 64 MB" });
  });

  it("reports an interpreter that doesn't print a version", async () => {
    const python = fakePython("odd-python", "hello", "exit 0");
    const outcome = await new Analyzer().analyze(request({ interpreter: { path: python, source: "default" } }));
    expect(outcome.kind === "failed" && outcome.detail).toContain("didn't report a Python version");
  });
});

describe("the version check runs once per interpreter", () => {
  it("remembers a good interpreter, and retries after reset()", async () => {
    const counter = path.join(scratch, "probe-count");
    const python = path.join(scratch, "counting-python");
    writeFileSync(
      python,
      `#!/bin/sh\nfor arg in "$@"; do\n  if [ "$arg" = "-c" ]; then echo x >> ${JSON.stringify(counter)}; printf '3.12.0'; exit 0; fi\ndone\nexec ${JSON.stringify(PYTHON)} "$@"\n`,
    );
    chmodSync(python, 0o755);
    const analyzer = new Analyzer();
    const interpreter = { path: python, source: "default" } as const;
    await analyzer.analyze(request({ interpreter }));
    await analyzer.analyze(request({ interpreter }));
    const checks = (): number => (existsSync(counter) ? readCount(counter) : 0);
    expect(checks()).toBe(1);
    analyzer.reset();
    await analyzer.analyze(request({ interpreter }));
    expect(checks()).toBe(2);
  });

  it("doesn't remember a failed check, so a fixed interpreter works on the next try", async () => {
    const python = path.join(scratch, "later-python");
    const analyzer = new Analyzer();
    const interpreter = { path: python, source: "setting" } as const;
    expect((await analyzer.analyze(request({ interpreter }))).kind).toBe("no-python");
    writeFileSync(python, `#!/bin/sh\nexec ${JSON.stringify(PYTHON)} "$@"\n`);
    chmodSync(python, 0o755);
    expect((await analyzer.analyze(request({ interpreter }))).kind).toBe("ok");
  });
});

describe("atLeast", () => {
  it.each([
    ["3.10.0", true],
    ["3.14.2", true],
    ["4.0.0", true],
    ["3.9.18", false],
    ["2.7.18", false],
  ])("%s >= 3.10: %s", (version, expected) => {
    expect(atLeast(version, [3, 10])).toBe(expected);
  });
});

function readCount(file: string): number {
  return readFileSync(file, "utf8").trim().split("\n").length;
}
