// @vitest-environment happy-dom
// The whole panel app in a simulated page, driven like a user: pointer presses, moves and releases, hovering,
// typing. A fake VS Code API records what the panel sends back.
import { beforeEach, describe, expect, it } from "vitest";

import type { FileMap } from "../../src/analyzer/protocol";
import { createPanelApp, type PanelApp, type PanelState } from "../../src/webview/app";
import type { ToExtension } from "../../src/webview/messages";
import { PANEL_BODY } from "../../src/webview/page";
import { golden } from "./graph.test";

const GATEWAY = golden("agentshield_gateway_server");

interface Harness {
  app: PanelApp;
  sent: ToExtension[];
  state: PanelState | undefined;
  svg: SVGSVGElement;
  el: (selector: string) => Element;
}

function start(savedState?: PanelState): Harness {
  document.body.innerHTML = PANEL_BODY;
  const harness: Partial<Harness> & { sent: ToExtension[] } = { sent: [], state: savedState };
  const api = {
    postMessage: (message: ToExtension) => harness.sent.push(message),
    getState: () => savedState,
    setState: (state: PanelState) => {
      harness.state = state;
    },
  };
  const svg = document.querySelector("#map");
  if (!(svg instanceof SVGSVGElement)) throw new Error("no svg");
  harness.svg = svg;
  harness.el = (selector: string) => {
    const found = document.querySelector(selector);
    if (found === null) throw new Error(`nothing at ${selector}`);
    return found;
  };
  harness.app = createPanelApp(document, api);
  return harness as Harness;
}

async function showGateway(h: Harness, keepView = false): Promise<void> {
  await h.app.receive({ type: "show", fileName: "server.py", fileMap: GATEWAY, keepView });
}

const box = (h: Harness, id: string): Element => h.el(`[data-id="${id}"]`);

function pointer(target: Element, type: string, x: number, y: number): void {
  target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, pointerId: 1 }));
}

/** Press and release at the same spot: a click. */
function clickOn(h: Harness, target: Element): void {
  pointer(target.querySelector("rect, path") ?? target, "pointerdown", 100, 100);
  pointer(h.svg, "pointerup", 101, 100);
}

const reveals = (h: Harness): number[] => h.sent.flatMap((m) => (m.type === "reveal" ? [m.line] : []));

describe("the panel app", () => {
  let h: Harness;
  beforeEach(() => {
    h = start();
  });

  it("says it's ready, and reports each drawing back", async () => {
    expect(h.sent[0]).toEqual({ type: "ready" });
    await showGateway(h);
    const rendered = h.sent.find((m) => m.type === "rendered");
    // 11 symbols; no "module level" box: with imports hidden, top-level code calls nothing in the map
    expect(rendered).toMatchObject({ type: "rendered", boxes: 11, arrows: 5 });
    expect(h.el("#title").textContent).toBe("server.py");
    expect(h.el("#status").textContent).toBe(
      "2 classes, 9 functions and methods, and 37 calls (6 to code in this file)",
    );
  });

  it("ignores messages it doesn't understand", async () => {
    await h.app.receive({ type: "show", fileName: "x.py" });
    await h.app.receive("hello");
    expect(h.sent).toEqual([{ type: "ready" }]);
  });

  describe("clicking", () => {
    beforeEach(async () => {
      await showGateway(h);
    });

    it("a box asks VS Code to open that function's line", () => {
      clickOn(h, box(h, "Gateway.call_tool"));
      expect(reveals(h)).toEqual([83]);
    });

    it("an arrow opens its calls one after another", () => {
      const arrow = box(h, "Gateway.call_tool->_log_call");
      clickOn(h, arrow);
      clickOn(h, arrow);
      clickOn(h, arrow);
      expect(reveals(h)).toEqual([89, 106, 89]);
    });

    it("dragging is not a click: it moves the map instead", () => {
      const before = h.svg.getAttribute("viewBox");
      const target = box(h, "Gateway.call_tool").querySelector("rect");
      if (target === null) throw new Error("no rect");
      pointer(target, "pointerdown", 100, 100);
      pointer(h.svg, "pointermove", 160, 130);
      pointer(h.svg, "pointerup", 160, 130);
      expect(reveals(h)).toEqual([]);
      expect(h.svg.getAttribute("viewBox")).not.toBe(before);
    });

    it("the background does nothing", () => {
      clickOn(h, h.svg);
      expect(reveals(h)).toEqual([]);
    });
  });

  describe("hovering", () => {
    beforeEach(async () => {
      await showGateway(h);
    });

    it("shows a card with the signature and lights up the callers and callees", () => {
      const target = box(h, "_log_call").querySelector("rect");
      if (target === null) throw new Error("no rect");
      pointer(target, "pointermove", 200, 200);
      const card = h.el("#card");
      expect((card as HTMLElement).hidden).toBe(false);
      expect([...card.children].map((c) => c.textContent)).toEqual([
        "_log_call()",
        "function · lines 129–133",
        "_log_call(correlation_id, tool, outcome, started) -> None",
        "1 unresolved call · click to open",
      ]);
      expect(h.svg.classList.contains("focusing")).toBe(true);
      const lit = [...h.svg.querySelectorAll(".lit")].map((e) => e.getAttribute("data-id")).sort();
      expect(lit).toEqual(["Gateway", "Gateway.call_tool", "Gateway.call_tool->_log_call", "_log_call"]);
    });

    it("hides the card and the highlight when the pointer leaves", () => {
      const target = box(h, "_log_call").querySelector("rect");
      if (target === null) throw new Error("no rect");
      pointer(target, "pointermove", 200, 200);
      h.svg.dispatchEvent(new PointerEvent("pointerleave"));
      expect((h.el("#card") as HTMLElement).hidden).toBe(true);
      expect(h.svg.classList.contains("focusing")).toBe(false);
      expect(h.svg.querySelectorAll(".lit")).toHaveLength(0);
    });

    it("writes docstrings as text, never as HTML", async () => {
      const hostile: FileMap = {
        ...GATEWAY,
        symbols: GATEWAY.symbols.map((s) =>
          s.id === "_health" ? { ...s, docstring: "<img src=x onerror=alert(1)>" } : s,
        ),
      };
      await h.app.receive({ type: "show", fileName: "server.py", fileMap: hostile, keepView: false });
      const target = box(h, "_health").querySelector("rect");
      if (target === null) throw new Error("no rect");
      pointer(target, "pointermove", 10, 10);
      expect(h.el("#card").querySelector("img")).toBeNull();
      expect(h.el("#card").textContent).toContain("<img src=x onerror=alert(1)>");
    });
  });

  describe("following the cursor", () => {
    beforeEach(async () => {
      await showGateway(h);
    });

    const current = (): (string | null)[] =>
      [...h.svg.querySelectorAll(".current")].map((e) => e.getAttribute("data-id"));

    it("highlights the innermost function the cursor is in", async () => {
      await h.app.receive({ type: "cursor", line: 90 });
      expect(current()).toEqual(["Gateway.call_tool"]);
      await h.app.receive({ type: "cursor", line: 130 });
      expect(current()).toEqual(["_log_call"]);
    });

    it("highlights nothing between functions or in another file", async () => {
      await h.app.receive({ type: "cursor", line: 90 });
      await h.app.receive({ type: "cursor", line: 57 });
      expect(current()).toEqual([]);
      await h.app.receive({ type: "cursor", line: 90 });
      await h.app.receive({ type: "cursor", line: null });
      expect(current()).toEqual([]);
    });

    it("keeps the highlight when the map is redrawn", async () => {
      await h.app.receive({ type: "cursor", line: 90 });
      await showGateway(h, true);
      expect(current()).toEqual(["Gateway.call_tool"]);
    });
  });

  describe("search", () => {
    beforeEach(async () => {
      await showGateway(h);
    });

    const search = (): HTMLInputElement => h.el("#search") as HTMLInputElement;
    const ids = (className: string): (string | null)[] =>
      [...h.svg.querySelectorAll(`.${className}`)].map((e) => e.getAttribute("data-id"));
    const type = (text: string): void => {
      search().value = text;
      search().dispatchEvent(new Event("input"));
    };
    const key = (k: string): void => {
      search().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    };

    it("marks every match as you type", () => {
      type("tool");
      expect(ids("match")).toEqual(["Gateway.list_tools", "Gateway.call_tool", "_all_tools"]);
      expect(ids("active-match")).toEqual([]);
    });

    it("Enter goes to the next match and centres it", () => {
      type("tool");
      const before = h.svg.getAttribute("viewBox");
      key("Enter");
      expect(ids("active-match")).toEqual(["Gateway.list_tools"]);
      expect(h.svg.getAttribute("viewBox")).not.toBe(before);
      key("Enter");
      key("Enter");
      key("Enter");
      expect(ids("active-match")).toEqual(["Gateway.list_tools"]); // round again
    });

    it("flags a search with no match, and Escape clears it", () => {
      type("nothing here");
      expect(search().classList.contains("no-match")).toBe(true);
      type("tool");
      key("Escape");
      expect(search().value).toBe("");
      expect(ids("match")).toEqual([]);
    });

    it("typing in the search box doesn't trigger the zoom keys", () => {
      const before = h.svg.getAttribute("viewBox");
      search().dispatchEvent(new KeyboardEvent("keydown", { key: "-", bubbles: true }));
      expect(h.svg.getAttribute("viewBox")).toBe(before);
    });
  });

  describe("redrawing", () => {
    it("keeps the zoom and position after a save of the same file", async () => {
      await showGateway(h);
      h.el("#zoom-in").dispatchEvent(new MouseEvent("click"));
      const zoomed = h.svg.getAttribute("viewBox");
      await showGateway(h, true);
      expect(h.svg.getAttribute("viewBox")).toBe(zoomed);
    });

    it("fits a different file to the panel", async () => {
      await showGateway(h);
      h.el("#zoom-in").dispatchEvent(new MouseEvent("click"));
      const zoomed = h.svg.getAttribute("viewBox");
      await h.app.receive({ type: "show", fileName: "other.py", fileMap: GATEWAY, keepView: true });
      expect(h.svg.getAttribute("viewBox")).not.toBe(zoomed);
    });

    it("keeps the last picture under an error about the same file", async () => {
      await showGateway(h);
      await h.app.receive({
        type: "error",
        fileName: "server.py",
        text: "server.py isn't valid Python (line 3)",
        keepDrawing: true,
      });
      expect(h.svg.querySelectorAll("g.box").length).toBeGreaterThan(0);
      expect(h.el("#status").textContent).toBe(
        "server.py isn't valid Python (line 3) (showing the last version that could be read)",
      );
      expect(h.el("#status").className).toBe("status error");
    });

    it("clears the picture for an error about another file", async () => {
      await showGateway(h);
      await h.app.receive({ type: "error", fileName: "bad.py", text: "bad.py isn't valid Python", keepDrawing: false });
      expect(h.svg.querySelectorAll("g.box")).toHaveLength(0);
      clickOn(h, h.svg);
      expect(reveals(h)).toEqual([]);
    });
  });

  describe("Show imports", () => {
    it("is off by default, and turning it on draws the packages and remembers the choice", async () => {
      await showGateway(h);
      expect(h.svg.querySelectorAll(".kind-external")).toHaveLength(0);
      const button = h.el("#imports");
      button.dispatchEvent(new MouseEvent("click"));
      await new Promise((resolve) => setTimeout(resolve, 50)); // the redraw runs asynchronously
      expect(h.state).toEqual({ imports: true });
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(button.textContent).toBe("Hide imports");
      expect(h.svg.querySelectorAll(".kind-external").length).toBeGreaterThan(0);
    });

    it("starts on when the panel remembered it", async () => {
      h = start({ imports: true });
      await showGateway(h);
      expect(h.el("#imports").textContent).toBe("Hide imports");
      expect(h.svg.querySelectorAll(".kind-external").length).toBeGreaterThan(0);
    });
  });
});

describe("the panel app, more", () => {
  let h: Harness;
  beforeEach(async () => {
    h = start();
    await showGateway(h);
  });
  const viewBox = (): string | null => h.svg.getAttribute("viewBox");

  it("scrolling moves the map; Cmd/Ctrl + scroll (or a pinch) zooms", () => {
    const start = viewBox();
    h.svg.dispatchEvent(new WheelEvent("wheel", { deltaX: 0, deltaY: 40, cancelable: true }));
    const moved = viewBox();
    expect(moved).not.toBe(start);
    expect(moved?.split(" ").slice(2)).toEqual(start?.split(" ").slice(2)); // same size: only moved
    // happy-dom's WheelEvent drops ctrlKey and clientX/clientY (checked); a real browser keeps them, so set them here
    const pinch = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
    Object.defineProperties(pinch, { ctrlKey: { value: true }, clientX: { value: 10 }, clientY: { value: 10 } });
    h.svg.dispatchEvent(pinch);
    expect(viewBox()?.split(" ").slice(2)).not.toEqual(moved?.split(" ").slice(2)); // a different size: zoomed
  });

  it("the toolbar buttons and keys zoom and fit", () => {
    const fitted = viewBox();
    h.el("#zoom-out").dispatchEvent(new MouseEvent("click"));
    expect(viewBox()).not.toBe(fitted);
    h.el("#fit").dispatchEvent(new MouseEvent("click"));
    expect(viewBox()).toBe(fitted);
    for (const key of ["+", "="]) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key }));
      expect(viewBox()).not.toBe(fitted);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "0" }));
      expect(viewBox()).toBe(fitted);
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "-" }));
    window.dispatchEvent(new Event("resize"));
    expect(viewBox()).toBe(fitted); // a resized panel is fitted again
  });

  it("/ and Cmd/Ctrl+F jump to the search box", () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "/" }));
    expect(document.activeElement).toBe(h.el("#search"));
    (h.el("#search") as HTMLInputElement).blur();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", metaKey: true }));
    expect(document.activeElement).toBe(h.el("#search"));
  });

  it("hovering an arrow shows its own card and lights only its two ends", () => {
    const path = box(h, "Gateway.call_tool->_log_call").querySelector("path");
    if (path === null) throw new Error("no path");
    pointer(path, "pointermove", 50, 50);
    expect(h.el("#card").textContent).toContain("call_tool() → _log_call()");
    const lit = [...h.svg.querySelectorAll(".lit")].map((e) => e.getAttribute("data-id")).sort();
    expect(lit).toEqual(["Gateway.call_tool", "Gateway.call_tool->_log_call", "_log_call"]);
  });

  it("a box's card stays beside the box; an arrow's card follows the pointer; a drag hides it", () => {
    const card = h.el("#card") as HTMLElement;
    const rect = box(h, "_health").querySelector("rect");
    const path = box(h, "Gateway.call_tool->_log_call").querySelector("path");
    if (rect === null || path === null) throw new Error("missing shapes");
    pointer(rect, "pointermove", 20, 20);
    const boxPlace = [card.style.left, card.style.top];
    pointer(rect, "pointermove", 80, 40);
    expect([card.style.left, card.style.top]).toEqual(boxPlace); // anchored to the box, not the pointer
    pointer(path, "pointermove", 300, 200);
    const arrowPlace = card.style.top;
    pointer(path, "pointermove", 300, 260);
    expect(card.style.top).not.toBe(arrowPlace); // an arrow's card moves with the pointer
    pointer(path, "pointerdown", 300, 260);
    pointer(h.svg, "pointermove", 360, 300);
    expect(card.hidden).toBe(true);
    h.svg.dispatchEvent(new PointerEvent("pointerleave")); // ignored while dragging
    h.svg.dispatchEvent(new PointerEvent("pointercancel"));
    expect(h.svg.classList.contains("dragging")).toBe(false);
  });

  it("messages arriving through the page's message event are handled too", async () => {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "cursor", line: 90 } }));
    await Promise.resolve();
    expect(h.svg.querySelector(".current")?.getAttribute("data-id")).toBe("Gateway.call_tool");
  });

  it("only the newest of two quick drawings is shown and reported", async () => {
    h.sent.length = 0;
    const first = h.app.receive({ type: "show", fileName: "first.py", fileMap: GATEWAY, keepView: false });
    const second = h.app.receive({ type: "show", fileName: "second.py", fileMap: GATEWAY, keepView: false });
    await Promise.all([first, second]);
    expect(h.sent.filter((m) => m.type === "rendered")).toHaveLength(1);
    expect(h.el("#title").textContent).toBe("second.py");
  });

  it("reports a drawing that fails, with the error for the log", async () => {
    const broken = { ...GATEWAY, calls: [null] } as unknown as FileMap; // passes the message check, breaks the graph
    h.sent.length = 0;
    await h.app.receive({ type: "show", fileName: "server.py", fileMap: broken, keepView: false });
    expect(h.sent[0]?.type).toBe("failed");
    expect(h.el("#status").textContent).toBe(
      "PyFlow couldn't draw this file. The details are in the PyFlow output panel.",
    );
  });

  it("says so for a file without functions or classes", async () => {
    await h.app.receive({
      type: "show",
      fileName: "empty.py",
      fileMap: { ...GATEWAY, symbols: [], calls: [] },
      keepView: false,
    });
    expect(h.el("#status").textContent).toBe("No functions or classes in this file.");
  });

  it("clicking an imported package opens nothing (it's not in this file)", async () => {
    h = start({ imports: true });
    await showGateway(h);
    clickOn(h, box(h, "import:mcp"));
    expect(reveals(h)).toEqual([]);
  });
});

describe("the panel app before anything is drawn", () => {
  it("refuses to start on a page that's missing an element", () => {
    document.body.innerHTML = '<svg id="map"></svg>';
    const api = { postMessage: () => undefined, getState: () => undefined, setState: () => undefined };
    expect(() => createPanelApp(document, api)).toThrow("the panel's page has no HTMLElement at #title");
  });

  it("searching, hovering, clicking and the imports button do nothing harmful", () => {
    const h = start();
    const search = h.el("#search") as HTMLInputElement;
    search.value = "tool";
    search.dispatchEvent(new Event("input"));
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    pointer(h.svg, "pointermove", 5, 5);
    clickOn(h, h.svg);
    h.el("#imports").dispatchEvent(new MouseEvent("click"));
    expect(h.sent).toEqual([{ type: "ready" }]);
  });
});
