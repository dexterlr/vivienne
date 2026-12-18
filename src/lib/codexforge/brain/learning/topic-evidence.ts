import { sameOutcomeStatement } from "./decision-outcome-summary";
import { reportsAppliedFix } from "./outcome-repair";
import type { SimilarWorkReminder } from "./similar-work";

type Outcome = SimilarWorkReminder["outcomes"][number];

// Preserve distinct observations in relevance order. The shared display budget
// is applied after both decisions and their source labels have been assembled.
function versionEvidence(primary: SimilarWorkReminder): Outcome[] {
  const selected: Outcome[] = [];
  for (const report of primary.outcomes) {
    if (!selected.some(other => other.decision.id === report.decision.id && other.entry.kind === report.entry.kind &&
      sameOutcomeStatement(other.entry, report.entry))) {
      selected.push(report);
    }
  }
  return selected;
}

/**
 * Add evidence from one other record for this topic. Its decision stays attached
 * to the report so a reader can distinguish related work from this decision's history.
 */
export function withTopicEvidence(primary: SimilarWorkReminder, candidates: readonly SimilarWorkReminder[]): SimilarWorkReminder {
  if (primary.decision.kind !== "decision") return primary;
  const outcomes = versionEvidence(primary);
  const covered = new Set(outcomes.filter(report => report.decision.id === primary.decision.id)
    .map(report => report.entry.kind));

  let best: SimilarWorkReminder["outcomes"] = [];
  let bestScore = 0;
  for (const candidate of candidates) {
    if (candidate.decision.id === primary.decision.id) continue;
    // Other records' ancestors describe still other decisions. Only consider
    // their own observations, retaining a failure and its fix together.
    const direct = candidate.outcomes.filter(report => report.decision.id === candidate.decision.id && !report.related &&
      !outcomes.some(other => sameOutcomeStatement(other.entry, report.entry)));
    const kinds = new Set(direct.map(report => report.entry.kind));
    const added = [...kinds].filter(kind => !covered.has(kind)).length;
    const appliedFix = direct.find(report => report.entry.kind === "worked" && reportsAppliedFix(report.entry.text));
    const failure = direct.find(report => report.entry.kind === "did-not-work");
    const pair = appliedFix && failure ? [failure, appliedFix] : undefined;
    // A separately documented failure and applied fix can explain a check even
    // if the primary decision already has both a success and a failure.
    if (!added && !pair) continue;
    const score = added * 4 + Number(!!pair) * 3 + Number(candidate.decision.kind === "decision") * 2 + Number(kinds.size > 1);
    if (score > bestScore) {
      bestScore = score;
      best = pair ?? direct.slice(0, 2);
    }
  }
  return { ...primary, outcomes: [...outcomes, ...best.map(report => ({ ...report, related: true as const }))] };
}
