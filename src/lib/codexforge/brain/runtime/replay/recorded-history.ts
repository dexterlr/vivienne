import type { CodexForgeBrainGraph, CodexForgeBrainNode } from "../../graph/types";

export type BrainHistorySource = "project-memory" | "reviewed-graph";

const memoryKinds: Readonly<Record<string, string>> = {
  decision: "Decision",
  worked: "Worked",
  "did-not-work": "Didn’t work",
};

const sourceNames: Readonly<Record<string, string>> = {
  "codex-chat": "Codex chat",
  jarvis: "Vivienne",
  creator: "Website Creator",
  "project-note": "Project notes",
  "brain-review": "Brain review",
};

export function recordedNodeKind(node: CodexForgeBrainNode, source: BrainHistorySource) {
  if (source === "project-memory") {
    if (node.kind === "decision" && node.data.tags?.includes("superseded")) return "Superseded decision";
    if (node.kind === "decision" && node.data.tags?.includes("unresolved")) return "Earlier decision unclear";
    for (const tag of node.data.tags ?? []) {
      if (Object.hasOwn(memoryKinds, tag)) return memoryKinds[tag];
    }
  }
  return node.kind;
}

export function recordedNodeSource(node: CodexForgeBrainNode, source: BrainHistorySource) {
  const { source: type, sourceLabel, sourceId } = node.data;
  const origin = type && Object.hasOwn(sourceNames, type) ? sourceNames[type] : type;
  return [origin, sourceLabel || sourceId].filter(Boolean).join(" · ")
    || (source === "project-memory" ? "Project memory" : "Reviewed graph");
}

export function recordedNodeLabel(node: CodexForgeBrainNode) {
  return node.data.label || node.data.summary || node.id;
}

export function buildRecordedBrainHistory(graph: CodexForgeBrainGraph) {
  return graph.nodes.filter(node => node.meta.createdAt > 0 && Number.isFinite(new Date(node.meta.createdAt).getTime()))
    .sort((a, b) => a.meta.createdAt - b.meta.createdAt || a.id.localeCompare(b.id));
}

export function buildRecordedBrainLineage(graph: CodexForgeBrainGraph) {
  const nodesById = new Map(graph.nodes.map(node => [node.id, node]));
  const edges = graph.edges.filter(edge => nodesById.has(edge.from) && nodesById.has(edge.to));
  return { nodesById, edges };
}
