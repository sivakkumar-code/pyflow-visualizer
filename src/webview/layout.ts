// Where everything goes: elkjs lays out the graph, and the result becomes a Scene with ABSOLUTE coordinates.
//
// elkjs reports a child box's position relative to its parent box, and an edge's points relative to the box named
// in its `container` field (checked with a probe, 2026-12-20), so both are converted to absolute coordinates here.
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode, LayoutOptions } from "elkjs/lib/elk-api.js";

import type { MapEdge, MapGraph, MapNode, NodeKind } from "./graph";

export interface Point {
  x: number;
  y: number;
}

export interface SceneBox {
  id: string;
  kind: NodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  detail: string;
  badge: string | null; // e.g. "3 unresolved calls"
  line: number | null;
  isContainer: boolean;
}

export interface SceneEdge {
  id: string;
  kind: MapEdge["kind"];
  points: Point[];
  count: number;
  awaited: boolean;
  lines: number[];
}

export interface Scene {
  width: number;
  height: number;
  boxes: SceneBox[]; // parents before children, so children are drawn on top
  edges: SceneEdge[];
}

// Text size estimates (the webview uses a monospace font for names, so widths are predictable).
export const SIZES = {
  labelChar: 7.8, // px per character, 13px monospace
  detailChar: 6.6, // px per character, 11px
  paddingX: 14,
  leafHeight: 52, // label + detail (+ badge) lines
  headerHeight: 52, // a container's own label + detail, above its children
  margin: 24,
} as const;

const ROOT_OPTIONS: LayoutOptions = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.hierarchyHandling": "INCLUDE_CHILDREN", // lay out the inside and outside of classes together
  "elk.edgeRouting": "ORTHOGONAL",
  "elk.spacing.nodeNode": "24",
  "elk.layered.spacing.nodeNodeBetweenLayers": "56",
  "elk.spacing.edgeNode": "14",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.padding": `[top=${String(SIZES.margin)},left=${String(SIZES.margin)},bottom=${String(SIZES.margin)},right=${String(SIZES.margin)}]`,
};

export function badgeText(node: MapNode): string | null {
  if (node.unresolvedCalls === 0) return null;
  return node.unresolvedCalls === 1 ? "1 unresolved call" : `${String(node.unresolvedCalls)} unresolved calls`;
}

export function boxWidth(node: MapNode): number {
  const badge = badgeText(node);
  const widest = Math.max(
    node.label.length * SIZES.labelChar,
    node.detail.length * SIZES.detailChar,
    badge === null ? 0 : badge.length * SIZES.detailChar,
  );
  return Math.ceil(widest + 2 * SIZES.paddingX);
}

function boxHeight(node: MapNode): number {
  return badgeText(node) === null ? SIZES.leafHeight : SIZES.leafHeight + 14;
}

export function toElk(graph: MapGraph): ElkNode {
  const toChild = (node: MapNode): ElkNode =>
    node.children.length === 0
      ? { id: node.id, width: boxWidth(node), height: boxHeight(node) }
      : {
          id: node.id,
          children: node.children.map(toChild),
          layoutOptions: {
            "elk.padding": `[top=${String(boxHeight(node) + 6)},left=12,bottom=12,right=12]`,
            "elk.nodeSize.constraints": "MINIMUM_SIZE",
            "elk.nodeSize.minimum": `(${String(boxWidth(node))}, ${String(boxHeight(node))})`,
          },
        };
  const edges: ElkExtendedEdge[] = graph.edges.map((edge) => ({
    id: edge.id,
    sources: [edge.source],
    targets: [edge.target],
  }));
  return { id: "root", layoutOptions: ROOT_OPTIONS, children: graph.nodes.map(toChild), edges };
}

export async function layoutGraph(graph: MapGraph): Promise<Scene> {
  const result = await new ELK().layout(toElk(graph));

  const nodesById = new Map<string, MapNode>();
  const index = (nodes: MapNode[]): void => {
    for (const node of nodes) {
      nodesById.set(node.id, node);
      index(node.children);
    }
  };
  index(graph.nodes);

  const offsets = new Map<string, Point>([["root", { x: 0, y: 0 }]]); // absolute top-left of each box
  const boxes: SceneBox[] = [];
  const place = (elkNode: ElkNode, parent: Point): void => {
    const x = parent.x + (elkNode.x ?? 0);
    const y = parent.y + (elkNode.y ?? 0);
    offsets.set(elkNode.id, { x, y });
    const node = nodesById.get(elkNode.id);
    if (node !== undefined) {
      boxes.push({
        id: node.id,
        kind: node.kind,
        x,
        y,
        width: elkNode.width ?? 0,
        height: elkNode.height ?? 0,
        label: node.label,
        detail: node.detail,
        badge: badgeText(node),
        line: node.line,
        isContainer: node.children.length > 0,
      });
    }
    for (const child of elkNode.children ?? []) place(child, { x, y });
  };
  for (const child of result.children ?? []) place(child, { x: 0, y: 0 });

  const edgesById = new Map(graph.edges.map((e) => [e.id, e]));
  const edges: SceneEdge[] = [];
  for (const elkEdge of collectEdges(result)) {
    const edge = edgesById.get(elkEdge.id);
    const section = elkEdge.sections?.[0];
    if (edge === undefined || section === undefined) continue;
    const container = (elkEdge as ElkExtendedEdge & { container?: string }).container ?? "root";
    const origin = offsets.get(container) ?? { x: 0, y: 0 };
    const shift = (p: Point): Point => ({ x: origin.x + p.x, y: origin.y + p.y });
    edges.push({
      id: edge.id,
      kind: edge.kind,
      points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map(shift),
      count: edge.count,
      awaited: edge.awaited,
      lines: edge.lines,
    });
  }

  return { width: result.width ?? 0, height: result.height ?? 0, boxes, edges };
}

/** elkjs may move an edge into the box that contains both its ends; collect them from every level. */
function collectEdges(node: ElkNode): ElkExtendedEdge[] {
  return [...(node.edges ?? []), ...(node.children ?? []).flatMap(collectEdges)];
}
