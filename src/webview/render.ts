// Draws a Scene as SVG. DOM calls only (createElementNS, textContent, setAttribute): text from the analyzed code is
// never parsed as markup, so a name or decorator like "<script>" is shown, not run.
import type { Scene, SceneBox, SceneEdge } from "./layout";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Replace the contents of `svg` with the scene. Returns the scene's size, for the view (zoom/fit). */
export function renderScene(svg: SVGSVGElement, scene: Scene): { width: number; height: number } {
  const doc = svg.ownerDocument;
  svg.replaceChildren();
  svg.append(arrowMarkers(doc));

  const world = element(doc, "g", { class: "world" });
  const containers = scene.boxes.filter((b) => b.isContainer);
  const leaves = scene.boxes.filter((b) => !b.isContainer);
  // containers first, then arrows, then leaf boxes: arrows inside a class stay visible, and never cover a name
  for (const box of containers) world.append(drawBox(doc, box));
  for (const edge of scene.edges) world.append(drawEdge(doc, edge));
  for (const box of leaves) world.append(drawBox(doc, box));
  svg.append(world);
  return { width: scene.width, height: scene.height };
}

function drawBox(doc: Document, box: SceneBox): SVGGElement {
  const group = element(doc, "g", {
    class: `box kind-${box.kind}${box.isContainer ? " container" : ""}`,
    "data-id": box.id,
    transform: `translate(${fmt(box.x)} ${fmt(box.y)})`,
  });
  if (box.line !== null) group.setAttribute("data-line", String(box.line));

  // A description for screen readers. (Not an SVG <title>: that tooltip would pop up over the panel's hover card.)
  group.setAttribute("aria-label", [box.label, box.detail, box.badge].filter((part) => part !== null).join(", "));

  group.append(element(doc, "rect", { class: "shape", width: fmt(box.width), height: fmt(box.height), rx: "6" }));
  group.append(text(doc, box.label, { class: "label", x: "14", y: "22" }));
  group.append(text(doc, box.detail, { class: "detail", x: "14", y: "40" }));
  if (box.badge !== null) group.append(text(doc, box.badge, { class: "badge", x: "14", y: "56" }));
  return group;
}

function drawEdge(doc: Document, edge: SceneEdge): SVGGElement {
  const group = element(doc, "g", { class: `edge edge-${edge.kind}`, "data-id": edge.id });
  const calls = edge.count === 1 ? "1 call" : `${String(edge.count)} calls`;
  group.setAttribute(
    "aria-label",
    `${calls}${edge.awaited ? " (awaited)" : ""}, line${edge.lines.length === 1 ? "" : "s"} ${edge.lines.join(", ")}`,
  );

  const d = edge.points.map((p, i) => `${i === 0 ? "M" : "L"}${fmt(p.x)} ${fmt(p.y)}`).join(" ");
  group.append(element(doc, "path", { d, "marker-end": `url(#arrow-${edge.kind})` }));

  const tags = [edge.count > 1 ? `×${String(edge.count)}` : "", edge.awaited ? "await" : ""].filter(Boolean).join(" ");
  // Above the arrow's last stretch, just before the arrowhead: arrows bend near their start, and a tag there gets
  // crossed by the line; the last stretch is the straight run into the target box.
  const end = edge.points.at(-1);
  if (tags !== "" && end !== undefined) {
    group.append(text(doc, tags, { class: "edge-tag", x: fmt(end.x - 12), y: fmt(end.y - 5), "text-anchor": "end" }));
  }
  return group;
}

function arrowMarkers(doc: Document): SVGDefsElement {
  const defs = element(doc, "defs", {});
  for (const kind of ["local", "import"] as const) {
    const marker = element(doc, "marker", {
      id: `arrow-${kind}`,
      viewBox: "0 0 10 10",
      refX: "9",
      refY: "5",
      markerWidth: "7",
      markerHeight: "7",
      orient: "auto-start-reverse",
      class: `arrowhead arrowhead-${kind}`,
    });
    marker.append(element(doc, "path", { d: "M0,0 L10,5 L0,10 z" }));
    defs.append(marker);
  }
  return defs;
}

export function text(doc: Document, content: string, attributes: Record<string, string>): SVGTextElement {
  const node = element(doc, "text", attributes);
  node.textContent = content;
  return node;
}

export function element<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attributes: Record<string, string>,
): SVGElementTagNameMap[K] {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

export function fmt(n: number): string {
  return String(Math.round(n * 10) / 10);
}
