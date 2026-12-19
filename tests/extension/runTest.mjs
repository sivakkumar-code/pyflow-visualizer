// Downloads VS Code (cached in .vscode-test/), starts it with this extension and the test workspace, and runs
// tests/extension/suite.ts (bundled to out/tests/extension/suite.js) inside it.
//
//   npm run test:extension                              the oldest VS Code we support (engines.vscode)
//   VSCODE_TEST_VERSION=stable npm run test:extension   the newest release
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runTests } from "@vscode/test-electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

await runTests({
  version: process.env.VSCODE_TEST_VERSION ?? "1.140.0",
  extensionDevelopmentPath: root,
  extensionTestsPath: path.join(root, "out/tests/extension/suite.js"),
  launchArgs: [
    path.join(root, "tests/extension/workspace"),
    "--disable-extensions", // only our extension (and VS Code's built-ins) are loaded
    "--disable-workspace-trust",
  ],
});
