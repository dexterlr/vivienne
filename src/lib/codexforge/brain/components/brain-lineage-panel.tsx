"use client";

import { useMemo, useState, type CSSProperties } from "react";
import {
  buildAgentLineageView,
  buildBrainRuntimeLineage,
  buildExecutionLineageView,
  buildMemoryLineageView,
  summarizeBrainRuntimeLineage,
  type CodexForgeBrainLineageGraph,
  type CodexForgeBrainReplayBuildInput,
} from "@/lib/codexforge/brain/runtime";
import type { CodexForgeBrainGraph } from "@/lib/codexforge/brain/graph";
import { buildRecordedBrainLineage, recordedNodeKind, recordedNodeLabel, recordedNodeSource, type BrainHistorySource } from "../runtime/replay/recorded-history";
import { BrainLineageInspector } from "./brain-lineage-inspector";

type BrainLineagePanelProps = {
  graph: CodexForgeBrainGraph;
  source?: BrainHistorySource;
  lineageInput?: Omit<CodexForgeBrainReplayBuildInput, "graph">;
};

type Selection =
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string }
  | null;

export function BrainLineagePanel({ graph, source = "reviewed-graph", lineageInput }: BrainLineagePanelProps) {
  return lineageInput?.events?.length || lineageInput?.agentPlan
    ? <RuntimeLineage graph={graph} lineageInput={lineageInput} />
    : <RecordedLineage graph={graph} source={source} />;
}

function RecordedLineage({ graph, source }: { graph: CodexForgeBrainGraph; source: BrainHistorySource }) {
  const { nodesById, edges } = useMemo(() => buildRecordedBrainLineage(graph), [graph]);
  const [selectedId, setSelectedId] = useState("");
  const [edgeId, setEdgeId] = useState("");
  const firstLinked = edges.length > 0 ? nodesById.get(edges[0].from) : undefined;
  const selected = nodesById.get(selectedId) ?? firstLinked ?? graph.nodes[0];
  const links = selected ? edges.filter(edge => edge.from === selected.id || edge.to === selected.id) : [];
  const selectedEdge = links.find(edge => edge.id === edgeId);
  const label = (id: string) => recordedNodeLabel(nodesById.get(id)!);
  const projectMemory = source === "project-memory";
  const sourceName = projectMemory ? "Project memory" : "Reviewed graph";
  return (
    <section data-codexforge-brain-lineage-panel aria-label={sourceName + " lineage"} style={panelStyle}>
      <div><h2 style={titleStyle}>{projectMemory ? "Decision and outcome lineage" : "Reviewed graph lineage"}</h2>
        <p>{projectMemory ? "Follow a decision to its earlier versions, replacements, and reported outcomes." : "Inspect the direction and source of saved graph connections."}</p>
      </div>
      {selected ? (
        <>
          <label style={listStyle}>
            Explore a record
            <select data-codexforge-brain-lineage-node style={selectStyle} value={selected.id}
              onChange={event => { setSelectedId(event.target.value); setEdgeId(""); }}>
              {graph.nodes.map(node => (
                <option key={node.id} value={node.id}>{recordedNodeKind(node, source)} · {recordedNodeLabel(node)}</option>
              ))}
            </select>
          </label>
          <div style={layoutStyle}>
            <div style={sectionsStyle}>
              <strong>{links.length} recorded {links.length === 1 ? "connection" : "connections"}</strong>
              {links.map(edge => {
                const outgoing = edge.from === selected.id;
                return (
                  <button key={edge.id} type="button" style={edgeStyle} data-codexforge-brain-lineage-edge
                    aria-pressed={edge.id === selectedEdge?.id} onClick={() => setEdgeId(edge.id)}>
                    <strong>{edge.label || edge.kind}</strong>
                    <span>{outgoing ? "To" : "From"} {label(outgoing ? edge.to : edge.from)}</span>
                  </button>
                );
              })}
            </div>
            <BrainLineageInspector record={selectedEdge ? {
              title: selectedEdge.label || selectedEdge.kind,
              rows: [["From", label(selectedEdge.from)], ["To", label(selectedEdge.to)], ["Source", sourceName]],
            } : {
              title: recordedNodeLabel(selected),
              rows: [["Type", recordedNodeKind(selected, source)], ["Source", recordedNodeSource(selected, source)]],
            }} />
          </div>
        </>
      ) : <p>No records in this source yet.</p>}
    </section>
  );
}

function RuntimeLineage({ graph, lineageInput }: BrainLineagePanelProps) {
  const effectiveInput = useMemo<CodexForgeBrainReplayBuildInput>(() => ({ graph, semanticLinks: [], ...lineageInput }), [graph, lineageInput]);
  const runtimeLineage = useMemo(() => buildBrainRuntimeLineage(effectiveInput), [effectiveInput]);
  const executionLineage = useMemo(() => buildExecutionLineageView(effectiveInput), [effectiveInput]);
  const memoryLineage = useMemo(() => buildMemoryLineageView(effectiveInput), [effectiveInput]);
  const agentLineage = useMemo(() => buildAgentLineageView(effectiveInput), [effectiveInput]);
  const [selection, setSelection] = useState<Selection>(() => runtimeLineage.nodes[0] ? { kind: "node", id: runtimeLineage.nodes[0].id } : null);

  const selectedNode = selection?.kind === "node" ? runtimeLineage.nodes.find((node) => node.id === selection.id) ?? null : null;
  const selectedEdge = selection?.kind === "edge" ? runtimeLineage.edges.find((edge) => edge.id === selection.id) ?? null : null;

  return (
    <section data-codexforge-brain-lineage-panel style={panelStyle}>
      <div style={headerStyle}>
        <div>
          <div style={eyebrowStyle}>Runtime lineage</div>
          <h2 style={titleStyle}>Execution, memory, and agent handoffs</h2>
        </div>
        <span style={pillStyle}>read-only topology</span>
      </div>

      <div style={summaryStyle}>{summarizeBrainRuntimeLineage(runtimeLineage)}</div>

      <div style={layoutStyle}>
        <div style={sectionsStyle}>
          <LineageSection kind="execution" graph={executionLineage} onSelect={setSelection} />
          <LineageSection kind="memory" graph={memoryLineage} onSelect={setSelection} />
          <LineageSection kind="agent" graph={agentLineage} onSelect={setSelection} />
        </div>
        <BrainLineageInspector selectedNode={selectedNode} selectedEdge={selectedEdge} />
      </div>
    </section>
  );
}

function LineageSection({
  graph,
  kind,
  onSelect,
}: {
  graph: CodexForgeBrainLineageGraph;
  kind: "execution" | "memory" | "agent";
  onSelect: (selection: Selection) => void;
}) {
  return (
    <section
      data-codexforge-brain-execution-lineage={kind === "execution" ? "true" : undefined}
      data-codexforge-brain-memory-lineage={kind === "memory" ? "true" : undefined}
      data-codexforge-brain-agent-lineage={kind === "agent" ? "true" : undefined}
      style={sectionStyle}
    >
      <div style={sectionHeaderStyle}>
        <div>
          <div style={eyebrowStyle}>{graph.label}</div>
          <strong>{graph.summary}</strong>
        </div>
      </div>
      <div style={topologyStyle}>
        <div style={listStyle}>
          {graph.nodes.slice(0, 10).map((node) => (
            <button
              key={node.id}
              type="button"
              onClick={() => onSelect({ kind: "node", id: node.id })}
              data-codexforge-brain-lineage-node
              style={nodeStyle}
            >
              <strong>{node.kind}: {node.label}</strong>
              <span>{node.status} / {node.severity}</span>
            </button>
          ))}
        </div>
        <div style={listStyle}>
          {graph.edges.slice(0, 10).map((edge) => (
            <button
              key={edge.id}
              type="button"
              onClick={() => onSelect({ kind: "edge", id: edge.id })}
              data-codexforge-brain-lineage-edge
              style={edgeStyle}
            >
              <strong>{edge.relation}</strong>
              <span>{edge.from} to {edge.to}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

const panelStyle: CSSProperties = {
  display: "grid",
  minWidth: 0,
  overflowWrap: "anywhere",
  gap: 14,
  padding: 16,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
};

const headerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  alignItems: "start",
};

const layoutStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
  gap: 12,
  alignItems: "start",
};

const sectionsStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  minWidth: 0,
};

const sectionStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  padding: 12,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
};

const sectionHeaderStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 10,
};

const topologyStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
  gap: 8,
};

const listStyle: CSSProperties = {
  display: "grid",
  gap: 7,
};

const selectStyle: CSSProperties = {
  background: "var(--shell-surface-raised)", color: "var(--shell-ink)", border: "1px solid var(--shell-control-edge)",
  borderRadius: 6, padding: "8px 12px", font: "inherit", width: "100%", minWidth: 0,
};

const nodeStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  textAlign: "left",
  padding: 9,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  color: "inherit",
  cursor: "pointer",
  fontSize: 12,
};

const edgeStyle: CSSProperties = {
  ...nodeStyle,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
};

const summaryStyle: CSSProperties = {
  padding: 11,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  fontSize: 12,
  lineHeight: 1.5,
};

const pillStyle: CSSProperties = {
  borderRadius: 999,
  padding: "3px 7px",
  background: "var(--shell-surface-raised)",
  color: "var(--shell-ink)",
  fontSize: 10,
  fontWeight: 900,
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
  fontSize: 18,
  lineHeight: 1.2,
};
