import { describe, expect, it } from "vitest";

import { isToExtension, isToPanel } from "../../src/webview/messages";

describe("isToPanel", () => {
  it.each([
    ["show", { type: "show", fileName: "a.py", fileMap: { symbols: [], calls: [] }, keepView: false }],
    ["error", { type: "error", fileName: "a.py", text: "invalid", keepDrawing: true }],
    ["cursor on a line", { type: "cursor", line: 12 }],
    ["cursor elsewhere", { type: "cursor", line: null }],
  ])("accepts %s", (_label, message) => {
    expect(isToPanel(message)).toBe(true);
  });

  it.each([
    ["null", null],
    ["no file name", { type: "show", fileMap: { symbols: [], calls: [] }, keepView: false }],
    ["no file map", { type: "show", fileName: "a.py", keepView: false }],
    ["no keepView", { type: "show", fileName: "a.py", fileMap: { symbols: [], calls: [] } }],
    ["a malformed file map", { type: "show", fileName: "a.py", fileMap: { symbols: "x", calls: [] }, keepView: false }],
    ["an error without text", { type: "error", fileName: "a.py", keepDrawing: false }],
    ["an error without keepDrawing", { type: "error", fileName: "a.py", text: "x" }],
    ["a cursor on line 0", { type: "cursor", line: 0 }],
    ["a cursor without a line", { type: "cursor" }],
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
    ["reveal", { type: "reveal", line: 83 }],
  ])("accepts %s", (_label, message) => {
    expect(isToExtension(message)).toBe(true);
  });

  it.each([
    ["a string", "ready"],
    ["an array", [{ type: "ready" }]],
    ["negative counts", { type: "rendered", boxes: -1, arrows: 0, ms: 1 }],
    ["fractional counts", { type: "rendered", boxes: 1.5, arrows: 0, ms: 1 }],
    ["a failure without a message", { type: "failed" }],
    ["a reveal without a line", { type: "reveal" }],
    ["a reveal of line 0", { type: "reveal", line: 0 }],
    ["an unknown type", { type: "steal" }],
  ])("rejects %s", (_label, message) => {
    expect(isToExtension(message)).toBe(false);
  });
});
