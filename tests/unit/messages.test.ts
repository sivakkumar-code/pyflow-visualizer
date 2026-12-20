import { describe, expect, it } from "vitest";

import { isToExtension, isToPanel } from "../../src/webview/messages";

describe("isToPanel", () => {
  it.each([
    ["show", { type: "show", fileName: "a.py", fileMap: { symbols: [], calls: [] } }],
    ["error", { type: "error", fileName: "a.py", text: "invalid" }],
  ])("accepts %s", (_label, message) => {
    expect(isToPanel(message)).toBe(true);
  });

  it.each([
    ["null", null],
    ["no file name", { type: "show", fileMap: { symbols: [], calls: [] } }],
    ["no file map", { type: "show", fileName: "a.py" }],
    ["a malformed file map", { type: "show", fileName: "a.py", fileMap: { symbols: "x", calls: [] } }],
    ["an error without text", { type: "error", fileName: "a.py" }],
    ["an unknown type", { type: "explode", fileName: "a.py" }],
  ])("rejects %s", (_label, message) => {
    expect(isToPanel(message)).toBe(false);
  });
});

describe("isToExtension", () => {
  it.each([
    ["ready", { type: "ready" }],
    ["rendered", { type: "rendered", boxes: 3, arrows: 0, ms: 12.5 }],
    ["failed", { type: "failed", message: "boom" }],
  ])("accepts %s", (_label, message) => {
    expect(isToExtension(message)).toBe(true);
  });

  it.each([
    ["a string", "ready"],
    ["an array", [{ type: "ready" }]],
    ["negative counts", { type: "rendered", boxes: -1, arrows: 0, ms: 1 }],
    ["fractional counts", { type: "rendered", boxes: 1.5, arrows: 0, ms: 1 }],
    ["a failure without a message", { type: "failed" }],
    ["an unknown type", { type: "steal" }],
  ])("rejects %s", (_label, message) => {
    expect(isToExtension(message)).toBe(false);
  });
});
