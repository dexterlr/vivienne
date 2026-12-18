import { buildBrainSnapshot } from "../../brain-snapshot-manager/snapshot-model";
import { buildBrainSnapshotIntegrityReport } from "../../brain-snapshot-manager/snapshot-integrity";
import { validateBrainSeedDoesNotOverwrite } from "../runtime/seeding/seed-quality";
import { decodeReviewedGraphCopy, LEGACY_STORAGE_KEYS, STORAGE_KEY } from "./storage";
import { CODEXFORGE_BRAIN_GRAPH_VERSION } from "./types";

const format = "jarvis-reviewed-graph";
const slots = [STORAGE_KEY, ...LEGACY_STORAGE_KEYS];
type StoredGraph = { key: string; json: string };

function storedGraphs(): StoredGraph[] {
  return slots.flatMap(key => {
    const json = localStorage.getItem(key);
    return json === null ? [] : [{ key, json }];
  });
}

export function exportReviewedGraphs(): Blob {
  const graphs = storedGraphs();
  if (!graphs.length) throw new Error("This profile has no saved reviewed graph to export.");
  return new Blob([JSON.stringify({ format, version: 1, graphs })], { type: "application/json" });
}

export function readReviewedGraphFile(text: string): StoredGraph[] {
  let doc;
  try { doc = JSON.parse(text); } catch { throw new Error("This file is not readable JSON."); }
  // Also accept individual JSON values exported by the previous recovery guide.
  if (doc?.format === undefined && Array.isArray(doc?.nodes) && Array.isArray(doc?.edges)) {
    return [{ key: doc.version === CODEXFORGE_BRAIN_GRAPH_VERSION ? STORAGE_KEY : LEGACY_STORAGE_KEYS[0], json: text }];
  }
  if (doc?.format !== format || doc.version !== 1 || !Array.isArray(doc.graphs) ||
      !doc.graphs.length || doc.graphs.length > slots.length) throw new Error("Choose a reviewed graph backup.");
  const seen = new Set<string>();
  return doc.graphs.map((record: StoredGraph) => {
    if (!record || !slots.includes(record.key) || seen.has(record.key) || typeof record.json !== "string") {
      throw new Error("The backup's graph list is invalid.");
    }
    seen.add(record.key);
    return { key: record.key, json: record.json };
  }).sort((a: StoredGraph, b: StoredGraph) => slots.indexOf(a.key) - slots.indexOf(b.key));
}

function inspect(record: StoredGraph) {
  const raw = JSON.parse(record.json);
  const graph = decodeReviewedGraphCopy(raw);
  const snapshot = buildBrainSnapshot({ id: "reviewed-graph-copy", source: "operator-selected", graph });
  const integrity = buildBrainSnapshotIntegrityReport({ graph, snapshot });
  const bad = integrity.checks.filter(check => check.status === "blocker" ||
    (check.status === "warning" && ["node-kind-known", "edge-kind-known", "status-value-known", "importance-value-known"].includes(check.id)));
  if (bad.length) throw new Error("Graph validation failed. " + bad.map(check => check.detail).join(" "));
  return { raw, graph };
}

export function previewReviewedGraph(record: StoredGraph) {
  const { graph } = inspect(record);
  return graph;
}

/** An unreadable or populated slot, including a shadowed legacy graph, belongs to the existing profile. */
export function recoveryBlocker(existing?: StoredGraph[]): string | null {
  try {
    for (const record of existing ?? storedGraphs()) {
      const { raw, graph } = inspect(record);
      if (!validateBrainSeedDoesNotOverwrite(graph).passed ||
          Object.keys(raw.meta ?? {}).some(key => key !== "createdAt" && key !== "updatedAt") ||
          Object.keys(raw).some(key => !["version", "nodes", "edges", "meta"].includes(key))) {
        return "This profile already has a reviewed graph. Open the copy in an empty browser profile to recover it.";
      }
    }
    return null;
  } catch { return "The existing graph could not be checked. Use an empty browser profile to recover the copy."; }
}

/** Recovery writes one slot only. Check again inside the lock after the operator approves the preview. */
export async function recoverReviewedGraph(record: StoredGraph, approved: boolean) {
  if (!approved) throw new Error("Review the preview and approve recovery first.");
  const { raw, graph } = inspect(record);
  // Carry original fields, including legacy metadata that is not part of the normalized display model.
  const json = raw.version === CODEXFORGE_BRAIN_GRAPH_VERSION ? record.json :
    JSON.stringify({ ...raw, version: CODEXFORGE_BRAIN_GRAPH_VERSION });
  const commit = () => {
    const before = storedGraphs();
    const blocked = recoveryBlocker(before);
    if (blocked) throw new Error(blocked);
    // An ordinary Memory Review tab can save while this tab is validating the existing documents.
    const now = storedGraphs();
    if (now.length !== before.length || now.some((entry, i) => entry.key !== before[i].key || entry.json !== before[i].json)) {
      throw new Error("The profile changed during review. Open the preview again.");
    }
    localStorage.setItem(STORAGE_KEY, json);
    return graph;
  };
  return navigator.locks ? navigator.locks.request("jarvis-reviewed-graph-recovery", commit) : commit();
}
