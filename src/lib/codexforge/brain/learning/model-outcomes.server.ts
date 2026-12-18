import "server-only";
import { profileIdPattern } from "../../chatgpt/expert-review";
import { currentBrainTaskScope } from "./brain-route-memory.server";
import { readIntervalModelOutcomes } from "./brain-teacher-method.server";
import { chosenValue } from "./decision-change";
import { readVerifiedLessonModel } from "./verified-lesson.server";

export type BrainModelOutcome = { model: string; passed: number; failed: number };

// “Gloss paper smeared” can be an observation about an alternative that the teacher
// advised against. Only credit observations about the reviewed answer or its recommendation.
function aboutReview(text: string, model: string) {
  const line = text.trim().toLowerCase().replaceAll("’", "'");
  if (/\b(?:but|whereas|instead of|rather than|unlike|as opposed to)\b/u.test(line)) return false;
  const subject = line.replace(/^(?:(?:i|we) (?:confirmed|found|verified|checked|observed) (?:that )?)?(?:using |applying |following )?(?:the |this |that |our )?/u, "");
  return /^(?:(?:teacher|reviewer|expert|model|chatgpt)(?:'s\s| (?:correctly |incorrectly )?(?:passed|failed|missed|preserved|lost|found|identified|handled|returned|produced|skipped|suggested|ignored)\b)|(?:recommended|suggested|reviewed|proposed)\s|(?:its|their) (?:recommendation|answer|advice|method|response|suggestion)\b|recommendation\b)/u.test(subject) ||
    subject.startsWith(model.toLowerCase() + " ") || subject.startsWith(model.toLowerCase() + "'s ");
}

/** Local ranking evidence only. The account's raw question, responses and check references
 * never leave this reader. Each completed receipt can contribute once on each observed side. */
export async function readBrainModelOutcomes(question: string, profileId: string): Promise<BrainModelOutcome[]> {
  if (typeof profileId !== "string" || !profileIdPattern.test(profileId)) return [];
  const { namedDecisions, evidence, interval, evidenceKey } = await currentBrainTaskScope(question);
  const receipts = new Map<string, { model: string; passed: boolean; failed: boolean }>();
  function observe(id: string, model: string, passed: boolean) {
    const result = receipts.get(id) ?? { model, passed: false, failed: false };
    if (result.model !== model) throw new Error("Model identity changed during the read.");
    if (passed) result.passed = true;
    else result.failed = true;
    receipts.set(id, result);
  }
  if (interval) for (const check of readIntervalModelOutcomes(evidenceKey, profileId)) {
    observe(check.receiptId, check.model, check.passed);
  }
  // Named decisions can compete for the same generic phrase. Never pool separate fixtures.
  const candidates = namedDecisions.filter(entry => !entry.verifiedReview || entry.verifiedReview.profileId === profileId);
  const scopes = new Set(candidates.map(entry => chosenValue(entry)?.scope?.toLowerCase()));
  if (scopes.size === 1 && !candidates.some(entry => entry.unresolvedDecisionChange)) {
    for (const entry of candidates) {
      const source = entry.verifiedReview;
      if (!source || source.profileId !== profileId) continue;
      const model = readVerifiedLessonModel(entry, profileId);
      if (!model) continue;
      for (const report of evidence) {
        if (report.kind === "decision" || report.relatedDecisionId !== entry.id || report.repair ||
            report.verifiedReview?.reviewId !== source.reviewId || report.verifiedReview.profileId !== profileId ||
            !aboutReview(report.text, model)) continue;
        observe(profileId + "/" + source.reviewId, model, report.kind === "worked");
      }
    }
  }
  const models = new Map<string, BrainModelOutcome>();
  for (const result of receipts.values()) {
    const row = models.get(result.model) ?? { model: result.model, passed: 0, failed: 0 };
    row.passed += Number(result.passed);
    row.failed += Number(result.failed);
    models.set(result.model, row);
  }
  return [...models.values()].sort((a, b) => a.model.localeCompare(b.model));
}
