import type { CSSProperties } from "react";
import {
  buildPredictiveContext,
} from "@/lib/codexforge/brain/runtime";
import type {
  CodexForgeBrainGraph,
  CodexForgeBrainNode,
} from "@/lib/codexforge/brain/graph";
import { buildStableReactKey } from "./brain-react-key";

type BrainPredictionPanelProps = {
  graph: CodexForgeBrainGraph;
  selectedNode?: CodexForgeBrainNode | null;
};

export function BrainPredictionPanel({ graph, selectedNode }: BrainPredictionPanelProps) {
  const result = buildPredictiveContext({
    graph,
    activeFocus: selectedNode
      ? {
          text: labelForNode(selectedNode),
          filePath: pathForNode(selectedNode),
          nodeIds: [selectedNode.id],
          taskId: selectedNode.kind === "task" ? selectedNode.id : undefined,
        }
      : undefined,
  });

  return (
    <section data-codexforge-brain-prediction style={panelStyle}>
      <div>
        <div style={eyebrowStyle}>Predictive context</div>
        <h2 style={titleStyle}>Next context signals</h2>
      </div>
      <div style={calloutStyle}>Ranked suggestions from the current graph{selectedNode ? " and selected record" : ""}.</div>
      <div style={twoColumnStyle}>
        <List title="Likely next files" items={result.relevantFiles.map((signal) => signal.label)} />
        <List title="Related risks" items={result.risks.map((risk) => `${risk.label}: ${risk.nextSafeAction}`)} />
        <List title="Relevant concepts" items={result.relevantMemories.map((signal) => signal.label)} />
        <List title="Recorded tasks" items={graph.nodes.filter(node => node.kind === "task").map(labelForNode)} />
        <List title="Recorded architecture" items={graph.nodes.filter(node => ["repo", "workflow", "tool"].includes(node.kind)).map(labelForNode)} />
      </div>
    </section>
  );
}

function labelForNode(node: CodexForgeBrainNode): string {
  const data = node.data as Record<string, unknown>;
  return String(data.label ?? data.summary ?? data.goal ?? data.content ?? node.id);
}

function pathForNode(node: CodexForgeBrainNode): string | undefined {
  const data = node.data as Record<string, unknown>;
  return typeof data.filePath === "string"
    ? data.filePath
    : typeof data.path === "string"
      ? data.path
      : typeof data.repoPath === "string"
        ? data.repoPath
        : undefined;
}

function List({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <div style={listPanelStyle}>
      <div style={sectionTitleStyle}>{title}</div>
      <div style={listStyle}>
        {items.filter(Boolean).length > 0 ? (
          items.filter(Boolean).map((item, index) => (
            <div key={buildStableReactKey("prediction-list-row", [title, item], index)} style={rowStyle}>
              {item}
            </div>
          ))
        ) : (
          <div style={emptyStyle}>No signal available yet.</div>
        )}
      </div>
    </div>
  );
}

const panelStyle: CSSProperties = {
  display: "grid",
  gap: 14,
  padding: 16,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
};

const twoColumnStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
  gap: 10,
};

const calloutStyle: CSSProperties = {
  padding: 11,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  fontSize: 12,
  lineHeight: 1.5,
};

const listPanelStyle: CSSProperties = {
  display: "grid",
  gap: 8,
};

const listStyle: CSSProperties = {
  display: "grid",
  gap: 6,
};

const rowStyle: CSSProperties = {
  padding: "8px 9px",
  borderRadius: 8,
  background: "var(--shell-surface-raised)",
  color: "var(--shell-muted)",
  fontSize: 12,
  lineHeight: 1.45,
};

const emptyStyle: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: 12,
};

const eyebrowStyle: CSSProperties = {
  fontSize: 10,
  fontWeight: 900,
  letterSpacing: 0,
  textTransform: "uppercase",
  color: "var(--shell-ink)",
};

const sectionTitleStyle: CSSProperties = {
  ...eyebrowStyle,
  color: "var(--shell-muted)",
};

const titleStyle: CSSProperties = {
  margin: "4px 0 0",
  fontSize: 18,
  lineHeight: 1.2,
};
