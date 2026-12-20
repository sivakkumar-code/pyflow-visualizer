import { defineConfig } from "vitest/config";

// Unit tests: plain functions, no VS Code. Three files are glue that needs VS Code itself, and are tested inside a
// real VS Code by tests/extension/ instead, so they're left out of unit-test coverage:
//   src/extension.ts    the command (VS Code API)
//   src/panel.ts        the webview panel (VS Code API)
//   src/webview/main.ts the panel page's startup script (VS Code's webview API); the extension test's "showing ..."
//                       result is only returned after this script has drawn the picture and reported back
export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/extension.ts", "src/panel.ts", "src/webview/main.ts"],
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
