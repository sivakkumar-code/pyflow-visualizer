// Messages between the extension and the file-map panel (a webview: a sandboxed page that can't call VS Code's API
// directly, only post messages). Both sides check what they receive.
import type { FileMap } from "../analyzer/protocol";

/** Extension → panel */
export type ToPanel =
  { type: "show"; fileName: string; fileMap: FileMap } | { type: "error"; fileName: string; text: string };

/** Panel → extension */
export type ToExtension =
  | { type: "ready" } // the panel's script is running and can receive messages
  | { type: "rendered"; boxes: number; arrows: number; ms: number } // the picture is drawn
  | { type: "failed"; message: string }; // drawing failed; the message goes to the log

export function isToPanel(value: unknown): value is ToPanel {
  if (!isRecord(value) || typeof value.fileName !== "string") return false;
  if (value.type === "show") {
    const fileMap = value.fileMap;
    return isRecord(fileMap) && Array.isArray(fileMap.symbols) && Array.isArray(fileMap.calls);
  }
  return value.type === "error" && typeof value.text === "string";
}

export function isToExtension(value: unknown): value is ToExtension {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case "ready":
      return true;
    case "rendered":
      return isCount(value.boxes) && isCount(value.arrows) && typeof value.ms === "number";
    case "failed":
      return typeof value.message === "string";
    default:
      return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
