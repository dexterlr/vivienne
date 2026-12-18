import { classifyMessageClause, type ProjectMemoryEntry } from "./project-learning";
import { beforeFollowUpRequest, isChatRecallQuestion, isChatTurnInstruction } from "./chat-capture-intent";
import { isArchivedChatTable } from "./chat-table-lines";
import { citesProjectNote } from "./chat-outcome-run";
import { isPlannedTestDecision, parseDecisionChange, planningRevisionLines } from "./decision-change";
import { distinctProjectOutcomes, type RepeatedOutcome } from "./outcome-identity";
import { preferenceEvidence } from "./project-preference";

type ChatEvidence = Pick<ProjectMemoryEntry, "sourceType" | "kind" | "text"> & Partial<Pick<ProjectMemoryEntry, "sourceLabel">>;

/** Old archives retain original clauses. Interpret a report followed by a request just as a new capture would. */
function projectChatEvidence<T extends ChatEvidence>(entry: T): T | null {
  if (entry.sourceType !== "codex-chat" && entry.sourceType !== "jarvis") return entry;
  const admitted = preferenceEvidence(entry);
  if (!admitted) return null;
  entry = admitted;
  if (isArchivedChatTable(entry.text)) return null;
  if (entry.kind === "decision") return isChatTurnInstruction(entry.text) || isPlannedTestDecision(entry.text) ? null : entry;
  const text = beforeFollowUpRequest(entry.text);
  if (text === entry.text) return isChatRecallQuestion(text) ? null : entry;
  const role = entry.sourceType === "jarvis" ? undefined : entry.sourceLabel === "Assistant report" ? "assistant" : "user";
  const kind = classifyMessageClause(text, role);
  return kind === "worked" || kind === "did-not-work" ? { ...entry, text, kind } : null;
}

export function isRecallableProjectEvidence(entry: ChatEvidence): boolean {
  const evidence = projectChatEvidence(entry);
  return evidence !== null && (evidence.kind === "decision" ||
    (evidence.sourceType !== "codex-chat" && evidence.sourceType !== "jarvis") || !citesProjectNote(evidence.text));
}

export function filterProjectEvidence(entries: readonly ProjectMemoryEntry[]): ProjectMemoryEntry[] {
  // Standalone turn limits remain private to the turn. A confirmed execution in the same
  // conversation promotes its own earlier planning limit into the decision's version history.
  const executionByPlan = new Map<string, ProjectMemoryEntry>();
  for (const entry of entries) {
    if (entry.kind !== "decision" ||
        !(entry.sourceType === "jarvis" || (entry.sourceType === "codex-chat" && entry.sourceLabel === "User message"))) continue;
    // A committed revision carries its predecessor and operator request even
    // when the original capture-time context ID is absent from a projection.
    if (entry.supersedesDecisionId && planningRevisionLines(entry).length) {
      executionByPlan.set(entry.supersedesDecisionId, entry);
    } else if (entry.changeContextId &&
        (entry.supersedesDecisionId === entry.changeContextId || parseDecisionChange(entry.text)?.runsPlannedTest)) {
      executionByPlan.set(entry.changeContextId, entry);
    }
  }
  const removedDecisions = new Set<string>();
  const kept: ProjectMemoryEntry[] = [];
  for (const entry of entries) {
    const execution = executionByPlan.get(entry.id);
    const pairedPlan = execution && entry.kind === "decision" && execution.sourceId === entry.sourceId &&
      execution.sourceType === entry.sourceType && execution.at >= entry.at && isPlannedTestDecision(entry.text);
    const evidence = pairedPlan ? entry : projectChatEvidence(entry);
    if (evidence) kept.push(evidence);
    else if (entry.kind === "decision") removedDecisions.add(entry.id);
  }
  if (!removedDecisions.size) return kept;
  // A genuine report can still stand on its own if its supposed decision was only a turn instruction.
  return kept.map(entry => entry.relatedDecisionId && removedDecisions.has(entry.relatedDecisionId)
    ? { ...entry, relatedDecisionId: null } : entry);
}

export function recallableProjectEntries(entries: readonly ProjectMemoryEntry[], repeats?: RepeatedOutcome[]): ProjectMemoryEntry[] {
  return distinctProjectOutcomes(filterProjectEvidence(entries), repeats);
}
