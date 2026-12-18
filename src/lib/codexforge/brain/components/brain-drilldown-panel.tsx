"use client";

import { useMemo, useState } from "react";
import type { CodexForgeBrainGraph } from "@/lib/codexforge/brain/graph";
import { buildRecordedBrainLineage, recordedNodeLabel, type BrainHistorySource } from "../runtime/replay/recorded-history";
import { BrainRecordNeighborhood } from "./brain-focus-mode-panel";
import styles from "./brain-command-center.module.css";

export function BrainDrilldownPanel({ graph, source, selectedNodeId }: {
  graph: CodexForgeBrainGraph;
  source: BrainHistorySource;
  selectedNodeId: string | null;
}) {
  const [steps, setSteps] = useState<string[]>([]);
  const { edges, nodesById } = useMemo(() => buildRecordedBrainLineage(graph), [graph]);
  const first = nodesById.get(selectedNodeId ?? "") ?? graph.nodes[0];
  if (!first) return null;
  // A storage refresh can remove an edge while a path is open.
  const path = [first];
  for (const id of steps) {
    const step = nodesById.get(id);
    const prior = path[path.length - 1].id;
    if (!step || !edges.some(edge => (edge.from === prior && edge.to === id) || (edge.to === prior && edge.from === id))) break;
    path.push(step);
  }
  function visit(id: string) {
    const existing = path.findIndex(node => node.id === id);
    setSteps(existing >= 0 ? path.slice(1, existing + 1).map(node => node.id) : [...path.slice(1).map(node => node.id), id]);
  }
  return <section className={styles.panel} data-codexforge-brain-drilldown-panel>
    <h3>Connection drilldown</h3>
    <ol className={styles.recordList} aria-label="Explored path">
      {path.map((node, index) => <li key={node.id} data-codexforge-brain-drilldown-step>
        {index === path.length - 1 ? recordedNodeLabel(node) :
          <button type="button" onClick={() => visit(node.id)}>{recordedNodeLabel(node)}</button>}
      </li>)}
    </ol>
    <BrainRecordNeighborhood graph={graph} node={path[path.length - 1]} source={source} onVisit={visit} />
  </section>;
}
