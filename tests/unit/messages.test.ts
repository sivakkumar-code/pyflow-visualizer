import { describe, expect, it } from "vitest";

import { isToExtension, isToPanel } from "../../src/webview/messages";

const show = {
  type: "show",
  fileName: "a.py",
  fileMap: { symbols: [], calls: [] },
  flowcharts: { functions: [] },
  keepView: false,
  cursor: null,
  view: null,
};
const rendered = { type: "rendered", view: "map", flowchart: null, boxes: 3, arrows: 0, ms: 12.5 };

describe("isToPanel", () => {
  it.each([
    ["show", show],
    ["show with the cursor and a view", { ...show, cursor: 7, view: "flow" }],
    ["error", { type: "error", fileName: "a.py", text: "invalid", keepDrawing: true }],
    ["cursor on a line", { type: "cursor", line: 12 }],
    ["cursor elsewhere", { type: "cursor", line: null }],
  ])("accepts %s", (_label, message) => {
    expect(isToPanel(message)).toBe(true);
  });

  it.each([
    ["null", null],
    ["no file name", { ...show, fileName: undefined }],
    ["no file map", { ...show, fileMap: undefined }],
    ["no keepView", { ...show, keepView: undefined }],
    ["a malformed file map", { ...show, fileMap: { symbols: "x", calls: [] } }],
    ["no flowcharts", { ...show, flowcharts: undefined }],
    ["malformed flowcharts", { ...show, flowcharts: { functions: {} } }],
    ["a cursor on line 0", { ...show, cursor: 0 }],
    ["an unknown view", { ...show, view: "3d" }],
    ["an error without text", { type: "error", fileName: "a.py", keepDrawing: false }],
    ["an error without keepDrawing", { type: "error", fileName: "a.py", text: "x" }],
    ["a cursor message on line 0", { type: "cursor", line: 0 }],
    ["a cursor without a line", { type: "cursor" }],
    ["an unknown type", { type: "explode", fileName: "a.py" }],
  ])("rejects %s", (_label, message) => {
    expect(isToPanel(message)).toBe(false);
  });
});

describe("isToExtension", () => {
  it.each([
    ["ready", { type: "ready" }],
    ["rendered (map)", rendered],
    ["rendered (flowchart)", { ...rendered, view: "flow", flowchart: "Gateway.call_tool" }],
    ["failed", { type: "failed", message: "boom" }],
    ["reveal", { type: "reveal", line: 83 }],
  ])("accepts %s", (_label, message) => {
    expect(isToExtension(message)).toBe(true);
  });

  it.each([
    ["a string", "ready"],
    ["an array", [{ type: "ready" }]],
    ["negative counts", { ...rendered, boxes: -1 }],
    ["fractional counts", { ...rendered, boxes: 1.5 }],
    ["a render without its view", { ...rendered, view: undefined }],
    ["a flowchart id that isn't text", { ...rendered, flowchart: 3 }],
    ["a failure without a message", { type: "failed" }],
    ["a reveal without a line", { type: "reveal" }],
    ["a reveal of line 0", { type: "reveal", line: 0 }],
    ["an unknown type", { type: "steal" }],
  ])("rejects %s", (_label, message) => {
    expect(isToExtension(message)).toBe(false);
  });
});
