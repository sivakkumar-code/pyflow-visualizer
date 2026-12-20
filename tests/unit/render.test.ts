// @vitest-environment happy-dom
// Drawing, in a simulated browser page (happy-dom).
import { describe, expect, it } from "vitest";

import type { Scene } from "../../src/webview/layout";
import { renderScene } from "../../src/webview/render";

const scene: Scene = {
  width: 400,
  height: 200,
  boxes: [
    {
      id: "Shape",
      kind: "class",
      x: 10,
      y: 10,
      width: 200,
      height: 150,
      label: "Shape",
      detail: "class · lines 1–9",
      badge: null,
      line: 1,
      isContainer: true,
    },
    {
      id: "Shape.area",
      kind: "method",
      x: 22,
      y: 70,
      width: 120,
      height: 52,
      label: "area()",
      detail: "method · lines 2–3",
      badge: "2 unresolved calls",
      line: 2,
      isContainer: false,
    },
    {
      id: "import:math",
      kind: "external",
      x: 300,
      y: 70,
      width: 80,
      height: 52,
      label: "math",
      detail: "imported",
      badge: null,
      line: null,
      isContainer: false,
    },
  ],
  edges: [
    {
      id: "Shape.area->import:math",
      kind: "import",
      points: [
        { x: 142, y: 96 },
        { x: 300, y: 96 },
      ],
      count: 3,
      awaited: true,
      lines: [2, 3, 3],
    },
  ],
};

function svgElement(): SVGSVGElement {
  document.body.innerHTML = '<svg id="map"></svg>';
  const svg = document.querySelector("#map");
  if (!(svg instanceof SVGSVGElement)) throw new Error("no svg");
  return svg;
}

describe("renderScene", () => {
  it("draws every box and arrow, and returns the scene's size", () => {
    const svg = svgElement();
    expect(renderScene(svg, scene)).toEqual({ width: 400, height: 200 });
    expect(svg.querySelectorAll("g.box")).toHaveLength(3);
    expect(svg.querySelectorAll("g.edge")).toHaveLength(1);
  });

  it("draws containers first, then arrows, then leaf boxes (so nothing hides a name)", () => {
    const svg = svgElement();
    renderScene(svg, scene);
    const order = [...svg.querySelectorAll(".world > g")].map((g) => g.getAttribute("data-id"));
    expect(order).toEqual(["Shape", "Shape.area->import:math", "Shape.area", "import:math"]);
  });

  it("marks boxes with their kind and the line to jump to", () => {
    const svg = svgElement();
    renderScene(svg, scene);
    const area = svg.querySelector('[data-id="Shape.area"]');
    expect(area?.getAttribute("class")).toBe("box kind-method");
    expect(area?.getAttribute("data-line")).toBe("2");
    expect(area?.getAttribute("transform")).toBe("translate(22 70)");
    expect(svg.querySelector('[data-id="Shape"]')?.getAttribute("class")).toBe("box kind-class container");
    expect(svg.querySelector('[data-id="import:math"]')?.hasAttribute("data-line")).toBe(false);
  });

  it("writes the label, detail and badge as text", () => {
    const svg = svgElement();
    renderScene(svg, scene);
    const texts = [...svg.querySelectorAll('[data-id="Shape.area"] text')].map((t) => t.textContent);
    expect(texts).toEqual(["area()", "method · lines 2–3", "2 unresolved calls"]);
    expect(svg.querySelector('[data-id="Shape.area"]')?.getAttribute("aria-label")).toBe(
      "area(), method · lines 2–3, 2 unresolved calls",
    );
  });

  it("draws the arrow through its points, with its count and 'await'", () => {
    const svg = svgElement();
    renderScene(svg, scene);
    const edge = svg.querySelector("g.edge");
    expect(edge?.getAttribute("class")).toBe("edge edge-import");
    expect(edge?.querySelector("path")?.getAttribute("d")).toBe("M142 96 L300 96");
    expect(edge?.querySelector("path")?.getAttribute("marker-end")).toBe("url(#arrow-import)");
    const tag = edge?.querySelector(".edge-tag");
    expect(tag?.textContent).toBe("×3 await");
    // above the last stretch, ending just before the arrowhead (the arrow ends at 300, 96)
    expect([tag?.getAttribute("x"), tag?.getAttribute("y"), tag?.getAttribute("text-anchor")]).toEqual([
      "288",
      "91",
      "end",
    ]);
    expect(edge?.getAttribute("aria-label")).toBe("3 calls (awaited), lines 2, 3, 3");
    expect(svg.querySelector("title")).toBeNull(); // no native tooltip competing with the hover card
  });

  it("shows text from the code as text, never as markup", () => {
    const svg = svgElement();
    const hostile = "<script>alert(1)</script>";
    const first = scene.boxes[1];
    if (first === undefined) throw new Error("test scene changed");
    renderScene(svg, { ...scene, boxes: [{ ...first, label: hostile }] });
    expect(svg.querySelector("script")).toBeNull();
    expect(svg.querySelector('[data-id="Shape.area"] .label')?.textContent).toBe(hostile);
  });

  it("replaces the previous drawing", () => {
    const svg = svgElement();
    renderScene(svg, scene);
    renderScene(svg, { ...scene, boxes: [], edges: [] });
    expect(svg.querySelectorAll("g.box")).toHaveLength(0);
    expect(svg.querySelectorAll("marker")).toHaveLength(2); // the arrowheads are always defined
  });
});
