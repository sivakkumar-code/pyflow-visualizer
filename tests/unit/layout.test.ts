// The layout, checked geometrically on real files: boxes inside their parents, no overlaps, and every arrow starting
// on its source box and ending on its target box. That last check is what catches a wrong coordinate conversion
// (elkjs gives nested boxes and arrows relative coordinates).
import { describe, expect, it } from "vitest";

import { fileMapToGraph } from "../../src/webview/graph";
import { boxWidth, layoutGraph, type Point, type Scene, type SceneBox } from "../../src/webview/layout";
import { golden } from "./graph.test";

const TOLERANCE = 1.5; // px: elkjs puts an arrow's end exactly on the border

function within(point: Point, box: SceneBox): boolean {
  return (
    point.x >= box.x - TOLERANCE &&
    point.x <= box.x + box.width + TOLERANCE &&
    point.y >= box.y - TOLERANCE &&
    point.y <= box.y + box.height + TOLERANCE
  );
}

function inside(child: SceneBox, parent: SceneBox): boolean {
  return (
    child.x >= parent.x &&
    child.y >= parent.y &&
    child.x + child.width <= parent.x + parent.width &&
    child.y + child.height <= parent.y + parent.height
  );
}

function overlap(a: SceneBox, b: SceneBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe.each([
  ["agentshield_gateway_server", true],
  ["agentshield_gateway_server", false],
  ["agentshield_customers", true],
  ["edge_cases", true],
  ["edge_cases", false],
] as const)("layout of %s (imports: %s)", (name, imports) => {
  let scene: Scene;
  const graph = fileMapToGraph(golden(name), { imports });
  const boxById = (): Map<string, SceneBox> => new Map(scene.boxes.map((b) => [b.id, b]));

  it("places every box and arrow", async () => {
    scene = await layoutGraph(graph);
    const count = (nodes: typeof graph.nodes): number => nodes.reduce((n, node) => n + 1 + count(node.children), 0);
    expect(scene.boxes).toHaveLength(count(graph.nodes));
    expect(scene.edges).toHaveLength(graph.edges.length);
    expect(scene.width).toBeGreaterThan(0);
  });

  it("keeps children inside their parent box, below its header", () => {
    const boxes = boxById();
    const parents = (nodes: typeof graph.nodes): [string, string][] =>
      nodes.flatMap((n) => [...n.children.map((c): [string, string] => [c.id, n.id]), ...parents(n.children)]);
    for (const [childId, parentId] of parents(graph.nodes)) {
      const child = boxes.get(childId);
      const parent = boxes.get(parentId);
      expect(child && parent && inside(child, parent), `${childId} inside ${parentId}`).toBe(true);
      expect(child && parent && child.y >= parent.y + 52, `${childId} below ${parentId}'s header`).toBe(true);
    }
  });

  it("never overlaps two boxes at the same level", () => {
    const siblings = (nodes: typeof graph.nodes): string[][] => [
      nodes.map((n) => n.id),
      ...nodes.flatMap((n) => siblings(n.children)),
    ];
    const boxes = boxById();
    for (const group of siblings(graph.nodes)) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = boxes.get(group[i] ?? "");
          const b = boxes.get(group[j] ?? "");
          expect(a && b && overlap(a, b), `${String(group[i])} / ${String(group[j])}`).toBe(false);
        }
      }
    }
  });

  it("starts every arrow on its source box and ends it on its target box", () => {
    const boxes = boxById();
    for (const edge of scene.edges) {
      const source = graph.edges.find((e) => e.id === edge.id);
      const from = boxes.get(source?.source ?? "");
      const to = boxes.get(source?.target ?? "");
      const first = edge.points[0];
      const last = edge.points.at(-1);
      expect(from && first && within(first, from), `${edge.id} starts on its source`).toBe(true);
      expect(to && last && within(last, to), `${edge.id} ends on its target`).toBe(true);
    }
  });

  it("makes every box wide enough for its text", () => {
    const boxes = boxById();
    const all = (nodes: typeof graph.nodes): typeof graph.nodes => nodes.flatMap((n) => [n, ...all(n.children)]);
    for (const node of all(graph.nodes)) {
      expect(boxes.get(node.id)?.width ?? 0, node.id).toBeGreaterThanOrEqual(boxWidth(node));
    }
  });
});

it("lays out an empty file as an empty scene", async () => {
  const scene = await layoutGraph({ nodes: [], edges: [] });
  expect(scene.boxes).toEqual([]);
  expect(scene.edges).toEqual([]);
});
