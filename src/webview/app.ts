// The PyFlow panel as an app: everything the page does, given the page (`doc`) and VS Code's messaging (`api`).
// main.ts starts it inside the webview; unit tests start it in a simulated page with a fake `api`.
//
// Two pictures, one at a time: the file map, or the flowchart of one function. The flowchart follows the cursor: it
// switches when the cursor moves into another function. The dropdown or a double-click in the file map picks one;
// that choice stays until the cursor moves into a different function.
import { summarize } from "../message";
import { functionAtLine, flowSummary } from "./flow";
import { layoutFlowchart } from "./flowLayout";
import { renderFlow } from "./flowRender";
import { type Drawing, flowDrawing, mapDrawing } from "./drawings";
import { fileMapToGraph } from "./graph";
import { type Card, isClick, isDoubleClick, placeCard, type Rect } from "./interaction";
import { layoutGraph } from "./layout";
import { isToPanel, type PanelView, type ToExtension, type ToPanel } from "./messages";
import { FLOW_LABEL, MAP_LABEL } from "./page";
import { renderScene } from "./render";
import { centerOn, fit, pan, type ViewBox, zoom } from "./view";

export interface PanelState {
  imports: boolean; // "Show imports" is on
  view: PanelView; // the picture last chosen
}

export interface VsCodeApi {
  postMessage(message: ToExtension): void;
  getState(): unknown; // kept by VS Code while the panel exists, even when its page reloads
  setState(state: PanelState): void;
}

export interface PanelApp {
  /** Handle one message from the extension; resolves when it's fully handled (drawn, for "show"). */
  receive(message: unknown): Promise<void>;
}

type ShowMessage = Extract<ToPanel, { type: "show" }>;

export function createPanelApp(doc: Document, api: VsCodeApi): PanelApp {
  const win = doc.defaultView ?? window;
  const required = <T extends Element>(selector: string, type: abstract new () => T): T => {
    const found = doc.querySelector(selector);
    if (!(found instanceof type)) throw new Error(`the panel's page has no ${type.name} at ${selector}`);
    return found;
  };
  const svg = required("#map", SVGSVGElement);
  const title = required("#title", HTMLElement);
  const status = required("#status", HTMLElement);
  const importsButton = required("#imports", HTMLButtonElement);
  const mapButton = required("#view-map", HTMLButtonElement);
  const flowButton = required("#view-flow", HTMLButtonElement);
  const functionPicker = required("#function", HTMLSelectElement);
  const search = required("#search", HTMLInputElement);
  const card = required("#card", HTMLElement);

  const saved = (api.getState() ?? {}) as Partial<PanelState>;
  let showImports = saved.imports === true;
  let view: PanelView = saved.view === "flow" ? "flow" : "map";

  let lastShow: ShowMessage | undefined; // redrawn on a view change or "Show imports", without asking the extension
  let shownFunction: string | null = null; // the flowchart shown (or to show, in the flowchart view)
  let cursorFunction: string | null = null; // the function the cursor was last seen in
  let drawn: Drawing | undefined;
  let elements = new Map<string, Element>(); // data-id -> drawn element
  let viewBox: ViewBox = { x: 0, y: 0, width: 1, height: 1 };
  let drawing = 0; // increases with each drawing, so a slow layout can't overwrite a newer one
  let cursorLine: number | null = null;
  let matches: string[] = [];
  let matchIndex = -1;
  let hovered: string | null = null; // the box or arrow under the pointer
  let lastClick: { id: string; time: number } | null = null; // for double-clicks
  let press: { x: number; y: number; id: string | null; last: { x: number; y: number } } | null = null;

  // ---------- drawing ----------

  function viewport(): { width: number; height: number } {
    const rect = svg.getBoundingClientRect();
    return { width: Math.max(rect.width, 1), height: Math.max(rect.height, 1) };
  }

  function apply(next: ViewBox): void {
    viewBox = next;
    svg.setAttribute(
      "viewBox",
      `${String(viewBox.x)} ${String(viewBox.y)} ${String(viewBox.width)} ${String(viewBox.height)}`,
    );
  }

  function setStatus(text: string, isError: boolean): void {
    status.textContent = text;
    status.className = isError ? "status error" : "status";
  }

  function saveState(): void {
    api.setState({ imports: showImports, view });
  }

  function charts(): ShowMessage["flowcharts"]["functions"] {
    return lastShow?.flowcharts.functions ?? [];
  }

  /** Draw the chosen picture of the last file shown. */
  async function draw(keepView: boolean): Promise<void> {
    const message = lastShow;
    if (message === undefined) return;
    const ticket = ++drawing;
    updateToolbar();
    setStatus("Laying out…", false);
    const started = performance.now();

    let next: Drawing | null;
    let summary: string;
    if (view === "map") {
      const graph = fileMapToGraph(message.fileMap, { imports: showImports });
      const scene = await layoutGraph(graph);
      if (ticket !== drawing) return; // a newer drawing started while this one was being laid out
      renderScene(svg, scene);
      next = mapDrawing(graph, scene, new Set(charts().map((chart) => chart.id)));
      summary =
        message.fileMap.symbols.length === 0 ? "No functions or classes in this file." : summarize(message.fileMap);
    } else {
      const chart = charts().find((c) => c.id === shownFunction);
      if (chart === undefined) {
        svg.replaceChildren();
        next = null;
        summary = "No functions in this file, so there's no flowchart to draw.";
      } else {
        const scene = await layoutFlowchart(chart);
        if (ticket !== drawing) return;
        renderFlow(svg, scene);
        next = flowDrawing(chart, scene);
        summary = flowSummary(chart);
      }
    }

    hideCard();
    hovered = null;
    lastClick = null;
    drawn = next ?? undefined;
    elements = new Map([...svg.querySelectorAll("[data-id]")].map((el) => [el.getAttribute("data-id") ?? "", el]));
    svg.setAttribute("aria-label", view === "map" ? MAP_LABEL : FLOW_LABEL);
    setStatus(summary, false);
    if (!keepView && drawn !== undefined) apply(fit(drawn.size, viewport()));
    markCursor();
    runSearch(false);
    api.postMessage({
      type: "rendered",
      view,
      flowchart: view === "flow" && drawn !== undefined ? shownFunction : null,
      boxes: drawn?.boxes ?? 0,
      arrows: drawn?.arrows ?? 0,
      ms: Math.round(performance.now() - started),
    });
  }

  /** draw(), reporting a failure in the panel and to the extension's log instead of throwing. */
  async function redraw(keepView: boolean): Promise<void> {
    try {
      await draw(keepView);
    } catch (error) {
      setStatus("PyFlow couldn't draw this file. The details are in the PyFlow output panel.", true);
      api.postMessage({
        type: "failed",
        message: error instanceof Error ? (error.stack ?? error.message) : String(error),
      });
    }
  }

  async function show(message: ShowMessage): Promise<void> {
    const sameFile = lastShow?.fileName === message.fileName;
    const keepView = message.keepView && sameFile && drawn !== undefined && (message.view ?? view) === view;
    lastShow = message;
    title.textContent = message.fileName;
    if (message.view !== null && message.view !== view) {
      view = message.view;
      saveState();
    }
    cursorLine = message.cursor;
    cursorFunction = functionAtLine(charts(), cursorLine);
    const ids = new Set(charts().map((chart) => chart.id));
    if (message.view === "flow" && cursorFunction !== null) {
      shownFunction = cursorFunction; // "Show Flowchart": the function the cursor is in
    } else if (!sameFile || shownFunction === null || !ids.has(shownFunction)) {
      shownFunction = cursorFunction ?? charts()[0]?.id ?? null;
    }
    fillFunctionPicker();
    await redraw(keepView);
  }

  function showError(message: Extract<ToPanel, { type: "error" }>): void {
    title.textContent = message.fileName;
    setStatus(
      message.keepDrawing ? `${message.text} (showing the last version that could be read)` : message.text,
      true,
    );
    if (!message.keepDrawing) {
      ++drawing; // anything still being laid out is now out of date
      svg.replaceChildren();
      lastShow = undefined;
      drawn = undefined;
      elements = new Map();
      shownFunction = null;
      fillFunctionPicker();
    }
  }

  function cursorMoved(line: number | null): void {
    cursorLine = line;
    const inFunction = functionAtLine(charts(), line);
    if (inFunction !== cursorFunction) {
      cursorFunction = inFunction;
      if (inFunction !== null && inFunction !== shownFunction) {
        shownFunction = inFunction;
        functionPicker.value = inFunction;
        if (view === "flow") {
          void redraw(false); // marks the cursor's box when drawn
          return;
        }
      }
    }
    markCursor();
  }

  async function receive(message: unknown): Promise<void> {
    if (!isToPanel(message)) return;
    switch (message.type) {
      case "show":
        await show(message);
        break;
      case "error":
        showError(message);
        break;
      case "cursor":
        cursorMoved(message.line);
        break;
    }
  }

  // ---------- highlights: cursor, hover, search ----------

  function setClass(ids: Iterable<string>, className: string): void {
    for (const el of svg.querySelectorAll(`.${className}`)) el.classList.remove(className);
    for (const id of ids) elements.get(id)?.classList.add(className);
  }

  function markCursor(): void {
    const id = drawn !== undefined && cursorLine !== null ? drawn.boxAtLine(cursorLine) : null;
    setClass(id === null ? [] : [id], "current");
  }

  function highlight(id: string | null): void {
    const lit = id === null ? null : (drawn?.lit(id) ?? null);
    if (lit === null) {
      svg.classList.remove("focusing");
      setClass([], "lit");
      return;
    }
    setClass(lit, "lit");
    svg.classList.add("focusing");
  }

  function runSearch(move: boolean): void {
    matches = drawn === undefined ? [] : drawn.search(search.value);
    if (matches.length === 0) matchIndex = -1;
    else if (move) matchIndex = (matchIndex + 1) % matches.length;
    else matchIndex = Math.min(matchIndex, matches.length - 1);
    setClass(matches, "match");
    const active = matches[matchIndex];
    setClass(active === undefined ? [] : [active], "active-match");
    search.classList.toggle("no-match", search.value.trim() !== "" && matches.length === 0);
    if (move && active !== undefined) {
      const center = drawn?.center(active);
      if (center) apply(centerOn(viewBox, center));
    }
  }

  // ---------- hover card ----------

  function showCard(content: Card, anchor: Rect): void {
    const line = (className: string, text: string): HTMLElement => {
      const el = doc.createElement("div");
      el.className = className;
      el.textContent = text; // text, never HTML: docstrings and code come from the analyzed file
      return el;
    };
    const parts = [line("card-title", content.title)];
    if (content.subtitle !== "") parts.push(line("card-subtitle", content.subtitle));
    for (const decorator of content.decorators) parts.push(line("card-code", decorator));
    if (content.code !== null) parts.push(line("card-code", content.code));
    if (content.docstring !== null) parts.push(line("card-doc", content.docstring));
    if (content.footer !== null) parts.push(line("card-footer", content.footer));
    card.replaceChildren(...parts);
    card.hidden = false;
    const place = placeCard(
      anchor,
      { width: card.offsetWidth, height: card.offsetHeight },
      { width: win.innerWidth, height: win.innerHeight },
    );
    card.style.left = `${String(place.left)}px`;
    card.style.top = `${String(place.top)}px`;
  }

  /** A box's card goes beside the box (never over it); an arrow is thin, so its card sits next to the pointer. */
  function anchorFor(id: string, clientX: number, clientY: number): Rect {
    const shape = elements.get(id)?.querySelector(".shape");
    if (drawn?.isArrow(id) !== true && shape) {
      const r = shape.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
    return { left: clientX, top: clientY + 8, right: clientX + 8, bottom: clientY + 8 };
  }

  function hideCard(): void {
    card.hidden = true;
  }

  function hover(id: string | null, clientX: number, clientY: number): void {
    highlight(id);
    const content = id === null ? null : (drawn?.card(id) ?? null);
    if (id === null || content === null) hideCard();
    else showCard(content, anchorFor(id, clientX, clientY));
  }

  // ---------- click and double-click ----------

  function click(id: string | null): void {
    if (drawn === undefined || id === null) return;
    const now = performance.now();
    if (isDoubleClick(lastClick, id, now)) {
      lastClick = null;
      const chart = drawn.flowchartFor(id);
      if (chart !== null) {
        openFlowchart(chart);
        return;
      }
    } else {
      lastClick = { id, time: now };
    }
    const line = drawn.clickLine(id);
    if (line !== null) api.postMessage({ type: "reveal", line });
  }

  function openFlowchart(id: string): void {
    shownFunction = id;
    functionPicker.value = id;
    setView("flow");
  }

  // ---------- pointer: drag to pan, click to open, hover for the card ----------

  const idAt = (target: EventTarget | null): string | null =>
    target instanceof Element ? (target.closest("[data-id]")?.getAttribute("data-id") ?? null) : null;

  svg.addEventListener("pointerdown", (event) => {
    press = {
      x: event.clientX,
      y: event.clientY,
      id: idAt(event.target),
      last: { x: event.clientX, y: event.clientY },
    };
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener("pointermove", (event) => {
    if (press !== null) {
      if (!isClick(press, { x: event.clientX, y: event.clientY })) {
        svg.classList.add("dragging");
        hideCard();
      }
      apply(pan(viewBox, event.clientX - press.last.x, event.clientY - press.last.y, viewport()));
      press.last = { x: event.clientX, y: event.clientY };
      return;
    }
    const id = idAt(event.target);
    if (id !== hovered) {
      hovered = id;
      hover(id, event.clientX, event.clientY);
    } else if (id !== null && !card.hidden && drawn?.isArrow(id) === true) {
      hover(id, event.clientX, event.clientY); // an arrow's card follows the pointer
    }
  });
  svg.addEventListener("pointerup", (event) => {
    if (press !== null && isClick(press, { x: event.clientX, y: event.clientY })) click(press.id);
    press = null;
    svg.classList.remove("dragging");
  });
  svg.addEventListener("pointercancel", () => {
    press = null;
    svg.classList.remove("dragging");
  });
  svg.addEventListener("pointerleave", () => {
    if (press !== null) return;
    hovered = null;
    hover(null, 0, 0);
  });

  // ---------- zoom ----------

  function zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const rect = svg.getBoundingClientRect();
    const at =
      clientX === undefined || clientY === undefined || rect.width === 0
        ? { fx: 0.5, fy: 0.5 }
        : { fx: (clientX - rect.left) / rect.width, fy: (clientY - rect.top) / rect.height };
    apply(zoom(viewBox, factor, at, viewport()));
  }

  function fitAll(): void {
    if (drawn !== undefined) apply(fit(drawn.size, viewport()));
  }

  svg.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      hideCard();
      if (event.ctrlKey || event.metaKey) {
        zoomBy(Math.exp(-event.deltaY / 200), event.clientX, event.clientY); // pinch on a trackpad sends ctrlKey
      } else {
        apply(pan(viewBox, -event.deltaX, -event.deltaY, viewport())); // two-finger scroll moves the drawing
      }
    },
    { passive: false },
  );

  // ---------- toolbar and keys ----------

  function updateToolbar(): void {
    mapButton.setAttribute("aria-pressed", String(view === "map"));
    flowButton.setAttribute("aria-pressed", String(view === "flow"));
    importsButton.hidden = view !== "map"; // imports belong to the file map
    functionPicker.hidden = view !== "flow";
    importsButton.setAttribute("aria-pressed", String(showImports));
    importsButton.textContent = showImports ? "Hide imports" : "Show imports";
  }

  function fillFunctionPicker(): void {
    const options = charts().map((chart) => {
      const option = doc.createElement("option");
      option.value = chart.id;
      option.textContent = chart.id; // text, never HTML
      return option;
    });
    functionPicker.replaceChildren(...options);
    functionPicker.disabled = options.length === 0;
    if (shownFunction !== null) functionPicker.value = shownFunction;
  }

  function setView(next: PanelView): void {
    const changed = next !== view;
    view = next;
    saveState();
    updateToolbar();
    if (changed || next === "flow") void redraw(false);
  }

  updateToolbar();
  mapButton.addEventListener("click", () => {
    if (view !== "map") setView("map");
  });
  flowButton.addEventListener("click", () => {
    if (view !== "flow") setView("flow");
  });
  functionPicker.addEventListener("change", () => {
    shownFunction = functionPicker.value;
    if (view === "flow") void redraw(false);
  });
  importsButton.addEventListener("click", () => {
    showImports = !showImports;
    saveState();
    updateToolbar();
    void redraw(false);
  });
  doc.querySelector("#zoom-in")?.addEventListener("click", () => {
    zoomBy(1.25);
  });
  doc.querySelector("#zoom-out")?.addEventListener("click", () => {
    zoomBy(0.8);
  });
  doc.querySelector("#fit")?.addEventListener("click", fitAll);

  search.addEventListener("input", () => {
    matchIndex = -1;
    runSearch(false);
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      runSearch(true);
    } else if (event.key === "Escape") {
      search.value = "";
      runSearch(false);
      search.blur();
    }
  });

  win.addEventListener("keydown", (event) => {
    if (event.target === search || event.target === functionPicker) return; // typing there isn't a shortcut
    if (event.key === "+" || event.key === "=") zoomBy(1.25);
    else if (event.key === "-") zoomBy(0.8);
    else if (event.key === "0") fitAll();
    else if (event.key === "/" || ((event.metaKey || event.ctrlKey) && event.key === "f")) {
      event.preventDefault();
      search.focus();
    }
  });
  win.addEventListener("resize", fitAll);

  win.addEventListener("message", (event: MessageEvent<unknown>) => {
    void receive(event.data);
  });
  api.postMessage({ type: "ready" });
  return { receive };
}
