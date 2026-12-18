import "server-only";
import { linkVersionReports, parseDecisionChange, replacementDecisionText, resolveDecisionChangeTarget } from "./decision-change";
import { readDecisionHistory, writeChatDecisionSupersession } from "./decision-supersession.server";
import type { ProjectMemoryEntry } from "./project-learning";

export function isChatDecisionChange(entry: ProjectMemoryEntry) {
  return entry.kind === "decision" && (entry.sourceType === "jarvis" ||
    (entry.sourceType === "codex-chat" && entry.sourceLabel === "User message")) &&
    !!parseDecisionChange(entry.text, entry.changeCue);
}

function changesInCaptureOrder(entries: readonly ProjectMemoryEntry[]) {
  const changes = entries.filter(isChatDecisionChange).sort((a, b) => a.at.localeCompare(b.at));
  const remaining = new Map(changes.map(entry => [entry.id, entry]));
  const result: { entry: ProjectMemoryEntry; cyclic: boolean }[] = [];
  for (const start of changes) {
    // More than one correction can have the same timestamp. The captured antecedent establishes their order.
    const chain = new Map<string, ProjectMemoryEntry>();
    let entry = remaining.get(start.id);
    while (entry && !chain.has(entry.id)) {
      chain.set(entry.id, entry);
      const prior: ProjectMemoryEntry | undefined = entry.changeContextId ? remaining.get(entry.changeContextId) : undefined;
      entry = prior?.at === start.at && prior.sourceId === start.sourceId && prior.sourceType === start.sourceType
        ? prior : undefined;
    }
    const cyclic = entry !== undefined;
    for (const item of [...chain.values()].reverse()) {
      result.push({ entry: item, cyclic });
      remaining.delete(item.id);
    }
  }
  return result;
}

/** A read-only projection marks changing decision families so independent committed evidence remains available. */
export function reconcileChatDecisions(entries: readonly ProjectMemoryEntry[]): ProjectMemoryEntry[];
export function reconcileChatDecisions(entries: readonly ProjectMemoryEntry[], mode: "committed-only"): ProjectMemoryEntry[] | null;
export function reconcileChatDecisions(entries: readonly ProjectMemoryEntry[], pending: Set<string>): ProjectMemoryEntry[];
export function reconcileChatDecisions(entries: readonly ProjectMemoryEntry[], mode?: "committed-only" | Set<string>): ProjectMemoryEntry[] | null {
  const byId = readDecisionHistory(entries);
  const pending = mode instanceof Set ? mode : undefined;
  for (const { entry, cyclic } of changesInCaptureOrder(entries)) {
    const projected = byId.get(entry.id);
    if (!projected || projected.supersedesDecisionId) continue;
    if (cyclic) {
      byId.set(entry.id, { ...projected, unresolvedDecisionChange: true });
      continue;
    }
    const change = parseDecisionChange(entry.text, entry.changeCue)!;
    // A later edit must not turn yesterday's ambiguous reference into a unique match today.
    const activeAtChange: ProjectMemoryEntry[] = [];
    for (const candidate of byId.values()) {
      if (candidate.kind !== "decision" || candidate.id === entry.id || candidate.unresolvedDecisionChange) continue;
      if (!candidate.supersededByDecisionId) activeAtChange.push(candidate);
      else {
        const successor = byId.get(candidate.supersededByDecisionId);
        if (successor && successor.at > entry.at) activeAtChange.push({ ...candidate, supersededByDecisionId: undefined });
      }
    }
    const { target, ambiguous } = resolveDecisionChangeTarget(entry, activeAtChange);
    if (!target) {
      byId.set(entry.id, ambiguous ? { ...projected, unresolvedDecisionChange: true } :
        { ...projected, text: change.replacementText });
      continue;
    }
    if (byId.get(target.id)?.supersededByDecisionId) {
      byId.set(entry.id, { ...projected, unresolvedDecisionChange: true });
      continue;
    }
    if (mode === "committed-only") return null;
    const text = replacementDecisionText(change, target);
    // Trace the prospective link locally so later changes and detached reports
    // in the same family are identified. No prospective link leaves this read.
    if (pending) {
      pending.add(target.id);
      pending.add(entry.id);
    }
    const next = pending ? { ...projected, text, supersedesDecisionId: target.id }
      : writeChatDecisionSupersession(target, entry, text);
    if (next) {
      byId.set(target.id, { ...target, supersededByDecisionId: entry.id });
      byId.set(entry.id, { ...projected, ...next });
    } else {
      byId.set(entry.id, { ...projected, unresolvedDecisionChange: true });
    }
  }
  linkVersionReports(byId);
  if (pending?.size) {
    // A current target may already have predecessors. Exclude the whole family
    // so removing a successor cannot make an earlier version appear current.
    for (const id of pending) {
      const decision = byId.get(id);
      if (decision?.supersedesDecisionId) pending.add(decision.supersedesDecisionId);
      if (decision?.supersededByDecisionId) pending.add(decision.supersededByDecisionId);
    }
    return [...byId.values()].filter(entry => !pending.has(entry.id) &&
      !(entry.relatedDecisionId && pending.has(entry.relatedDecisionId)));
  }
  return [...byId.values()];
}
