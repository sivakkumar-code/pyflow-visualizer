// The logic behind the flowchart view, as plain functions over the analyzer's flowcharts: which function and which box
// the cursor is in, what lights up on hover, what the hover card says. No DOM, no VS Code. Unit-tested.
import type { FlowEdge, Flowchart, FlowNode, FlowNodeKind } from "../analyzer/protocol";
import type { Card } from "./interaction";

/** The analyzer's arrows have no ids; their position in the flowchart's list is a stable one. */
export function arrowId(position: number): string {
  return `a${String(position)}`;
}

export function arrowAt(chart: Flowchart, id: string): FlowEdge | undefined {
  const match = /^a(\d+)$/.exec(id);
  return match === null ? undefined : chart.edges[Number(match[1])];
}

/** The innermost function whose lines contain `line` (a nested function, not the one around it), or null. */
export function functionAtLine(charts: readonly Flowchart[], line: number | null): string | null {
  if (line === null) return null;
  let best: Flowchart | null = null;
  for (const chart of charts) {
    if (line < chart.line || line > chart.end_line) continue;
    if (best === null || chart.end_line - chart.line < best.end_line - best.line) best = chart;
  }
  return best?.id ?? null;
}

/** The innermost box whose lines contain `line` (e.g. the statement inside an `if`, not the `if`), or null. */
export function flowBoxAtLine(chart: Flowchart, line: number | null): string | null {
  if (line === null) return null;
  let best: FlowNode | null = null;
  for (const node of chart.nodes) {
    if (node.line === null || node.end_line === null) continue;
    if (line < node.line || line > node.end_line) continue;
    if (best === null || node.end_line - node.line < (best.end_line ?? 0) - (best.line ?? 0)) best = node;
  }
  return best?.id ?? null;
}

/** What stays bright when you point at a box (its arrows in and out, and the boxes at their other ends) or at an
 * arrow (the arrow and its two ends). Null for an id that isn't in the flowchart. */
export function flowConnections(chart: Flowchart, id: string): string[] | null {
  const arrow = arrowAt(chart, id);
  if (arrow !== undefined) return [id, arrow.source, arrow.target];
  if (!chart.nodes.some((node) => node.id === id)) return null;
  const lit = new Set([id]);
  chart.edges.forEach((edge, position) => {
    if (edge.source === id || edge.target === id) {
      lit.add(arrowId(position));
      lit.add(edge.source);
      lit.add(edge.target);
    }
  });
  return [...lit];
}

/** Boxes whose code contains `query` (case-insensitive), in flowchart order. An empty query matches nothing. */
export function flowSearch(chart: Flowchart, query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [];
  return chart.nodes.filter((node) => node.label.toLowerCase().includes(needle)).map((node) => node.id);
}

/** The line a click on a box opens: its own line; the start box opens the `def` line. Null: nothing to open. */
export function flowClickLine(chart: Flowchart, id: string): number | null {
  if (id === "start") return chart.line;
  return chart.nodes.find((node) => node.id === id)?.line ?? null;
}

/** The text drawn in a box, one entry per line. A loop gets a ↻ in front, so it reads as a loop at a glance. */
export function flowText(node: FlowNode): string[] {
  const lines = node.label.split("\n");
  if (node.kind === "loop") lines[0] = `↻ ${lines[0] ?? ""}`;
  return lines;
}

const KIND_NAMES: Record<FlowNodeKind, string> = {
  start: "Start",
  end: "End",
  action: "Step",
  decision: "Decision",
  loop: "Loop",
  with: "Context manager (with)",
  try: "try block",
  except: "Exception handler",
  finally: "finally block",
  return: "Return",
  raise: "Raise",
  break: "break: leaves the loop",
  continue: "continue: next round of the loop",
};

function linesText(line: number | null, endLine: number | null): string {
  if (line === null) return "";
  return endLine === null || endLine === line ? `line ${String(line)}` : `lines ${String(line)}–${String(endLine)}`;
}

export function flowBoxCard(chart: Flowchart, node: FlowNode): Card {
  const notes: string[] = [];
  if (node.awaits) notes.push("waits (await) here");
  if (node.unreachable) notes.push("never runs: no path from the start reaches it");
  const opens = flowClickLine(chart, node.id) !== null;
  return {
    title: KIND_NAMES[node.kind],
    subtitle:
      node.kind === "start" || node.kind === "end"
        ? `${chart.id} · ${linesText(chart.line, chart.end_line)}`
        : linesText(node.line, node.end_line),
    code: node.kind === "end" ? null : node.label,
    decorators: [],
    docstring: notes.length === 0 ? null : notes.join("\n"),
    footer: opens ? (node.kind === "start" ? "click to open the def line" : "click to open") : null,
  };
}

/** What an arrow's label means, in words. */
export function arrowMeaning(label: string): string {
  if (label.startsWith("case ")) return "taken when this case matches";
  switch (label) {
    case "":
      return "then";
    case "yes":
      return "taken when the condition is true";
    case "no":
      return "taken when the condition is false";
    case "each":
      return "runs the loop body, once per item";
    case "done":
      return "the loop has finished";
    case "back":
      return "back to the top of the loop";
    case "raises":
      return "the try block raised an exception this handler may catch";
    case "no exception":
      return "the try block finished without an exception";
    case "no case matched":
      return "no case matched";
    default:
      return label;
  }
}

export function flowArrowCard(chart: Flowchart, edge: FlowEdge): Card {
  const short = (id: string): string => {
    const node = chart.nodes.find((n) => n.id === id);
    const text = node === undefined ? id : (node.label.split("\n")[0] ?? "");
    return text.length > 40 ? `${text.slice(0, 39)}…` : text;
  };
  return {
    title: `${short(edge.source)} → ${short(edge.target)}`,
    subtitle: edge.label === "" ? "" : edge.label,
    code: null,
    decorators: [],
    docstring: null,
    footer: arrowMeaning(edge.label),
  };
}

/** The status line for a flowchart, e.g. "Gateway.call_tool · lines 83–109 · 12 steps, 3 decisions". */
export function flowSummary(chart: Flowchart): string {
  const steps = chart.nodes.filter((node) => node.kind !== "start" && node.kind !== "end");
  const decisions = steps.filter((node) => node.kind === "decision").length;
  const loops = steps.filter((node) => node.kind === "loop").length;
  const unreachable = steps.filter((node) => node.unreachable).length;
  const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
  const parts = [count(steps.length, "step", "steps")];
  if (decisions > 0) parts.push(count(decisions, "decision", "decisions"));
  if (loops > 0) parts.push(count(loops, "loop", "loops"));
  if (unreachable > 0) parts.push(`${String(unreachable)} never run`);
  return `${chart.id} · ${linesText(chart.line, chart.end_line)} · ${parts.join(", ")}`;
}
