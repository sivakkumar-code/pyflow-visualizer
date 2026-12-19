import { defineConfig } from "vitest/config";

// Unit tests: plain functions, no VS Code. The extension itself (src/extension.ts) is tested inside a real VS Code
// by tests/extension/, so it's left out of unit-test coverage.
export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/extension.ts"],
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
