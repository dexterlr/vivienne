import "server-only";
import { historicalOutcome, repeatsSavedReport } from "./chat-outcome-run";
import { isCountedCheckRun, type CountedCheckRun } from "./counted-check-run";
import { chosenValue } from "./decision-change";
import { outcomeReportId } from "./outcome-identity";
import type { ProjectMemoryEntry } from "./project-learning";
import { effectKey, phrase, solutionIntent } from "./solution-intent";
import { isStartupEvidenceText } from "./startup-evidence";
import { readVerifiedLessonReview, readVerifiedLessons } from "./verified-lesson.server";

function affirmative(text: string) {
  return isStartupEvidenceText(text) && !historicalOutcome(text) && !repeatsSavedReport(text) &&
    !/\b(?:in|from|for) (?:a |an |the |our )?(?:another|other|unrelated|different) (?:project|workspace|fixture)\b/iu.test(text) &&
    !/\b(?:not|never|except|unless|only if|without|no longer|might|instead|rather than|but|failed|copied|quoted from|retold|recap)\b|n['’]t\b/iu.test(text);
}

type Proof = { attribution: string; citations: string[]; observed: string; version: string | CountedCheckRun;
  effect: string; rerunReportId?: string };

function gptProof(decision: ProjectMemoryEntry, outcomes: readonly ProjectMemoryEntry[], subject: string, value: string, effect: string): Proof | undefined {
  const source = decision.verifiedReview;
  if (!source || decision.sourceType !== "brain-review" || outcomes.some(row => row.kind === "did-not-work")) return;
  // taskScope has already validated the current receipt digest. Bind the selected
  // projection back to the operator's immutable lesson as well as the actual advice.
  const receiptLessons = readVerifiedLessons().filter(row => row.sourceId === decision.sourceId);
  const saved = receiptLessons.filter(row => row.id === decision.id || row.relatedDecisionId === decision.id);
  const original = saved.find(row => row.id === decision.id);
  const worked = saved.find(row => row.id === decision.id + ":worked");
  if (!original || original.text !== decision.text || original.sourceId !== decision.sourceId ||
      !worked || saved.some(row => row.kind === "did-not-work") || !affirmative(worked.text) ||
      !outcomes.some(row => row.id === worked.id && row.text === worked.text && row.sourceId === original.sourceId)) return;
  const review = readVerifiedLessonReview(decision, source.profileId, { requireReviewDigest: true });
  if (!review || !isStartupEvidenceText(review.model)) return;
  // Accept a compact method and optional corroborating check. An unbounded or
  // conditional explanation may qualify the recommendation in ways the lesson omitted.
  const [recommendation, check, ...extra] = review.text.trim().split(/\r?\n/u);
  if (extra.length || (check !== undefined && (!/^check:\s*/iu.test(check) ||
      phrase(check.replace(/^check:\s*/iu, "")) !== phrase(worked.text)))) return;
  const method = phrase(recommendation.replace(/^method:\s*/iu, ""));
  if (method !== phrase(decision.text) && (method !== "use " + value ||
      receiptLessons.some(row => row.kind === "decision" && phrase(row.text) !== phrase(decision.text)))) return;
  const observed = /^(?:reviewed|suggested|recommended) (.+?) (preserved|passed|handled|produced|returned|retained|kept|restored|rejected|normalized) (.+)$/u.exec(phrase(worked.text));
  const refersTo = new Set(["method", "solution", "approach", "answer", phrase(value), phrase(value).split(" ").at(-1), subject,
    subject.split(" ").slice(1).join(" ")]);
  if (!observed || !refersTo.has(observed[1])) return;
  const checkedEffect = effectKey(observed[2], observed[3]);
  if (effect && checkedEffect !== effect) return;
  return { attribution: "Operator-checked ChatGPT review (" + review.model + ")", citations: [original.sourceId],
    observed: worked.text, version: original.id, effect: checkedEffect };
}

function observedMethod(operation: string) {
  const match = /^(preserves|retains|keeps|restores|rejects|returns|normalizes) (.+) (?:using|with) (.+)$/u.exec(operation);
  return match ? { effect: effectKey(match[1], match[2]), value: phrase(match[3]) } : null;
}

type Assertion = { run: CountedCheckRun; report: ProjectMemoryEntry; label: string; operation: string; behavior: ReturnType<typeof observedMethod> };

function sameRun(a: CountedCheckRun, b: CountedCheckRun) {
  return a.threadId === b.threadId && a.turnId === b.turnId && a.at === b.at && a.check === b.check &&
    a.passedAssertions === b.passedAssertions && (a.passedChecks?.length ?? 0) === (b.passedChecks?.length ?? 0) &&
    (a.passedChecks ?? []).every(label => b.passedChecks?.includes(label));
}

function checkedAssertions(decision: ProjectMemoryEntry, entries: readonly ProjectMemoryEntry[], subject: string) {
  const assertions: Assertion[] = [];
  const runs = new Map<string, CountedCheckRun>();
  const conflicts = new Set<string>();
  for (const report of entries) {
    if (report.sourceType !== "codex-chat" || report.kind !== "worked" ||
        !["Assistant report", "Command result"].includes(report.sourceLabel) ||
        (report.relatedDecisionId && report.relatedDecisionId !== decision.id)) continue;
    // A checked command may come from a later chat in the same project. Its actual
    // named assertion must still establish this decision, even for an explicit note link.
    const run = report.countedRuns?.[0];
    if (!isCountedCheckRun(run) || run.threadId !== report.sourceId || run.executionId !== report.outcomeRunId || run.at < decision.at ||
        !affirmative(report.text) || !run.passedAssertions) continue;
    const previous = runs.get(run.executionId);
    if (previous && !sameRun(run, previous)) conflicts.add(run.executionId);
    runs.set(run.executionId, run);
    for (const label of run.passedChecks ?? []) {
      const line = phrase(label);
      if (!line.startsWith(subject + " ")) continue;
      const operation = line.slice(subject.length + 1);
      assertions.push({ report, run, label, operation, behavior: observedMethod(operation) });
    }
  }
  if (assertions.some(check => conflicts.has(check.run.executionId))) return;
  return assertions;
}

function codexProof(decision: ProjectMemoryEntry, assertions: readonly Assertion[], value: string, effect: string): Proof | undefined {
  const operatorChoice = decision.sourceType === "codex-chat" && decision.sourceLabel === "User message";
  const reviewedCorrection = decision.sourceType === "brain-review" && decision.supersedesDecisionId && decision.sourceLabel === "Brain review";
  if (!operatorChoice && !reviewedCorrection && decision.sourceType !== "project-note") return;
  let selected: Proof | undefined;
  let latest = "";
  for (const { report, run, label, operation, behavior } of assertions) {
    if (!affirmative(label) || (decision.sourceType === "project-note" && !decision.workedReportIds?.includes(report.id))) continue;
    const provesChoice = !effect && operation.startsWith("uses ") && phrase(operation.slice(5)) === value;
    const provesBehavior = behavior?.value === value && (!effect || effect === behavior.effect);
    if ((!provesChoice && !provesBehavior) || run.at < latest) continue;
    latest = run.at;
    selected = { attribution: "Codex command", citations: [outcomeReportId(report), run.executionId],
      observed: label, version: run, effect: behavior?.effect ?? "", rerunReportId: report.id };
  }
  return selected;
}

function contradicts({ operation, behavior }: Assertion, value: string, effects: ReadonlySet<string>, general: boolean) {
  if (operation.startsWith("uses ")) return phrase(operation.slice(5)) !== value;
  const stopped = /^(?:no longer uses|(?:does|did)(?: not|n't) use|never uses) (.+)$/u.exec(operation);
  if (stopped) return phrase(stopped[1]) === value;
  if (behavior) return behavior.value !== value && (general || effects.has(behavior.effect));
  const method = /^(.+) (?:using|with) (.+)$/u.exec(operation);
  if (method && phrase(method[2]) !== value) return false;
  const outcome = method?.[1] ?? operation;
  const negated = /^(?:no longer|(?:does|did)(?: not|n't)|never) (\w+) (.+)$/u.exec(outcome);
  if (negated) return effects.has(effectKey(negated[1], negated[2]));
  const opposite = /^(?:drops|loses|discards) (.+)$/u.exec(outcome);
  return !!opposite && effects.has(effectKey("preserve", opposite[1]));
}

/** The caller supplies the single current decision resolved in this project's Brain store. */
export function verifiedSolution(question: string, decision: ProjectMemoryEntry, outcomes: readonly ProjectMemoryEntry[],
  entries: readonly ProjectMemoryEntry[]) {
  const request = solutionIntent(question);
  const choice = chosenValue(decision);
  if (!request || !choice?.scope || request.subject !== phrase(choice.scope) ||
      !affirmative(decision.text) || !/^(?:(?:we|I) (?:decided|agreed) to )?use\s/iu.test(decision.text) ||
      entries.some(entry => entry.id !== decision.id && entry.supersededByDecisionId &&
        entry.sourceId === decision.sourceId && entry.text === decision.text)) return;
  const fromReview = !!decision.verifiedReview;
  if (request.source && request.source !== (fromReview ? "ChatGPT" : "Codex")) return;
  const assertions = checkedAssertions(decision, entries, request.subject);
  if (!assertions) return;
  const value = phrase(choice.value);
  const proof = fromReview ? gptProof(decision, outcomes, request.subject, choice.value.toLowerCase(), request.effect) :
    codexProof(decision, assertions, value, request.effect);
  if (!proof) return;
  const supported = new Set<string>();
  if (proof.effect) supported.add(proof.effect);
  if (!request.effect) {
    for (const { behavior } of assertions) if (behavior?.value === value) supported.add(behavior.effect);
  }
  if (assertions.some(check => contradicts(check, value, supported, !request.effect))) return;
  const run = typeof proof.version === "string" ? null : proof.version;
  // A later standalone failure may name the subject in a heading. Match its complete
  // name even before punctuation, without treating adjacent identifier characters as a boundary.
  const escaped = request.subject.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const named = new RegExp("(?:^|[^\\p{L}\\p{N}_+#/-])" + escaped + "(?=$|[^\\p{L}\\p{N}_+#/-])", "iu");
  const failures = entries.filter(entry => entry.kind === "did-not-work" && (entry.relatedDecisionId === decision.id ||
    (!entry.relatedDecisionId && entry.at >= decision.at && named.test(entry.text))));
  if (failures.some(entry => !run || !entry.repair || entry.repair.rerunId !== proof.rerunReportId || entry.at > run.at)) return;
  const guidance = decision.text + " [" + decision.id + "]\n" + proof.attribution + " · " + proof.observed + " " +
    proof.citations.map(id => "[" + id + "]").join(" ");
  return { answer: request.direct ? guidance : null, guidance, version: proof.version };
}
