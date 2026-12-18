import { countedRunHistoryLines, entryCountedRun } from "./counted-run-history";
import { failureRepairEvidence } from "./outcome-repair";
import type { ProjectMemoryEntry } from "./project-learning";

type RepairStep = {
  entry: ProjectMemoryEntry;
  sourceReport?: ProjectMemoryEntry;
  decision: ProjectMemoryEntry;
  role: "Original failure" | "Reported fix" | "Passing rerun" | "Fix and passing rerun";
  earlier: boolean;
};

export type RepairHistory = { decision: ProjectMemoryEntry; outcomes: RepairStep[] };

/** Resolve only complete, displayable chains. Keep the decision version that owned each report. */
export function repairHistories(entries: readonly ProjectMemoryEntry[], usable: (entry: ProjectMemoryEntry) => boolean): RepairHistory[] {
  const byId = new Map(entries.filter(usable).map(entry => [entry.id, entry]));
  const successors = new Map<string, string>();
  for (const entry of entries) {
    if (entry.supersedesDecisionId) successors.set(entry.supersedesDecisionId, entry.id);
    if (entry.supersededByDecisionId) successors.set(entry.id, entry.supersededByDecisionId);
  }
  const histories: RepairHistory[] = [];
  for (const failure of byId.values()) {
    const repair = failureRepairEvidence(failure, byId);
    if (!repair) continue;
    const steps: [ProjectMemoryEntry, RepairStep["role"]][] = [[failure, "Original failure"]];
    if (repair.fix.id === repair.rerun.id) steps.push([repair.fix, "Fix and passing rerun"]);
    else steps.push([repair.fix, "Reported fix"], [repair.rerun, "Passing rerun"]);
    const outcomes: RepairStep[] = [];
    for (const [entry, role] of steps) {
      const owner = entry.relatedDecisionId ? byId.get(entry.relatedDecisionId) : entry;
      if (!owner) break;
      const original = entry.originalFailureId ? byId.get(entry.originalFailureId) : undefined;
      if (entry.originalFailureId && !original) break;
      outcomes.push({ entry, decision: owner, role, earlier: successors.has(owner.id), ...(original && { sourceReport: original }) });
    }
    if (outcomes.length !== steps.length) continue;
    let current: ProjectMemoryEntry | undefined = outcomes[0].decision;
    const visited = new Set<string>();
    while (current && successors.has(current.id) && !visited.has(current.id)) {
      visited.add(current.id);
      current = byId.get(successors.get(current.id)!);
    }
    if (current && !visited.has(current.id)) histories.push({ decision: current, outcomes });
  }
  return histories.sort((a, b) => b.outcomes.at(-1)!.entry.at.localeCompare(a.outcomes.at(-1)!.entry.at)
    || b.outcomes[0].entry.at.localeCompare(a.outcomes[0].entry.at)
    || a.outcomes[0].entry.id.localeCompare(b.outcomes[0].entry.id));
}

export function repairHistoryLines(history: RepairHistory, quote: (label: string, entry: ProjectMemoryEntry) => string,
  includeReceipt = true): string[] {
  const lines: string[] = [];
  if (history.decision.kind === "decision") lines.push(quote("Current decision", history.decision));
  for (const { entry, sourceReport, decision, earlier, role } of history.outcomes) {
    if (decision.kind === "decision" && decision.id !== history.decision.id) {
      const line = quote(earlier ? "Earlier decision" : "Related decision", decision);
      if (!lines.includes(line)) lines.push(line);
    }
    lines.push(quote(earlier ? "Earlier version only — " + role : role, sourceReport ?? entry));
    if (includeReceipt && (role === "Passing rerun" || role === "Fix and passing rerun")) {
      const receipt = entryCountedRun(entry);
      if (receipt) lines.push(...countedRunHistoryLines([{ entry, run: receipt, afterFix: true }]));
    }
  }
  return lines;
}
