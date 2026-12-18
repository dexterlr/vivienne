"use client";

import { useMemo } from "react";
import type { CodexForgeBrainGraph, CodexForgeBrainNode } from "@/lib/codexforge/brain/graph";
import { buildRecordedBrainLineage, recordedNodeKind, recordedNodeLabel, recordedNodeSource, type BrainHistorySource } from "../runtime/replay/recorded-history";
import styles from "./brain-command-center.module.css";

export function BrainRecordNeighborhood({ graph, node, source, onVisit }: {
  graph: CodexForgeBrainGraph;
  node: CodexForgeBrainNode;
  source: BrainHistorySource;
  onVisit: (id: string) => void;
}) {
  const { nodesById, edges } = useMemo(() => buildRecordedBrainLineage(graph), [graph]);
  const connected = edges.filter(edge => edge.from === node.id || edge.to === node.id);
  const summary = node.data.summary || ("content" in node.data && typeof node.data.content === "string" ? node.data.content : "");
  return (
    <>
      <h4 data-codexforge-brain-focus-inspector>{recordedNodeLabel(node)}</h4>
      {summary && summary !== recordedNodeLabel(node) && <p>{summary}</p>}
      <dl className={styles.facts}>
        <div><dt>Record type</dt><dd>{recordedNodeKind(node, source)}</dd></div>
        <div><dt>Source</dt><dd>{recordedNodeSource(node, source)}</dd></div>
        <div><dt>Connections</dt><dd>{connected.length}</dd></div>
      </dl>
      {connected.length > 0 ? (
        <ul className={styles.recordList} aria-label="Recorded connections">
          {connected.map(edge => {
            const outgoing = edge.from === node.id;
            const other = nodesById.get(outgoing ? edge.to : edge.from)!;
            return <li key={edge.id}>
              <button type="button" onClick={() => onVisit(other.id)}>
                {outgoing ? "To" : "From"} · {edge.label || edge.kind} · {recordedNodeLabel(other)}
              </button>
            </li>;
          })}
        </ul>
      ) : <p>No recorded connections for this record.</p>}
    </>
  );
}

export function BrainFocusModePanel({ graph, source, selectedNodeId, onSelectNode }: {
  graph: CodexForgeBrainGraph;
  source: BrainHistorySource;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
}) {
  const selected = graph.nodes.find(node => node.id === selectedNodeId) ?? graph.nodes[0];
  return <section className={styles.panel} data-codexforge-brain-focus-mode-panel>
    <h3>Record focus</h3>
    {selected && <BrainRecordNeighborhood graph={graph} node={selected} source={source} onVisit={onSelectNode} />}
  </section>;
}
