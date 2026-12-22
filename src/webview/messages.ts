// Messages between the extension and the PyFlow panel (a webview: a sandboxed page that can't call VS Code's API
// directly, only post messages). Both sides check what they receive.
import type { FileFlowcharts, FileMap } from "../analyzer/protocol";

/** The panel's two pictures: the whole file, or one function's flowchart. */
export type PanelView = "map" | "flow";

/** Extension → panel */
export type ToPanel =
  // draw this file; keepView: same file redrawn (after a save), so keep the zoom and position; cursor: the cursor's
  // line in this file (null: not in it), so the flowchart can start at the right function; view: switch to this
  // picture (the two commands), or null to keep the one the user chose
  | {
      type: "show";
      fileName: string;
      fileMap: FileMap;
      flowcharts: FileFlowcharts;
      keepView: boolean;
      cursor: number | null;
      view: PanelView | null;
    }
  // couldn't read the file; keepDrawing: it's the file already shown (e.g. saved with a syntax error), keep the
  // last good picture and show the problem above it
  | { type: "error"; fileName: string; text: string; keepDrawing: boolean }
  // the line the cursor is on in the shown file (null: the cursor is in another file)
  | { type: "cursor"; line: number | null };

/** Panel → extension */
export type ToExtension =
  | { type: "ready" } // the panel's script is running and can receive messages
  // a picture is drawn: which one (flowchart: the function's id), and how big
  | { type: "rendered"; view: PanelView; flowchart: string | null; boxes: number; arrows: number; ms: number }
  | { type: "failed"; message: string } // drawing failed; the message goes to the log
  | { type: "reveal"; line: number }; // the user clicked something: show this line of the file in the editor

export function isToPanel(value: unknown): value is ToPanel {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case "show": {
      const { fileMap, flowcharts } = value;
      return (
        typeof value.fileName === "string" &&
        typeof value.keepView === "boolean" &&
        (value.cursor === null || isLine(value.cursor)) &&
        (value.view === null || isView(value.view)) &&
        isRecord(fileMap) &&
        Array.isArray(fileMap.symbols) &&
        Array.isArray(fileMap.calls) &&
        isRecord(flowcharts) &&
        Array.isArray(flowcharts.functions)
      );
    }
    case "error":
      return (
        typeof value.fileName === "string" && typeof value.text === "string" && typeof value.keepDrawing === "boolean"
      );
    case "cursor":
      return value.line === null || isLine(value.line);
    default:
      return false;
  }
}

export function isToExtension(value: unknown): value is ToExtension {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case "ready":
      return true;
    case "rendered":
      return (
        isView(value.view) &&
        (value.flowchart === null || typeof value.flowchart === "string") &&
        isCount(value.boxes) &&
        isCount(value.arrows) &&
        typeof value.ms === "number"
      );
    case "failed":
      return typeof value.message === "string";
    case "reveal":
      return isLine(value.line);
    default:
      return false;
  }
}

function isView(value: unknown): value is PanelView {
  return value === "map" || value === "flow";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isLine(value: unknown): boolean {
  return isCount(value) && (value as number) >= 1;
}
