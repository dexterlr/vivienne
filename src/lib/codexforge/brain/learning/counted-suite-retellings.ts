import { isCountedCheckRun } from "./counted-check-run";
import { savedResultRetellingClaim } from "./chat-outcome-run";
import type { RepeatedOutcome } from "./outcome-identity";
import type { ProjectMemoryEntry } from "./project-learning";
import { isStartupEvidenceText } from "./startup-evidence";

export function isChatRetelling(entry: ProjectMemoryEntry) {
  return entry.sourceType === "codex-chat" && entry.kind !== "decision" && !entry.outcomeRunId &&
    (entry.sourceLabel === "Chat retelling" ||
      (entry.sourceLabel === "Assistant report" && !!savedResultRetellingClaim(entry.text)));
}

export function countedSuiteWords(check: string) {
  const name = check.split("/").at(-1)!.replace(/\.[^.]+$/u, "");
  return name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word =>
    word && !/^(?:codexforge|smokes?|tests?|checks?|suites?|local|project|review)$/u.test(word));
}

/** Index a paraphrased confirmation by the suite it names. Its wording need not identify an individual run. */
export function countedSuiteRepeats(entries: readonly ProjectMemoryEntry[], retellings: readonly ProjectMemoryEntry[]): RepeatedOutcome[] {
  if (!retellings.length) return [];
  const suites = new Map<string, { subject: string; original: ProjectMemoryEntry }>();
  for (const entry of entries) {
    const run = entry.countedRuns?.[0];
    if (!run || entry.sourceType !== "codex-chat" || entry.kind !== "worked" ||
        !isCountedCheckRun(run) || run.executionId !== entry.outcomeRunId) continue;
    const subject = countedSuiteWords(run.check).join(" ");
    if (!subject) continue;
    const existing = suites.get(run.check);
    if (!existing || entry.at < existing.original.at) suites.set(run.check, { subject, original: entry });
  }
  const pairs: RepeatedOutcome[] = [];
  for (const repeat of retellings) {
    if (repeat.kind !== "worked" || !isStartupEvidenceText(repeat.text)) continue;
    const words = " " + (repeat.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ") + " ";
    const named = [...suites.values()].filter(suite =>
      suite.original.at <= repeat.at && words.includes(" " + suite.subject + " "));
    for (const suite of named) {
      // A common basename in two directories cannot identify either script.
      if (named.some(other => other !== suite && other.subject === suite.subject)) continue;
      pairs.push({ original: suite.original, repeat });
    }
  }
  return pairs;
}

export function suiteRetellings(check: string, repeats: readonly RepeatedOutcome[]): ProjectMemoryEntry[] {
  const reports = new Map<string, ProjectMemoryEntry>();
  for (const { original, repeat } of repeats) {
    if (original.countedRuns?.[0]?.check !== check || !isChatRetelling(repeat)) continue;
    // Old archives can hold the same clause as an assistant outcome as well as a corrected retelling.
    const key = JSON.stringify([repeat.sourceId, repeat.at, repeat.text]);
    reports.set(key, repeat);
  }
  return [...reports.values()].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

export function suiteRetellingLine(entry: ProjectMemoryEntry) {
  const utc = entry.at.slice(0, 19).replace("T", " ") + " UTC";
  return `Chat retelling about this suite · ${utc} · 0 additional executions · ${JSON.stringify(entry.text)} · ${entry.id}`;
}
