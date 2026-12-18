import "server-only";
import { composerResultHistory, decisionAnswer, decisionChoices, decisionSubject, resultAnswer, resultSubject } from "../../jarvis-chat/components/local-brain-answer";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";
import { checkedPurchaseSource, purchaseCalculation, purchaseDecision, purchaseMethod, purchaseQuestion } from "./brain-route-purchase";
import { fingerprint, intervalAnswer, parseHalfOpenTask, readCheckedIntervalMethod, recordTeacherCheck, type TeacherInput } from "./brain-teacher-method.server";
import { chosenValue } from "./decision-change";
import { outcomeReportId, type RepeatedOutcome } from "./outcome-identity";
import { verifiedSolution } from "./brain-solution-reuse.server";
import { withoutRecalledMemory, type ProjectMemoryEntry } from "./project-learning";
import { readProjectMemoryFeed, withCommittedProjectMemory } from "./project-learning.server";
import { readPublishedRecall } from "./published-recall.server";
import { isStartupEvidenceText } from "./startup-evidence";
import { readVerifiedLessonModel } from "./verified-lesson.server";
import { recallChatGPTProjectEvidence } from "./chatgpt-project-recall.server";
import { recallProjectChoice } from "./project-choice-recall";

type Memory = { entries: readonly ProjectMemoryEntry[]; repeats: readonly RepeatedOutcome[] };
type RouteMemory = { answer: string | null; guidance: string; evidenceKey: string; weakness?: { subject: string; description: string } };

async function currentMemory(): Promise<Memory> {
  if (resolveJarvisCreatorRuntimeIdentity().testSuffix) {
    const feed = await readProjectMemoryFeed();
    return { entries: feed.result, repeats: feed.repeats ?? [] };
  }
  return await readPublishedRecall() ?? withCommittedProjectMemory((entries, repeats) => ({ entries, repeats }), null);
}

function keyFor(scope: string, entries: readonly ProjectMemoryEntry[]) {
  return fingerprint(["brain-route-v1", scope, [...entries].sort((a, b) => a.id.localeCompare(b.id))]);
}

function recall(question: string, { entries, repeats }: Memory): RouteMemory | undefined {
  // A memory lookup embedded in a larger assignment does not complete the assignment.
  if (/[?!.]\s+\S|\b(?:then|and(?:\s+also)?)\s+(?:write|create|implement|change|run|calculate|build|send|fix)\b/iu.test(question)) return;
  const query = question.replace(/^(?:(?:can|could|would) you )?(?:please )?(?:remind|tell|show) (?:me|us) /iu, "")
    .replace(/^what (?:we decided|we agreed) (?:about|on|for) /iu, "what did we decide about ")
    .replace(/^(what(?: is|['’]s) (?:our |the )?(?:(?:current|latest) )?)project decision\b/iu, "$1decision");
  const resultName = resultSubject(query);
  const outcomeSubject = /^what (?:worked|passed|failed)(?: (?:and|or) (?:what )?(?:worked|passed|failed|didn['’]t(?: work)?|did not work))? (?:for|on|with|in) (.+?)[?!.]?$/iu.exec(query)?.[1];
  const subject = decisionSubject(query) ?? outcomeSubject;
  if (resultName === null && subject == null) return;
  let answer: string;
  let records: ProjectMemoryEntry[] = [];
  if (resultName !== null) {
    const history = composerResultHistory(entries, query, resultName, repeats);
    answer = history?.length ? resultAnswer(history) : "Which recorded check do you mean? Give its full name or the decision it belongs to.";
    records = history?.map(row => row.entry) ?? [];
  } else {
    const choices = decisionChoices(entries, query, subject ?? "");
    const owners = new Set(choices.flat().map(entry => entry.id));
    const evidence = entries.filter(entry => owners.has(entry.id) || owners.has(entry.relatedDecisionId ?? ""));
    const ids = new Set(evidence.map(entry => entry.id));
    records = [...evidence, ...repeats.filter(row => ids.has(row.original.id)).map(row => row.repeat)];
    if (choices.length === 1) answer = decisionAnswer(choices[0], evidence, repeats);
    else if (choices.length > 1) answer = "Which current decision do you mean?\n" +
      choices.slice(0, 4).map(([entry]) => entry.text + " [" + entry.id + "]").join("\n");
    else answer = "I couldn’t identify a current decision for that name. Which project decision or fixture do you mean?";
  }
  return { answer, guidance: "", evidenceKey: keyFor("recall", records) };
}

const generic = new Set("a an and for from in of on our the to with project test fixture check use this that current".split(" "));
function names(text: string) {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+(?:[./_-][\p{L}\p{N}]+|[+#]+)*/gu) ?? []).filter(word => !generic.has(word));
}

function namedIn(questionWords: Set<string>, decision: ProjectMemoryEntry) {
  const scope = chosenValue(decision)?.scope;
  if (!scope) return false;
  const terms = names(scope);
  return terms.length >= 2 && terms.every(word => questionWords.has(word));
}

function taskScope(question: string, entries: readonly ProjectMemoryEntry[]) {
  const purchase = purchaseQuestion(question);
  const interval = parseHalfOpenTask(question);
  const domain = purchase ? "reserve-purchase" : interval ? "half-open-interval" : "named-decision";
  const words = new Set(names(question));
  const decisions = entries.filter(entry => entry.kind === "decision");
  const ids = new Set(decisions.filter(entry => namedIn(words, entry) ||
    (purchase && (purchaseDecision(entry) || purchaseQuestion(entry.text))) ||
    (interval !== null && /\b(?:intervals?|bookings?|meetings?|slots?)\b/iu.test(entry.text) && /\b(?:half[- ]open|endpoints?|overlap|inclusive)\b/iu.test(entry.text))
  ).map(entry => entry.id));
  // Follow replacements even if they renamed the subject. Old outcomes cannot verify a new version.
  const successors = new Map<string, string>();
  for (const entry of decisions) {
    if (entry.supersedesDecisionId) successors.set(entry.supersedesDecisionId, entry.id);
    if (entry.supersededByDecisionId) successors.set(entry.id, entry.supersededByDecisionId);
  }
  for (const id of ids) {
    const next = successors.get(id);
    if (next) ids.add(next);
  }
  const active = decisions.filter(entry => ids.has(entry.id) && !successors.has(entry.id));
  const current = new Set(active.map(entry => entry.id));
  const evidence = entries.filter(entry => current.has(entry.id) || current.has(entry.relatedDecisionId ?? ""));
  const candidate = active.length === 1 && !active[0].unresolvedDecisionChange ? active[0] : undefined;
  // A method receipt proves the predicate. A reviewed project convention has its own
  // receipt, which must still match before applying that predicate to this project.
  const unverified = candidate?.verifiedReview &&
    !readVerifiedLessonModel(candidate, candidate.verifiedReview.profileId, { requireReviewDigest: true });
  const evidenceKey = keyFor(unverified ? domain + "/unverified-review" : domain, evidence);
  const decision = unverified ? undefined : candidate;
  const outcomes = evidence.filter(entry => entry.relatedDecisionId === decision?.id);
  // This verifier establishes only ordinary nonempty half-open interval mathematics.
  // A project convention with its own endpoint rules requires a separate check.
  const ordinaryIntervals = decision && namedIn(words, decision) &&
    /^(?:(?:we|i) (?:decided|agreed) to )?use non[- ]?empty half[- ]open intervals for [\p{L}\p{N} -]+[.!]?$/iu.test(decision.text);
  const qualifiedInterval = (!active.length && !ids.size) || ordinaryIntervals ? interval : null;
  return { purchase, decision, outcomes, evidenceKey, interval: qualifiedInterval, active, evidence };
}

/** Reuse the current, locally scoped evidence before judging a past model outcome. */
export async function currentBrainTaskScope(question: string) {
  const text = withoutRecalledMemory(question).trim();
  const { entries } = await currentMemory();
  const { active, evidence, interval, evidenceKey } = taskScope(text, entries);
  const words = new Set(names(text));
  // A second save of the same review and decision with reworded check details
  // must not revive that review's explicitly superseded version.
  const version = (entry: ProjectMemoryEntry) => JSON.stringify([entry.sourceId, entry.text]);
  const retired = new Set(entries.filter(entry => entry.verifiedReview && entry.supersededByDecisionId).map(version));
  return { evidence, interval, evidenceKey, namedDecisions: active.filter(entry => namedIn(words, entry) && !retired.has(version(entry))) };
}

export async function lookupBrainRouteMemory(question: string): Promise<RouteMemory> {
  question = withoutRecalledMemory(question).trim();
  const attributed = recallChatGPTProjectEvidence(question);
  if (attributed) return attributed;
  const memory = await currentMemory();
  const choice = recallProjectChoice(question, memory.entries);
  if (choice) return { answer: choice.answer, guidance: choice.guidance, evidenceKey: keyFor("project-choice", choice.records) };
  const direct = recall(question, memory);
  if (direct) return direct;
  const { purchase, decision, outcomes, evidenceKey, interval } = taskScope(question, memory.entries);
  const local: RouteMemory = { answer: null, guidance: "", evidenceKey };
  if (interval) {
    const checked = readCheckedIntervalMethod(evidenceKey);
    if (checked) return {
      answer: interval.pair ? intervalAnswer(interval.pair, checked.receiptId) : null,
      guidance: checked.guidance, evidenceKey: fingerprint([evidenceKey, checked.guidance])
    };
  }
  if (!decision || !isStartupEvidenceText(decision.text)) return local;
  const failed = outcomes.find(entry => entry.kind === "did-not-work" && !entry.repair);
  if (purchase) {
    const checked = checkedPurchaseSource(decision, outcomes);
    if (checked) {
      const source = "Checked project report [" + outcomeReportId(checked) + "].";
      const answer = purchaseCalculation(question);
      // Keep a requested JSON answer parseable. Its source is also cited in the saved turn's guidance.
      return { ...local, answer: answer && (answer.startsWith("{") ? answer : answer + "\n" + source), guidance: purchaseMethod + " " + source };
    }
  } else {
    const solution = verifiedSolution(question, decision, outcomes, memory.entries);
    if (solution) return { answer: solution.answer, guidance: solution.guidance,
      evidenceKey: fingerprint([evidenceKey, solution.version, solution.guidance]) };
  }
  if (failed && isStartupEvidenceText(failed.text)) return { ...local, weakness: {
    subject: decision.text, description: failed.text + " [" + outcomeReportId(failed) + "]"
  } };
  return local;
}

/** Keep the exact private response at profileId/reviewId. Only a locally verified projection may guide a later task. */
export async function rememberBrainTeacherMethod(input: TeacherInput) {
  const question = withoutRecalledMemory(input.question).trim();
  const { evidenceKey, interval } = taskScope(question, (await currentMemory()).entries);
  if (interval && input.evidenceKey !== evidenceKey) {
    const existing = readCheckedIntervalMethod(evidenceKey);
    if (existing && fingerprint([evidenceKey, existing.guidance]) === input.evidenceKey) {
      return recordTeacherCheck({ ...input, evidenceKey }, evidenceKey, true);
    }
  }
  return recordTeacherCheck(input, evidenceKey, interval !== null);
}
