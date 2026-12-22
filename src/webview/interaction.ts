// The logic behind the panel's interactions, as plain functions over the graph: no DOM, no VS Code. Unit-tested.
import type { MapEdge, MapGraph, MapNode } from "./graph";

export interface GraphIndex {
  nodes: Map<string, MapNode>;
  parents: Map<string, string>; // child id -> parent id
  edges: Map<string, MapEdge>;
  order: string[]; // every node id, in file order (depth first)
}

export function indexGraph(graph: MapGraph): GraphIndex {
  const nodes = new Map<string, MapNode>();
  const parents = new Map<string, string>();
  const order: string[] = [];
  const walk = (list: MapNode[], parent: string | null): void => {
    for (const node of list) {
      nodes.set(node.id, node);
      order.push(node.id);
      if (parent !== null) parents.set(node.id, parent);
      walk(node.children, node.id);
    }
  };
  walk(graph.nodes, null);
  return { nodes, parents, edges: new Map(graph.edges.map((e) => [e.id, e])), order };
}

/** A box and everything nested inside it. */
export function withDescendants(index: GraphIndex, id: string): Set<string> {
  const result = new Set<string>();
  const add = (nodeId: string): void => {
    result.add(nodeId);
    for (const child of index.nodes.get(nodeId)?.children ?? []) add(child.id);
  };
  add(id);
  return result;
}

/**
 * What lights up when you point at a box: the arrows into and out of it (or anything inside it, for a class), the
 * boxes at their other ends, and the box's own parents (so a highlighted method's class isn't faded out).
 */
export function connections(index: GraphIndex, id: string): { boxes: Set<string>; edges: Set<string> } {
  const own = withDescendants(index, id);
  const boxes = new Set(own);
  const edges = new Set<string>();
  for (const edge of index.edges.values()) {
    if (own.has(edge.source) || own.has(edge.target)) {
      edges.add(edge.id);
      boxes.add(edge.source);
      boxes.add(edge.target);
    }
  }
  for (const boxId of [...boxes]) {
    for (let parent = index.parents.get(boxId); parent !== undefined; parent = index.parents.get(parent)) {
      boxes.add(parent);
    }
  }
  return { boxes, edges };
}

/** The innermost box whose lines contain `line` (the function the cursor is in), or null. */
export function boxAtLine(index: GraphIndex, line: number): string | null {
  let best: string | null = null;
  let bestSpan = Infinity; // the smallest box containing the line is the innermost one
  for (const node of index.nodes.values()) {
    if (node.line === null || node.endLine === null) continue;
    if (line < node.line || line > node.endLine) continue;
    const span = node.endLine - node.line;
    if (span < bestSpan) {
      best = node.id;
      bestSpan = span;
    }
  }
  return best;
}

/** Boxes whose name contains `query` (case-insensitive), in file order. An empty query matches nothing. */
export function searchMatches(index: GraphIndex, query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [];
  return index.order.filter((id) => index.nodes.get(id)?.label.toLowerCase().includes(needle) === true);
}

/** The line to jump to on the `clicks`-th click (0-based) on an arrow: its calls one after another, then round. */
export function callLine(edge: MapEdge, clicks: number): number | null {
  if (edge.lines.length === 0) return null;
  return edge.lines[clicks % edge.lines.length] ?? null;
}

/** What the hover card shows, as plain text lines (the panel sets them as text, never as HTML). */
export interface Card {
  title: string;
  subtitle: string;
  code: string | null; // the signature, shown in a monospace font
  decorators: string[];
  docstring: string | null;
  footer: string | null; // e.g. "3 unresolved calls · click to open"
}

const DOCSTRING_LIMIT = 600;

export function boxCard(node: MapNode): Card {
  const notes: string[] = [];
  if (node.unresolvedCalls > 0) {
    notes.push(node.unresolvedCalls === 1 ? "1 unresolved call" : `${String(node.unresolvedCalls)} unresolved calls`);
  }
  if (node.line !== null) notes.push("click to open");
  const docstring = node.info?.docstring ?? null;
  return {
    title: node.label,
    subtitle: node.detail,
    code: node.info?.signature ?? null,
    decorators: node.info?.decorators.map((d) => `@${d}`) ?? [],
    docstring:
      docstring !== null && docstring.length > DOCSTRING_LIMIT ? `${docstring.slice(0, DOCSTRING_LIMIT)}…` : docstring,
    footer: notes.length === 0 ? null : notes.join(" · "),
  };
}

export function edgeCard(edge: MapEdge, index: GraphIndex): Card {
  const name = (id: string): string => index.nodes.get(id)?.label ?? id;
  const calls = edge.count === 1 ? "1 call" : `${String(edge.count)} calls`;
  const lines = edge.lines.length === 1 ? "line" : "lines";
  const clickHint = edge.lines.length > 1 ? "click to open the next call" : "click to open the call";
  return {
    title: `${name(edge.source)} → ${name(edge.target)}`,
    subtitle: `${calls}${edge.awaited ? ", awaited" : ""}`,
    code: null,
    decorators: [],
    docstring: null,
    footer: `${lines} ${edge.lines.join(", ")} · ${clickHint}`,
  };
}

/** A press that moved less than this many pixels is a click, not a drag. */
export const CLICK_TOLERANCE_PX = 4;

export function isClick(down: { x: number; y: number }, up: { x: number; y: number }): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) < CLICK_TOLERANCE_PX;
}

/** Two clicks on the same thing within this many milliseconds are a double-click. */
export const DOUBLE_CLICK_MS = 450;

/** Is this click (on `id`, at `time` ms) the second half of a double-click? */
export function isDoubleClick(previous: { id: string; time: number } | null, id: string, time: number): boolean {
  return previous?.id === id && time - previous.time <= DOUBLE_CLICK_MS;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Space between the card and what it describes, and between the card and the panel's edges. */
export const CARD_GAP = 10;

/**
 * Where to put the hover card for a box, in screen coordinates: to the right of the box, or to its left when there
 * isn't room on the right, so the card never covers the box or the arrows leaving it; top-aligned with the box, but
 * moved up if it would run off the bottom of the panel. If it fits on neither side, it goes where there's more room.
 */
export function placeCard(
  anchor: Rect,
  card: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const roomRight = viewport.width - anchor.right - CARD_GAP;
  const roomLeft = anchor.left - CARD_GAP;
  let left: number;
  if (card.width + CARD_GAP <= roomRight) left = anchor.right + CARD_GAP;
  else if (card.width + CARD_GAP <= roomLeft) left = anchor.left - CARD_GAP - card.width;
  else left = roomRight >= roomLeft ? viewport.width - card.width - CARD_GAP : CARD_GAP;
  const top = Math.min(anchor.top, viewport.height - card.height - CARD_GAP);
  return { left: Math.max(CARD_GAP, left), top: Math.max(CARD_GAP, top) };
}
