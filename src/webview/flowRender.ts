// Draws a FlowScene as SVG, with the same rules as render.ts: DOM calls only, so code from the analyzed file is
// always shown as text, never parsed as markup.
//
// Shapes: start/end and the boxes where a path stops or jumps (return, raise, break, continue) are pills;
// decisions and loops are hexagons (a diamond big enough for a line of code would be huge); everything else is a
// rectangle. Colour says the rest (see media/webview.css).
import { FLOW_SIZES, type FlowArrow, type FlowBox, type FlowScene, isPill, isPointed } from "./flowLayout";
import { element, fmt, text } from "./render";

const KIND_WORDS: Record<FlowBox["kind"], string> = {
  start: "start",
  end: "end",
  action: "step",
  decision: "decision",
  loop: "loop",
  with: "with",
  try: "try",
  except: "except",
  finally: "finally",
  return: "return",
  raise: "raise",
  break: "break",
  continue: "continue",
};

const ARROW_TONES: Partial<Record<string, string>> = { yes: "arrow-yes", no: "arrow-no", raises: "arrow-raises" };

/** Replace the contents of `svg` with the flowchart. Returns its size, for the view (zoom/fit). */
export function renderFlow(svg: SVGSVGElement, scene: FlowScene): { width: number; height: number } {
  const doc = svg.ownerDocument;
  svg.replaceChildren();
  svg.append(arrowMarker(doc));
  const world = element(doc, "g", { class: "world flowchart" });
  // arrows first: where one passes behind a box, the box (and its code) stays readable
  for (const arrow of scene.arrows) world.append(drawArrow(doc, arrow));
  for (const box of scene.boxes) world.append(drawBox(doc, box));
  svg.append(world);
  return { width: scene.width, height: scene.height };
}

function drawBox(doc: Document, box: FlowBox): SVGGElement {
  const classes = ["step", `step-${box.kind}`];
  if (box.unreachable) classes.push("unreachable");
  if (box.awaits) classes.push("awaits");
  const group = element(doc, "g", {
    class: classes.join(" "),
    "data-id": box.id,
    transform: `translate(${fmt(box.x)} ${fmt(box.y)})`,
  });
  if (box.line !== null) group.setAttribute("data-line", String(box.line));
  const where = box.line === null ? "" : `, line ${String(box.line)}`;
  const notes = `${box.awaits ? ", awaits" : ""}${box.unreachable ? ", never runs" : ""}`;
  group.setAttribute("aria-label", `${KIND_WORDS[box.kind]}: ${box.text.join(" ")}${where}${notes}`);

  group.append(shape(doc, box));

  // one line of text is centred; several lines (an action box with a few statements) line up on the left, like code
  const pointed = isPointed(box.kind) ? FLOW_SIZES.tip : 0;
  const pill = isPill(box.kind) ? box.height / 4 : 0;
  const tag = box.awaits ? FLOW_SIZES.awaitTag : 0;
  const single = box.text.length === 1;
  const left = FLOW_SIZES.paddingX + pointed + pill;
  box.text.forEach((line, row) => {
    group.append(
      text(doc, line, {
        class: "code",
        x: fmt(single ? (box.width - tag) / 2 : left),
        y: fmt(FLOW_SIZES.paddingY + FLOW_SIZES.lineHeight * row + 12),
        "text-anchor": single ? "middle" : "start",
      }),
    );
  });
  if (box.awaits) {
    group.append(
      text(doc, "await", {
        class: "await-tag",
        x: fmt(box.width - FLOW_SIZES.paddingX - pointed - pill),
        y: fmt(box.height / 2 + 4),
        "text-anchor": "end",
      }),
    );
  }
  return group;
}

function shape(doc: Document, box: FlowBox): SVGElement {
  const { width: w, height: h } = box;
  if (isPointed(box.kind)) {
    const t = FLOW_SIZES.tip;
    const points = [
      [t, 0],
      [w - t, 0],
      [w, h / 2],
      [w - t, h],
      [t, h],
      [0, h / 2],
    ];
    return element(doc, "polygon", {
      class: "shape",
      points: points.map(([x, y]) => `${fmt(x ?? 0)},${fmt(y ?? 0)}`).join(" "),
    });
  }
  const rx = isPill(box.kind) ? h / 2 : 4;
  return element(doc, "rect", { class: "shape", width: fmt(w), height: fmt(h), rx: fmt(rx) });
}

function drawArrow(doc: Document, arrow: FlowArrow): SVGGElement {
  const group = element(doc, "g", { class: "flow-arrow", "data-id": arrow.id });
  // colour only the labels with a clear yes/no sense; by the exact label: "no exception" is not "no"
  const tone = ARROW_TONES[arrow.label];
  if (tone !== undefined) group.classList.add(tone);
  if (arrow.unreachable) group.classList.add("unreachable");
  group.setAttribute("aria-label", arrow.label === "" ? "then" : arrow.label);
  const d = arrow.points.map((p, i) => `${i === 0 ? "M" : "L"}${fmt(p.x)} ${fmt(p.y)}`).join(" ");
  // a wide invisible copy of the line underneath: a 1.4px line is hard to point at
  group.append(element(doc, "path", { class: "hit", d }));
  group.append(element(doc, "path", { class: "line", d, "marker-end": "url(#arrow-flow)" }));
  if (arrow.labelBox !== null) {
    const { x, y, width, height } = arrow.labelBox;
    // a background behind the label, so a line passing under it doesn't cross the word
    group.append(
      element(doc, "rect", {
        class: "label-bg",
        x: fmt(x),
        y: fmt(y),
        width: fmt(width),
        height: fmt(height),
        rx: "3",
      }),
    );
    group.append(
      text(doc, arrow.label, {
        class: "arrow-label",
        x: fmt(x + width / 2),
        y: fmt(y + height - 3),
        "text-anchor": "middle",
      }),
    );
  }
  return group;
}

function arrowMarker(doc: Document): SVGDefsElement {
  const defs = element(doc, "defs", {});
  const marker = element(doc, "marker", {
    id: "arrow-flow",
    viewBox: "0 0 10 10",
    refX: "9",
    refY: "5",
    markerWidth: "7",
    markerHeight: "7",
    orient: "auto-start-reverse",
    class: "arrowhead arrowhead-flow",
  });
  marker.append(element(doc, "path", { d: "M0,0 L10,5 L0,10 z" }));
  defs.append(marker);
  return defs;
}
