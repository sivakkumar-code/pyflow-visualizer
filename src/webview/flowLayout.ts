// Where a flowchart's boxes, arrows and arrow labels go: elkjs's layered layout, top to bottom, in code order.
// A flowchart has no boxes inside boxes, so every coordinate elkjs returns is already absolute.
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode, LayoutOptions } from "elkjs/lib/elk-api.js";

import type { Flowchart, FlowNode, FlowNodeKind } from "../analyzer/protocol";
import { arrowId, flowText } from "./flow";
import type { Point } from "./layout";

export interface FlowBox {
  id: string;
  kind: FlowNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string[]; // one entry per drawn line
  line: number | null;
  awaits: boolean;
  unreachable: boolean;
}

export interface FlowArrow {
  id: string;
  source: string;
  target: string;
  label: string;
  points: Point[];
  labelBox: { x: number; y: number; width: number; height: number } | null; // where elkjs put the label
  unreachable: boolean; // leaves a box that never runs, so it's never taken either
}

export interface FlowScene {
  width: number;
  height: number;
  boxes: FlowBox[];
  arrows: FlowArrow[];
}

// Text size estimates: boxes show code in a 12px monospace font, so widths are predictable.
export const FLOW_SIZES = {
  char: 7.3, // px per character, 12px monospace
  lineHeight: 16,
  paddingX: 12,
  paddingY: 10,
  minWidth: 56,
  tip: 14, // how far a decision's or loop's pointed sides stick out
  awaitTag: 44, // room for the small "await" tag
  labelChar: 6.4, // arrow labels, 11px
  labelHeight: 14,
  margin: 24,
} as const;

/** Shapes with pointed sides (hexagons): their text needs room between the points. */
export function isPointed(kind: FlowNodeKind): boolean {
  return kind === "decision" || kind === "loop";
}

/** Pill shapes (start, end, and where a path stops or jumps): their round ends need room too. */
export function isPill(kind: FlowNodeKind): boolean {
  return ["start", "end", "return", "raise", "break", "continue"].includes(kind);
}

export function flowBoxSize(node: FlowNode): { width: number; height: number } {
  const text = flowText(node);
  const height = text.length * FLOW_SIZES.lineHeight + 2 * FLOW_SIZES.paddingY;
  const widest = Math.max(...text.map((line) => line.length)) * FLOW_SIZES.char;
  const ends = isPointed(node.kind) ? 2 * FLOW_SIZES.tip : isPill(node.kind) ? height / 2 : 0;
  const width = widest + 2 * FLOW_SIZES.paddingX + ends + (node.awaits ? FLOW_SIZES.awaitTag : 0);
  return { width: Math.ceil(Math.max(width, FLOW_SIZES.minWidth)), height };
}

const FLOW_OPTIONS: LayoutOptions = {
  "elk.algorithm": "layered",
  "elk.direction": "DOWN",
  "elk.edgeRouting": "ORTHOGONAL",
  // keep the code's order: boxes are listed in source order, so the start is on top, branches appear left to right
  // as written, and a loop's "back" arrow is the one turned around (not some arrow in the middle of the body)
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.edgeLabels.placement": "CENTER",
  "elk.spacing.nodeNode": "28",
  "elk.layered.spacing.nodeNodeBetweenLayers": "34",
  "elk.spacing.edgeNode": "16",
  "elk.spacing.edgeEdge": "12",
  "elk.spacing.edgeLabel": "4",
  "elk.padding": `[top=${String(FLOW_SIZES.margin)},left=${String(FLOW_SIZES.margin)},bottom=${String(FLOW_SIZES.margin)},right=${String(FLOW_SIZES.margin)}]`,
};

export function flowToElk(chart: Flowchart): ElkNode {
  const edges: ElkExtendedEdge[] = chart.edges.map((edge, position) => ({
    id: arrowId(position),
    sources: [edge.source],
    targets: [edge.target],
    labels:
      edge.label === ""
        ? []
        : [
            {
              text: edge.label,
              width: Math.ceil(edge.label.length * FLOW_SIZES.labelChar + 8),
              height: FLOW_SIZES.labelHeight,
            },
          ],
  }));
  return {
    id: "root",
    layoutOptions: FLOW_OPTIONS,
    children: chart.nodes.map((node) => ({ id: node.id, ...flowBoxSize(node) })),
    edges,
  };
}

export async function layoutFlowchart(chart: Flowchart): Promise<FlowScene> {
  const result = await new ELK().layout(flowToElk(chart));
  const placed = new Map((result.children ?? []).map((child) => [child.id, child]));

  const boxes: FlowBox[] = chart.nodes.map((node) => {
    const at = placed.get(node.id);
    return {
      id: node.id,
      kind: node.kind,
      x: at?.x ?? 0,
      y: at?.y ?? 0,
      width: at?.width ?? 0,
      height: at?.height ?? 0,
      text: flowText(node),
      line: node.line,
      awaits: node.awaits,
      unreachable: node.unreachable,
    };
  });

  const routed = new Map((result.edges ?? []).map((edge) => [edge.id, edge]));
  const dead = new Set(chart.nodes.filter((node) => node.unreachable).map((node) => node.id));
  const arrows: FlowArrow[] = [];
  chart.edges.forEach((edge, position) => {
    const id = arrowId(position);
    const section = routed.get(id)?.sections?.[0];
    if (section === undefined) return;
    const label = routed.get(id)?.labels?.[0];
    arrows.push({
      id,
      source: edge.source,
      target: edge.target,
      label: edge.label,
      unreachable: dead.has(edge.source),
      points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint],
      labelBox:
        label === undefined
          ? null
          : { x: label.x ?? 0, y: label.y ?? 0, width: label.width ?? 0, height: label.height ?? 0 },
    });
  });

  return { width: result.width ?? 0, height: result.height ?? 0, boxes, arrows };
}
