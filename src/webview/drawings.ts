// The panel shows one of two pictures: the file map or one function's flowchart. Each is wrapped as a Drawing: the
// questions the panel asks about whatever it's showing (what lights up on hover, what the card says, which line a
// click opens, which box the cursor is in, what matches a search), answered for that picture. app.ts only talks to
// this interface, so zoom, pan, hover, click, search and the cursor work the same way in both views.
import type { Flowchart } from "../analyzer/protocol";
import { arrowAt, flowArrowCard, flowBoxAtLine, flowBoxCard, flowClickLine, flowConnections, flowSearch } from "./flow";
import type { FlowScene } from "./flowLayout";
import type { MapGraph } from "./graph";
import {
  boxAtLine,
  boxCard,
  callLine,
  type Card,
  connections,
  edgeCard,
  indexGraph,
  searchMatches,
} from "./interaction";
import type { Point, Scene } from "./layout";

export interface Drawing {
  boxes: number;
  arrows: number;
  size: { width: number; height: number };
  /** The centre of a box, to bring it into view (search). */
  center(id: string): Point | null;
  /** What stays bright while pointing at `id`; null if `id` isn't part of this picture. */
  lit(id: string): string[] | null;
  card(id: string): Card | null;
  /** Arrows are thin: their card follows the pointer instead of sitting beside a box. */
  isArrow(id: string): boolean;
  /** The line a click opens in the editor, or null. Called once per click (an arrow may cycle through its calls). */
  clickLine(id: string): number | null;
  /** The flowchart a double-click opens (a function's box in the file map), or null. */
  flowchartFor(id: string): string | null;
  /** The innermost box containing `line`. */
  boxAtLine(line: number): string | null;
  search(query: string): string[];
}

function centerOf(boxes: readonly { id: string; x: number; y: number; width: number; height: number }[]) {
  return (id: string): Point | null => {
    const box = boxes.find((b) => b.id === id);
    return box === undefined ? null : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
}

/** The file map. `flowchartIds`: the functions that have a flowchart (every function and method). */
export function mapDrawing(graph: MapGraph, scene: Scene, flowchartIds: ReadonlySet<string>): Drawing {
  const index = indexGraph(graph);
  const clicks = new Map<string, number>(); // clicks on each arrow so far: each click opens its next call
  return {
    boxes: scene.boxes.length,
    arrows: scene.edges.length,
    size: { width: scene.width, height: scene.height },
    center: centerOf(scene.boxes),
    lit(id) {
      const edge = index.edges.get(id);
      if (edge) return [id, edge.source, edge.target];
      if (!index.nodes.has(id)) return null;
      const lit = connections(index, id);
      return [...lit.boxes, ...lit.edges];
    },
    card(id) {
      const node = index.nodes.get(id);
      if (node) {
        const card = boxCard(node);
        if (!flowchartIds.has(id)) return card;
        const hint = "double-click for its flowchart";
        return { ...card, footer: card.footer === null ? hint : `${card.footer} · ${hint}` };
      }
      const edge = index.edges.get(id);
      return edge ? edgeCard(edge, index) : null;
    },
    isArrow: (id) => index.edges.has(id),
    clickLine(id) {
      const node = index.nodes.get(id);
      if (node) return node.line;
      const edge = index.edges.get(id);
      if (edge === undefined) return null;
      const count = clicks.get(id) ?? 0;
      clicks.set(id, count + 1);
      return callLine(edge, count);
    },
    flowchartFor: (id) => (flowchartIds.has(id) ? id : null),
    boxAtLine: (line) => boxAtLine(index, line),
    search: (query) => searchMatches(index, query),
  };
}

/** One function's flowchart. */
export function flowDrawing(chart: Flowchart, scene: FlowScene): Drawing {
  return {
    boxes: scene.boxes.length,
    arrows: scene.arrows.length,
    size: { width: scene.width, height: scene.height },
    center: centerOf(scene.boxes),
    lit: (id) => flowConnections(chart, id),
    card(id) {
      const node = chart.nodes.find((n) => n.id === id);
      if (node) return flowBoxCard(chart, node);
      const arrow = arrowAt(chart, id);
      return arrow ? flowArrowCard(chart, arrow) : null;
    },
    isArrow: (id) => arrowAt(chart, id) !== undefined,
    clickLine: (id) => flowClickLine(chart, id),
    flowchartFor: () => null,
    boxAtLine: (line) => flowBoxAtLine(chart, line),
    search: (query) => flowSearch(chart, query),
  };
}
