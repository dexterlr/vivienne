import { isCountedCheckRun, type CountedCheckRun } from "./counted-check-run";
import type { ProjectMemoryEntry } from "./project-learning";
import { failureRepairEvidence } from "./outcome-repair";

export type CountedRunObservation = {
  entry: ProjectMemoryEntry; run: CountedCheckRun; afterFix: boolean; failures?: ProjectMemoryEntry[];
};

/** A report is attributed only when its execution is unambiguous. */
export function entryCountedRun(entry: Partial<ProjectMemoryEntry>): CountedCheckRun | undefined {
  const runs = entry.countedRuns;
  if (entry.kind !== "worked" || entry.sourceType !== "codex-chat" ||
      (entry.sourceLabel !== "Assistant report" && entry.sourceLabel !== "Command result") ||
      !Array.isArray(runs) || runs.length !== 1) return;
  const [run] = runs;
  if (isCountedCheckRun(run) && run.executionId === entry.outcomeRunId) return run;
}

/** Group by the full script path. Two runs with the same count remain independent executions. */
export function countedRunHistories(entries: readonly ProjectMemoryEntry[]): CountedRunObservation[][] {
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const failuresByRun = new Map<string, ProjectMemoryEntry[]>();
  for (const entry of entries) {
    const repair = failureRepairEvidence(entry, byId);
    const run = repair && entryCountedRun(repair.rerun);
    if (!run) continue;
    const failures = failuresByRun.get(run.executionId) ?? [];
    failures.push(entry);
    failuresByRun.set(run.executionId, failures);
  }
  const groups = new Map<string, CountedRunObservation[]>();
  const seen = new Set<string>();
  for (const entry of entries) {
    const run = entryCountedRun(entry);
    if (!run || seen.has(run.executionId)) continue;
    seen.add(run.executionId);
    const history = groups.get(run.check) ?? [];
    const failures = failuresByRun.get(run.executionId);
    history.push({ entry, run, afterFix: !!failures, ...(failures && { failures }) });
    groups.set(run.check, history);
  }
  for (const history of groups.values()) history.sort((a, b) => a.run.at.localeCompare(b.run.at) || a.run.executionId.localeCompare(b.run.executionId));
  return [...groups.values()].sort((a, b) => b.at(-1)!.run.at.localeCompare(a.at(-1)!.run.at) || a[0].run.check.localeCompare(b[0].run.check));
}

export function recentCountedRuns(history: CountedRunObservation[], retellings: readonly ProjectMemoryEntry[] = []): CountedRunObservation[] {
  const latest = history.at(-1)!;
  const previousFix = history.filter(item => item.afterFix && item !== latest).at(-1);
  const selected = new Set(previousFix ? [previousFix, latest] : history.slice(-2));
  // Keep distinct commands visible when a retelling and a real execution share a display minute.
  const minutes = new Set(retellings.map(entry => entry.at.slice(0, 16)));
  for (const item of history.filter(item => minutes.has(item.run.at.slice(0, 16))).slice(-2)) selected.add(item);
  return history.filter(item => selected.has(item));
}

/** A later execution of the same script can show its history without becoming proof of an earlier fix. */
export function countedRepairContexts(entries: readonly ProjectMemoryEntry[]) {
  type Context = { verifiedRun: CountedCheckRun; failures: ProjectMemoryEntry[] };
  const contexts = new Map<string, Context>();
  for (const history of countedRunHistories(entries)) {
    let previous: Context | undefined;
    for (const { run, failures } of history) {
      if (failures) {
        previous = { verifiedRun: run, failures };
        contexts.set(run.executionId, previous);
      } else if (previous && previous.verifiedRun.at < run.at) {
        contexts.set(run.executionId, previous);
      }
    }
  }
  return contexts;
}

export function countedRunText(run: CountedCheckRun) {
  const utc = run.at.slice(0, 19).replace("T", " ") + " UTC";
  const summary = `${utc} · ${run.passedAssertions} ${run.passedAssertions === 1 ? "assertion" : "assertions"} passed · ${run.executionId}`;
  if (!run.passedChecks?.length) return summary;
  // Group by an exact leading phrase. Labels that only mention the phrase later
  // (e.g. a UI marker mentioning a hero title) describe a different assertion.
  const groups = new Map<string, string[]>();
  for (const label of run.passedChecks) {
    const prefix = label.split(/\s+/u, 2).join(" ");
    const group = groups.get(prefix) ?? [];
    group.push(label);
    groups.set(prefix, group);
  }
  const details = [...groups].map(([prefix, labels]) => labels.length === 1 ? labels[0] :
    `${labels.length} checks beginning “${prefix}” (${labels.join(" / ")})`);
  return `${summary} · Recorded checks · ${details.join(" · ")}`;
}

export function countedRunHistoryLines(history: readonly CountedRunObservation[]) {
  return history.map(({ entry, run, afterFix }, index) => {
    const label = afterFix ? "Post-fix rerun" : index > 0 ? "Later execution" : "Execution";
    const report = entry.sourceLabel === "Assistant report"
      ? " · Assistant report recorded at " + entry.at.slice(0, 19).replace("T", " ") + " UTC" : "";
    return `${label} of ${run.check} · ${countedRunText(run)}${report}`;
  });
}
