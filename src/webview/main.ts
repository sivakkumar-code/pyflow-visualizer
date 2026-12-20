// The file-map panel's script. Runs inside the webview (a browser page), bundled to dist/webview.js.
import { summarize } from "../message";
import { fileMapToGraph } from "./graph";
import { layoutGraph } from "./layout";
import { isToPanel, type ToExtension, type ToPanel } from "./messages";
import { renderScene } from "./render";
import { fit, pan, type ViewBox, zoom } from "./view";

interface PanelState {
  imports: boolean; // "Show imports" is on
}

interface VsCodeApi {
  postMessage(message: ToExtension): void;
  getState(): unknown; // kept by VS Code while the panel exists, even when its page reloads
  setState(state: PanelState): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

/** The element for `selector`, checked to be of the expected type (the page and this script must match). */
function required<T extends Element>(selector: string, type: abstract new () => T): T {
  const found = document.querySelector(selector);
  if (!(found instanceof type)) throw new Error(`the panel's page has no ${type.name} at ${selector}`);
  return found;
}

const vscode = acquireVsCodeApi();
const svg = required("#map", SVGSVGElement);
const title = required("#title", HTMLElement);
const status = required("#status", HTMLElement);
const importsButton = required("#imports", HTMLButtonElement);

const saved = vscode.getState();
let showImports = typeof saved === "object" && saved !== null && (saved as Partial<PanelState>).imports === true;
let lastMessage: ToPanel | undefined; // redrawn when "Show imports" changes, without asking the extension again

let content = { width: 1, height: 1 };
let view: ViewBox = { x: 0, y: 0, width: 1, height: 1 };
let drawing = 0; // increases with each message, so a slow layout can't overwrite a newer one

function viewport(): { width: number; height: number } {
  const rect = svg.getBoundingClientRect();
  return { width: Math.max(rect.width, 1), height: Math.max(rect.height, 1) };
}

function apply(next: ViewBox): void {
  view = next;
  svg.setAttribute("viewBox", `${String(view.x)} ${String(view.y)} ${String(view.width)} ${String(view.height)}`);
}

async function show(message: ToPanel): Promise<void> {
  lastMessage = message;
  const ticket = ++drawing;
  title.textContent = message.fileName;
  if (message.type === "error") {
    svg.replaceChildren();
    status.textContent = message.text;
    status.className = "status error";
    return;
  }
  status.textContent = "Laying out…";
  status.className = "status";
  const started = performance.now();
  const scene = await layoutGraph(fileMapToGraph(message.fileMap, { imports: showImports }));
  if (ticket !== drawing) return; // a newer message arrived while this one was being laid out
  content = renderScene(svg, scene);
  status.textContent =
    message.fileMap.symbols.length === 0 ? "No functions or classes in this file." : summarize(message.fileMap);
  apply(fit(content, viewport()));
  vscode.postMessage({
    type: "rendered",
    boxes: scene.boxes.length,
    arrows: scene.edges.length,
    ms: Math.round(performance.now() - started),
  });
}

function draw(message: ToPanel): void {
  show(message).catch((error: unknown) => {
    status.textContent = "PyFlow couldn't draw this file. The details are in the PyFlow output panel.";
    status.className = "status error";
    vscode.postMessage({
      type: "failed",
      message: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
  });
}

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (isToPanel(event.data)) draw(event.data);
});

// ---------- "Show imports" ----------

function updateImportsButton(): void {
  importsButton.setAttribute("aria-pressed", String(showImports));
  importsButton.textContent = showImports ? "Hide imports" : "Show imports";
}
updateImportsButton();
importsButton.addEventListener("click", () => {
  showImports = !showImports;
  vscode.setState({ imports: showImports });
  updateImportsButton();
  if (lastMessage !== undefined) draw(lastMessage);
});

// ---------- zoom and pan ----------

function zoomBy(factor: number, clientX?: number, clientY?: number): void {
  const rect = svg.getBoundingClientRect();
  const at =
    clientX === undefined || clientY === undefined
      ? { fx: 0.5, fy: 0.5 }
      : { fx: (clientX - rect.left) / rect.width, fy: (clientY - rect.top) / rect.height };
  apply(zoom(view, factor, at, viewport()));
}

svg.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      zoomBy(Math.exp(-event.deltaY / 200), event.clientX, event.clientY); // pinch on a trackpad sends ctrlKey
    } else {
      apply(pan(view, -event.deltaX, -event.deltaY, viewport())); // two-finger scroll moves the drawing
    }
  },
  { passive: false },
);

let dragFrom: { x: number; y: number } | null = null;
svg.addEventListener("pointerdown", (event) => {
  dragFrom = { x: event.clientX, y: event.clientY };
  svg.setPointerCapture(event.pointerId);
  svg.classList.add("dragging");
});
svg.addEventListener("pointermove", (event) => {
  if (dragFrom === null) return;
  apply(pan(view, event.clientX - dragFrom.x, event.clientY - dragFrom.y, viewport()));
  dragFrom = { x: event.clientX, y: event.clientY };
});
const endDrag = (): void => {
  dragFrom = null;
  svg.classList.remove("dragging");
};
svg.addEventListener("pointerup", endDrag);
svg.addEventListener("pointercancel", endDrag);

document.querySelector("#zoom-in")?.addEventListener("click", () => {
  zoomBy(1.25);
});
document.querySelector("#zoom-out")?.addEventListener("click", () => {
  zoomBy(0.8);
});
document.querySelector("#fit")?.addEventListener("click", () => {
  apply(fit(content, viewport()));
});
window.addEventListener("keydown", (event) => {
  if (event.key === "+" || event.key === "=") zoomBy(1.25);
  else if (event.key === "-") zoomBy(0.8);
  else if (event.key === "0") apply(fit(content, viewport()));
});
window.addEventListener("resize", () => {
  apply(fit(content, viewport()));
});

vscode.postMessage({ type: "ready" });
