import type { AgentProgress } from "./agent-progress";

type Result = AgentProgress["memory"][number];

// The server has already checked the project scope, counted execution and report.
// Only group its current snapshot. Plans, teams and manual reviews are not inputs.
export function groupResults(memory: AgentProgress["memory"]) {
  const runs = new Map<string, Result>();
  const conflicts = new Set<string>();
  for (const result of memory) {
    const prior = runs.get(result.sourceId);
    if (prior && (prior.revision !== result.revision || prior.at !== result.at ||
        prior.check !== result.check || prior.passedAssertions !== result.passedAssertions)) {
      conflicts.add(result.sourceId);
    }
    if (!prior || result.reportId.startsWith(result.sourceId + ":")) runs.set(result.sourceId, result);
  }
  const groups = new Map<string, Result[]>();
  const sorted = [...runs.values()].sort((a, b) => b.at.localeCompare(a.at) || a.sourceId.localeCompare(b.sourceId));
  for (const result of sorted) {
    if (conflicts.has(result.sourceId)) continue;
    const group = groups.get(result.check);
    if (group) group.push(result);
    else groups.set(result.check, [result]);
  }
  return [...groups.values()];
}

export const resultHash = (revision: string) => "#verified-results-" + revision;

// Read the present file only when Project Files supports this exact path.
export function checkPreview(check: string) {
  const allowed = check.length <= 240 &&
    /^(?:[a-z0-9_-][a-z0-9._-]*\/)*[a-z0-9_-][a-z0-9._-]*\.(?:ps1|[cm]?js|jsx|tsx?)$/iu.test(check) &&
    !/(?:^|\/)(?:node_modules|build|coverage|dist|out)\//iu.test(check);
  return allowed ? "/files?lookup=exact&file=" + encodeURIComponent(check) : null;
}
