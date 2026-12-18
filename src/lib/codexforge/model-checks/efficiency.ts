import type { EfficiencyReport } from "./efficiency.server";
import { cases, models, totalTokens, type DisplayObservation } from "./samples";

type Reply = NonNullable<EfficiencyReport["rows"]>[number];

export function tokenCount(pair: Reply["local"]) {
  if (pair.input === null || pair.output === null) return null;
  const sum = pair.input + pair.output;
  return Number.isSafeInteger(sum) ? sum : null;
}

export function usageSummary(rows: readonly Reply[]) {
  const counts = new Map<string, number>();
  let local = 0, outside = 0, localMissing = 0, outsideMissing = 0, fullyMeasured = 0, memory = 0, potential = 0;
  for (const row of rows) {
    const localCount = tokenCount(row.local);
    const externalCount = tokenCount(row.outside);
    local += localCount ?? 0;
    outside += externalCount ?? 0;
    if (localCount === null) localMissing++;
    if (externalCount === null) outsideMissing++;
    if (localCount !== null && externalCount !== null) fullyMeasured++;
    if (row.memory) memory++;
    if (row.potential) potential++;
    counts.set(row.source, (counts.get(row.source) ?? 0) + 1);
  }
  const sources = [...counts].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { local, outside, localMissing, outsideMissing, fullyMeasured, memory, potential, sources };
}

// Only compare completed runs with exact model identities, the same immutable task set
// and a correct answer on every task. Never scale a synthetic batch to unrelated chats.
export function verifiedComparisons(rows: DisplayObservation[]) {
  const local = rows[0];
  const passed = (row: DisplayObservation) => row.reportedModel === row.model &&
    row.checks?.length === cases.length && row.checks.every(ok => ok === true);
  if (!local || local.model !== models[0] || !passed(local)) return [];
  return rows.slice(1).filter(row => row.model !== local.model && row.batch === local.batch &&
    row.version === local.version && passed(row)).map(row => ({
      model: row.model, tokens: totalTokens(row),
      timeDifferenceMs: row.elapsedMs === null || local.elapsedMs === null ? null : row.elapsedMs - local.elapsedMs,
    }));
}

export function estimatePence(elapsedMs: number, watts: number, pencePerKwh: number) {
  if (![elapsedMs, watts, pencePerKwh].every(n => Number.isFinite(n) && n > 0)) return null;
  const pence = elapsedMs / 3_600_000 * watts / 1000 * pencePerKwh;
  return Number.isFinite(pence) ? pence : null;
}
