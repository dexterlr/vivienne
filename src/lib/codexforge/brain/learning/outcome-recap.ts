import { outcomeFactKey, outcomeReportId, type RepeatedOutcome } from "./outcome-identity";
import type { ProjectMemoryEntry } from "./project-learning";
import { isStartupEvidenceText } from "./startup-evidence";

type ExecutedReport = ProjectMemoryEntry & { outcomeRunId: string };

/** The identity fold discarded the recap and kept the separately executed report. */
export type OutcomeRecapHistory = {
  original: ProjectMemoryEntry;
  recap: ProjectMemoryEntry;
  rerun: ExecutedReport;
};

export function isExecutedReport(entry: ProjectMemoryEntry): entry is ExecutedReport {
  const receipt = entry.outcomeRunId;
  // A self-reported rerun uses the message's own ID. A completed desktop check
  // instead carries the ID of the separate command execution that attested it.
  return entry.kind !== "decision" && entry.sourceType === "codex-chat" && entry.sourceLabel === "Assistant report" &&
    !!receipt && /^[A-Za-z0-9._-]{1,160}$/u.test(receipt) && isStartupEvidenceText(receipt) &&
    !outcomeReportId(entry).endsWith(":" + receipt);
}

/** Join actual deduplication decisions to counted executions of the same result, before formatting a reminder. */
export function outcomeRecapHistories(entries: readonly ProjectMemoryEntry[], repeats: readonly RepeatedOutcome[]): OutcomeRecapHistory[] {
  if (!repeats.length) return [];
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const facts = new Map<string, { recaps: RepeatedOutcome[]; scopes: Set<string>; runs: ExecutedReport[] }>();
  for (const { original: reported, repeat } of repeats) {
    const original = byId.get(reported.id);
    if (!original || byId.has(repeat.id) || repeat.outcomeRunId ||
        !(Date.parse(original.at) < Date.parse(repeat.at)) ||
        !isStartupEvidenceText(original.text) || !isStartupEvidenceText(repeat.text)) continue;
    const key = outcomeFactKey(original);
    if (key !== outcomeFactKey(repeat)) continue;
    const pair = { original, repeat };
    const fact = facts.get(key);
    if (fact) fact.recaps.push(pair);
    else facts.set(key, { recaps: [pair], scopes: new Set(), runs: [] });
  }
  for (const entry of entries) {
    const fact = facts.get(outcomeFactKey(entry));
    if (!fact) continue;
    if (entry.relatedDecisionId) fact.scopes.add(entry.relatedDecisionId);
    if (isExecutedReport(entry) && isStartupEvidenceText(entry.text)) fact.runs.push(entry);
  }

  const histories = new Map<string, OutcomeRecapHistory>();
  for (const { runs, scopes, recaps } of facts.values()) {
    runs.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
    for (const { original, repeat: recap } of recaps) {
      const scope = original.relatedDecisionId ?? recap.relatedDecisionId;
      const subsequent = runs.filter(run => {
        // A standalone report can match a linked one only when this result
        // names one decision across the project, just as in the identity fold.
        const scoped = scope === run.relatedDecisionId ||
          ((!scope || !run.relatedDecisionId) && scopes.size === 1);
        return scoped && Date.parse(recap.at) < Date.parse(run.at) && original.outcomeRunId !== run.outcomeRunId;
      });
      // The first follow-up in the reporting chat identifies the execution.
      // Without that link, only a single candidate has unambiguous provenance.
      const local = subsequent.find(run => run.sourceId === recap.sourceId && run.sourceType === recap.sourceType);
      const rerun = local ?? (subsequent.length === 1 ? subsequent[0] : undefined);
      if (!rerun) continue;
      const previous = histories.get(rerun.id);
      if (!previous || Date.parse(previous.recap.at) < Date.parse(recap.at)) {
        histories.set(rerun.id, { original, recap, rerun });
      }
    }
  }
  return [...histories.values()].sort((a, b) => Date.parse(b.rerun.at) - Date.parse(a.rerun.at) || a.rerun.id.localeCompare(b.rerun.id));
}
