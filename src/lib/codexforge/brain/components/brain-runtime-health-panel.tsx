import type { CodexForgeBrainCommandCenterProps } from "./brain-command-center-types";
import styles from "./brain-command-center.module.css";

type HealthProps = Pick<CodexForgeBrainCommandCenterProps, "graph" | "source" | "memoryStatus" | "feedStatus">;

const captureLabels = {
  watching: "Watching for new project chats",
  connected: "Linked chat connected",
  retained: "Reading retained records",
  unavailable: "Linked chat unavailable",
  unconfigured: "No chat linked",
  "storage-error": "Archive storage error",
};

export function BrainRuntimeHealthPanel({ graph, source, memoryStatus, feedStatus }: HealthProps) {
  const nodeIds = new Set(graph.nodes.map(node => node.id));
  const missingLinks = graph.edges.filter(edge => !nodeIds.has(edge.from) || !nodeIds.has(edge.to));
  const duplicateNodes = graph.nodes.length - nodeIds.size;
  const latestRecord = graph.nodes.reduce((latest, node) => {
    for (const time of [node.meta.createdAt, node.meta.updatedAt]) {
      if (Number.isFinite(time) && time <= 8.64e15 && time > latest) latest = time;
    }
    return latest;
  }, 0);
  const feedLabels = { ready: "Available", loading: "Loading", error: "Could not load" };
  return (
    <section className={styles.panel} data-codexforge-brain-runtime-health-panel>
      <h3>Runtime health</h3>
      <dl className={styles.facts}>
        <div><dt>Project memory feed</dt><dd>{feedLabels[feedStatus]}</dd></div>
        <div><dt>Codex capture</dt><dd>{feedStatus === "ready" ? captureLabels[memoryStatus] : "Awaiting feed"}</dd></div>
        <div><dt>Graph source</dt><dd>{source === "project-memory" ? "Workspace memory records" : "Browser storage"}</dd></div>
        <div><dt>Latest record update</dt><dd>{latestRecord ? new Date(latestRecord).toLocaleString() : graph.nodes.length ? "No date recorded" : "No records"}</dd></div>
        <div><dt>Duplicate IDs in this view</dt><dd>{duplicateNodes}</dd></div>
        <div><dt>Displayed links missing an endpoint</dt><dd>{missingLinks.length}</dd></div>
      </dl>
      {missingLinks.length > 0 && <ul>{missingLinks.map((edge, index) => <li key={index}>{edge.from} → {edge.to}</li>)}</ul>}
    </section>
  );
}
