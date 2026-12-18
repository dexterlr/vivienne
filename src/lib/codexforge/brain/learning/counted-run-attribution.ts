import { historicalOutcome, repeatsSavedReport } from "./chat-outcome-run";
import { isCountedCheckRun, type CountedCheckRun } from "./counted-check-run";
import type { ProjectMemoryEntry } from "./project-learning";

const generic = new Set("the a our this that all full local project smoke codexforge test tests suite suites check checks spec script styling rerun retest".split(" "));

function subjectWords(name: string) {
  return (name.replace(/([a-z])([A-Z])/gu, "$1 $2").toLowerCase().match(/[a-z][a-z0-9]*/gu) ?? [])
    .filter(word => !generic.has(word));
}

function matchReport(entry: ProjectMemoryEntry, run: CountedCheckRun) {
  if (entry.kind !== "worked" || entry.sourceLabel !== "Assistant report" ||
      historicalOutcome(entry.text) || repeatsSavedReport(entry.text)) return 0;
  // An existing, different command receipt belongs to another execution. A report ID, used for a
  // self-reported rerun, can be upgraded when the actual command becomes available later.
  if (entry.outcomeRunId && entry.outcomeRunId !== run.executionId &&
      !entry.id.includes(":assistant:" + entry.outcomeRunId + ":")) return 0;
  const counts = [...entry.text.matchAll(/\b(\d[\d,]*)\s+(?:passing\s+)?assertions?\b/giu)];
  if (counts.some(m => Number(m[1].replaceAll(",", "")) !== run.passedAssertions)) return 0;
  if (/\b(?:failed|not all|did not pass|\d+\s+(?:out\s+)?of\s+\d+)\b/iu.test(entry.text)) return 0;
  if (entry.outcomeRunId === run.executionId && /\bexit(?:ed with)? (?:code|status) 0\b/iu.test(entry.text)) return 4;
  if (!/\b(?:passed|succeeded|passes)\b/iu.test(entry.text)) return 0;
  const times = [...entry.text.matchAll(/\b([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\s+UTC\b/giu)];
  if (times.some(time => !run.at.slice(11).startsWith(time[0].split(/\s/u, 1)[0]))) return 0;
  if (entry.outcomeRunId === run.executionId) return 4;
  // Use the report's check name or its captured section heading. A matching number alone can
  // equally well describe another suite. Named reports about multiple suites stay unassigned.
  const name = entry.text.split(/(?:\.\s|\s+(?:passed|succeeded|passes)\b)/iu, 1)[0];
  if (/[,;]|\band\b/iu.test(name)) return 0;
  const words = subjectWords(name.replace(/\b(?:at\s+)?\d\d:\d\d(?::\d\d)?\s+UTC\b/giu, "").trim());
  const suite = subjectWords(run.check.split("/").at(-1)!.replace(/\.[^.]+$/u, ""));
  if (!words.length || !words.every(word => suite.includes(word)) || (words.length === 1 && suite.length !== 1)) return 0;
  return counts.length ? 3 : 2;
}

/** The caller supplies completed executions from this final answer's verified owning turn only. */
export function attachCountedRuns(entries: ProjectMemoryEntry[], input: readonly CountedCheckRun[], owner: string, at: string) {
  const runs = new Map(input.filter(run => isCountedCheckRun(run) && Date.parse(run.at) <= Date.parse(at))
    .map(run => [run.executionId, run]));
  const candidates = new Map<string, { entry: ProjectMemoryEntry; score: number }[]>();
  for (const entry of entries) {
    const possible = [...runs.values()].map(run => ({ run, score: matchReport(entry, run) })).filter(m => m.score > 0);
    if (possible.length !== 1) continue;
    const { run, score } = possible[0];
    const group = candidates.get(run.executionId) ?? [];
    group.push({ entry, score });
    candidates.set(run.executionId, group);
  }
  const matched = new Map<string, CountedCheckRun>();
  const independent: ProjectMemoryEntry[] = [];
  for (const run of runs.values()) {
    const group = (candidates.get(run.executionId) ?? []).sort((a, b) => b.score - a.score);
    if (group.length && group[0].score !== group[1]?.score) {
      matched.set(group[0].entry.id, run);
    } else {
      // Preserve what the runner measured even if the assistant omitted the check, misstated
      // its count, or described two executions of the same suite in indistinguishable terms.
      independent.push({
        id: "codex-chat:" + owner + ":command:" + run.executionId + ":0",
        sourceType: "codex-chat", sourceId: owner, sourceLabel: "Command result",
        kind: "worked", at: run.at, relatedDecisionId: null, outcomeRunId: run.executionId, countedRuns: [run],
        text: run.check + " passed " + run.passedAssertions + (run.passedAssertions === 1 ? " assertion." : " assertions."),
      });
    }
  }
  return [...entries.map(entry => {
    const run = matched.get(entry.id);
    return run ? { ...entry, outcomeRunId: run.executionId, countedRuns: [run] } : entry;
  }), ...independent];
}
