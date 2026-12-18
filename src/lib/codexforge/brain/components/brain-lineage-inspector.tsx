import type { CSSProperties } from "react";
import type {
  CodexForgeBrainLineageEdge,
  CodexForgeBrainLineageNode,
} from "@/lib/codexforge/brain/runtime";
import { buildStableReactKey } from "./brain-react-key";

type BrainLineageInspectorProps = {
  selectedNode?: CodexForgeBrainLineageNode | null;
  selectedEdge?: CodexForgeBrainLineageEdge | null;
  record?: { title: string; rows: [string, string][] };
};

export function BrainLineageInspector({
  selectedNode,
  selectedEdge,
  record,
}: BrainLineageInspectorProps) {
  const rows = record ? record.rows : selectedNode
    ? [
        ["Type", selectedNode.kind],
        ["Label", selectedNode.label],
        ["Status", selectedNode.status],
        ["Severity", selectedNode.severity],
        ["Timestamp", selectedNode.timestamp ?? "n/a"],
        ["Source", selectedNode.source],
      ]
    : selectedEdge
      ? [
          ["Type", selectedEdge.relation],
          ["Label", selectedEdge.label],
          ["Status", "edge"],
          ["Severity", selectedEdge.severity],
          ["Timestamp", selectedEdge.timestamp ?? "n/a"],
          ["Source", selectedEdge.source],
        ]
      : [];

  return (
    <aside data-codexforge-brain-lineage-inspector style={panelStyle}>
      <div>
        <div style={eyebrowStyle}>Lineage inspector</div>
        <h3 style={titleStyle}>{record?.title ?? "Selected signal"}</h3>
      </div>
      {rows.length > 0 ? (
        <div style={rowGridStyle}>
          {rows.map(([label, value], index) => (
            <div
              key={buildStableReactKey("lineage-inspector-row", [selectedNode?.id ?? selectedEdge?.id, label], index)}
              style={rowStyle}
            >
              <span style={eyebrowStyle}>{label}</span>
              <strong>{String(value)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <div style={emptyStyle}>Select a lineage node or edge to inspect read-only details.</div>
      )}
      {selectedNode?.summary || selectedEdge ? (
        <div style={summaryStyle}>
          {selectedNode?.summary ?? `${selectedEdge?.from} to ${selectedEdge?.to}`}
        </div>
      ) : null}
    </aside>
  );
}

const panelStyle: CSSProperties = {
  display: "grid",
  gap: 12,
  alignContent: "start",
  padding: 14,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
};

const rowGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 130px), 1fr))",
  gap: 8,
};

const rowStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  padding: 9,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  fontSize: 12,
  minWidth: 0,
};

const summaryStyle: CSSProperties = {
  padding: 10,
  borderRadius: 8,
  background: "var(--shell-surface-raised)",
  color: "var(--shell-muted)",
  fontSize: 12,
  lineHeight: 1.5,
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

const titleStyle: CSSProperties = {
  margin: "4px 0 0",
  fontSize: 16,
  lineHeight: 1.2,
};
