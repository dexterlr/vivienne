import type { ProjectMemoryEntry } from "./project-learning";
import { distinctProjectOutcomes, outcomeClauseId, outcomeReportId } from "./outcome-identity";
export { outcomeReportId } from "./outcome-identity";

export type DecisionOutcomeSummary = {
  status: "untried" | "worked" | "did-not-work" | "mixed";
  worked: number;
  didNotWork: number;
  sourceReports: number;
  latestWorked: ProjectMemoryEntry | null;
  latestDidNotWork: ProjectMemoryEntry | null;
};

export function formatDecisionOutcomeCounts({ worked, didNotWork, sourceReports }: Pick<DecisionOutcomeSummary, "worked" | "didNotWork" | "sourceReports">) {
  const checks = [];
  if (worked) checks.push(`${worked} passing ${worked === 1 ? "check" : "checks"}`);
  if (didNotWork) checks.push(`${didNotWork} failing ${didNotWork === 1 ? "check" : "checks"}`);
  return `${checks.join(" and ") || "0 checks"} from ${sourceReports} ${sourceReports === 1 ? "report" : "reports"}`;
}

function normalizedText(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase().replace(/[.!?]+$/u, "");
}

// A message can report distinct checks in separate clauses. Edits to one clause and
// later repetitions of its text should not consume another slot in a briefing.
export function sameOutcomeStatement(a: ProjectMemoryEntry, b: ProjectMemoryEntry) {
  return outcomeClauseId(a) === outcomeClauseId(b) || normalizedText(a.text) === normalizedText(b.text);
}

/** Keep adjacent contrary statements from one chat report together when selecting lessons to quote. */
export function adjacentContraryOutcomes(a: ProjectMemoryEntry, b: ProjectMemoryEntry) {
  if (a.kind === b.kind || a.kind === "decision" || b.kind === "decision" ||
      a.sourceType !== b.sourceType || a.sourceId !== b.sourceId || a.relatedDecisionId !== b.relatedDecisionId ||
      outcomeReportId(a) !== outcomeReportId(b)) return false;
  const left = /:(\d+)$/u.exec(outcomeClauseId(a)), right = /:(\d+)$/u.exec(outcomeClauseId(b));
  return !!left && !!right && Math.abs(Number(left[1]) - Number(right[1])) === 1;
}

function latest(previous: ProjectMemoryEntry | null, entry: ProjectMemoryEntry) {
  if (!previous) return entry;
  const delta = Date.parse(entry.at) - Date.parse(previous.at);
  return delta > 0 || (delta === 0 && entry.id > previous.id) ? entry : previous;
}

export function summarizeDecisionOutcomes(entries: readonly ProjectMemoryEntry[], includeEarlier = false): Map<string, DecisionOutcomeSummary> {
  const summaries = new Map<string, DecisionOutcomeSummary>();
  const inactive = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== "decision") continue;
    if (!includeEarlier && entry.supersedesDecisionId) inactive.add(entry.supersedesDecisionId);
    if ((!includeEarlier && entry.supersededByDecisionId) || entry.unresolvedDecisionChange) {
      inactive.add(entry.id);
    } else {
      summaries.set(entry.id, { status: "untried", worked: 0, didNotWork: 0, sourceReports: 0, latestWorked: null, latestDidNotWork: null });
    }
  }
  for (const id of inactive) summaries.delete(id);

  const clauses = new Set<string>();
  const reports = new Set<string>();
  for (const entry of distinctProjectOutcomes(entries)) {
    if (!entry.relatedDecisionId || entry.kind === "decision") continue;
    const summary = summaries.get(entry.relatedDecisionId);
    if (!summary) continue;
    // Duplicate reports of the same check have been resolved. One trial can still
    // have several distinct checks, each with its own possibly edited source clause.
    const key = entry.relatedDecisionId + "\0" + entry.kind + "\0" + outcomeClauseId(entry);
    const firstClause = !clauses.has(key);
    clauses.add(key);
    // A message can contribute both kinds of outcome and still be one source report.
    const reportKey = entry.relatedDecisionId + "\0" + outcomeReportId(entry);
    if (!reports.has(reportKey)) {
      reports.add(reportKey);
      summary.sourceReports++;
    }
    if (entry.kind === "worked") {
      if (firstClause) summary.worked++;
      summary.latestWorked = latest(summary.latestWorked, entry);
    } else {
      if (firstClause) summary.didNotWork++;
      summary.latestDidNotWork = latest(summary.latestDidNotWork, entry);
    }
    summary.status = summary.worked && summary.didNotWork ? "mixed" : entry.kind;
  }
  return summaries;
}
