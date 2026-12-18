import {
  CODEXFORGE_BRAIN_GRAPH_VERSION,
  type CodexForgeBrainEdge,
  type CodexForgeBrainGraph,
  type CodexForgeBrainNode,
} from "../graph/types";
import type { ProjectMemoryEntry } from "./project-learning";
import { failureRepairEvidence } from "./outcome-repair";
import { countedRunText, entryCountedRun } from "./counted-run-history";

/** A read-only view of decisions, their outcomes, and verified repairs. */
export function projectMemoryGraph(entries: readonly ProjectMemoryEntry[]): CodexForgeBrainGraph {
  const records = new Map(entries.map(entry => [entry.id, entry]));
  const nodes: CodexForgeBrainNode[] = [];
  const edges: CodexForgeBrainEdge[] = [];
  const verifiedPairs = new Set<string>();
  const runNodes = new Set<string>();
  let first = Infinity;
  let last = 0;
  for (const entry of records.values()) {
    const at = Date.parse(entry.at);
    first = Math.min(first, at);
    last = Math.max(last, at);
    const meta = { createdAt: at, updatedAt: at };
    const data = {
      label: entry.text,
      summary: entry.text,
      source: entry.sourceType,
      sourceId: entry.sourceId,
      sourceLabel: entry.sourceLabel,
      tags: entry.supersededByDecisionId ? [entry.kind, "superseded"] : entry.unresolvedDecisionChange
        ? [entry.kind, "unresolved"] : [entry.kind],
    };
    if (entry.kind === "decision") {
      nodes.push({ id: entry.id, kind: "decision", data, meta });
      if (entry.supersedesDecisionId && records.get(entry.supersedesDecisionId)?.kind === "decision") {
        edges.push({
          id: `supersedes:${entry.id}`, kind: "relates_to", from: entry.id, to: entry.supersedesDecisionId,
          label: "Supersedes", meta,
        });
      }
    } else {
      nodes.push({ id: entry.id, kind: "memory", data: { ...data, memoryType: "note", content: entry.text }, meta });
      const run = entryCountedRun(entry);
      if (run) {
        const id = "command-run:" + run.executionId;
        const time = Date.parse(run.at);
        const meta = { createdAt: time, updatedAt: time };
        if (!runNodes.has(id)) {
          first = Math.min(first, time);
          last = Math.max(last, time);
          nodes.push({ id, kind: "run", meta, data: {
            label: run.check + " · " + countedRunText(run), resultSummary: countedRunText(run),
            source: "codex-chat", sourceId: run.threadId, sourceLabel: run.executionId, ts: time,
          } });
          runNodes.add(id);
        }
        edges.push({ id: `execution:${entry.id}:${run.executionId}`, kind: "derived_from", from: entry.id,
          to: id, label: "Counted execution", meta });
      }
      if (entry.relatedDecisionId && records.get(entry.relatedDecisionId)?.kind === "decision") {
        edges.push({
          id: `outcome:${entry.id}`, kind: "relates_to", from: entry.relatedDecisionId, to: entry.id,
          label: entry.kind === "worked" ? "Worked" : "Didn’t work", meta,
        });
      }
      const evidence = failureRepairEvidence(entry, records);
      if (evidence) {
        const { fix, rerun } = evidence;
        const run = entryCountedRun(rerun);
        if (run) {
          const id = "command-run:" + run.executionId;
          const at = Date.parse(run.at);
          const meta = { createdAt: at, updatedAt: at };
          edges.push({ id: `repaired-run:${entry.id}:${id}`, kind: "relates_to",
            from: entry.id, to: id, label: "Passing execution", meta });
          const pair = JSON.stringify([fix.id, id]);
          if (!verifiedPairs.has(pair)) {
            verifiedPairs.add(pair);
            edges.push({ id: `verified-by:${pair}`, kind: "relates_to",
              from: fix.id, to: id, label: "Verified by execution", meta });
          }
        }
        const fixAt = Date.parse(fix.at);
        edges.push({
          id: `fix:${entry.id}`, kind: "relates_to", from: entry.id, to: fix.id,
          label: fix.id === rerun.id ? "Fix and passing rerun" : "Fix",
          meta: { createdAt: fixAt, updatedAt: fixAt },
        });
        if (fix.id !== rerun.id) {
          const rerunAt = Date.parse(rerun.at);
          edges.push({
            id: `rerun:${entry.id}`, kind: "relates_to", from: entry.id, to: rerun.id, label: "Passing rerun",
            meta: { createdAt: rerunAt, updatedAt: rerunAt },
          });
          const pair = JSON.stringify([fix.id, rerun.id]);
          if (!verifiedPairs.has(pair)) {
            verifiedPairs.add(pair);
            edges.push({
              id: `verified-by:${pair}`, kind: "relates_to", from: fix.id, to: rerun.id, label: "Verified by",
              meta: { createdAt: rerunAt, updatedAt: rerunAt },
            });
          }
        }
      }
    }
  }
  return {
    version: CODEXFORGE_BRAIN_GRAPH_VERSION, nodes, edges,
    meta: { createdAt: nodes.length ? first : 0, updatedAt: last },
  };
}
