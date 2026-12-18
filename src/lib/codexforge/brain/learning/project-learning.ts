import type { JarvisChatConversation } from "../../jarvis-chat/jarvis-chat-types";
import { containsPrivateAlphaSecretLikeContent } from "../../private-alpha/private-alpha-validation";
import { chosenValue, isCorrectionCue, isPlanningRestriction, parseDecisionChange, plannedTestScope,
  replacementDecisionText, resolveDecisionChangeTarget } from "./decision-change";
import { chatTableLines } from "./chat-table-lines";
import type { CountedCheckRun } from "./counted-check-run";
import { attachCountedRuns } from "./counted-run-attribution";
import { citedFixOrdinal, referencedFixRun, reportsAppliedFix } from "./outcome-repair";
import { captureFailedAssertions, captureRepairSections } from "./chat-repair-sections";
import { checkForExitReport, citesProjectNote, historicalOutcome, isExitReportSubject, matchingCheckRun, repeatsSavedReport, reportsRerun, savedResultRetellingClaim, type ChatCheckRun } from "./chat-outcome-run";
import { isStartupEvidenceText } from "./startup-evidence";
import { canCaptureProjectPreference, isDirectPreferenceTurn, isPreferenceStatement, pastedProjectPreference, projectPreference } from "./project-preference";
import { beforeFollowUpRequest, isChatRecallQuestion, isChatTurnInstruction, isOutcomeRecallOnlyTurn, verifiesSavedResults } from "./chat-capture-intent";

export type ProjectMemoryEntry = Readonly<{
  id: string;
  kind: "decision" | "worked" | "did-not-work";
  text: string;
  at: string;
  sourceLabel: string;
  sourceId: string;
  sourceType: "jarvis" | "creator" | "project-note" | "codex-chat" | "brain-review";
  relatedDecisionId: string | null;
  /** Operator-verified expert review and the named evidence for this lesson. */
  verifiedReview?: Readonly<{ profileId: string; reviewId: string; evidence: string }>;
  /** Existing reports explicitly cited by a reviewed project-note decision. */
  workedReportIds?: readonly string[];
  /** An exact failure and named, measured rerun cited by a project-note fix. */
  repairCitation?: Readonly<{ failureId: string; executionId: string; passedCheck: string }>;
  supersedesDecisionId?: string;
  supersededByDecisionId?: string;
  /** Verbatim evidence from the linked chat turns, derived when reading a saved execution decision. */
  planningRevision?: Readonly<{ restriction: string; request: string }>;
  changeContextId?: string;
  /** The operator's preceding sentence when a correction cue and the commitment were split. */
  changeCue?: string;
  outcomeRunId?: string;
  /** Check name from the verified execution when an exit-code report omits it. */
  outcomeRunSubject?: string;
  countedRuns?: readonly CountedCheckRun[];
  unresolvedDecisionChange?: true;
  /** Derived from attributed chat reports. A combined fix and rerun can share one report. */
  repair?: Readonly<{ fixId: string; rerunId: string }>;
  /** A check named in a collective report retains a citation to that verbatim source. */
  originalFailureId?: string;
}>;

type Kind = ProjectMemoryEntry["kind"];

export type CodexLearningMessage = Readonly<{
  id: string;
  turnId: string;
  role: "user" | "assistant";
  origin?: "delegated-task";
  checkRuns?: readonly ChatCheckRun[];
  countedRuns?: readonly CountedCheckRun[];
  at: string;
  text: string;
}>;

export type CodexHistoryRecord = CodexLearningMessage | Readonly<{
  role: "command";
  id: string;
  turnId: string;
  at: string;
  run: CountedCheckRun;
}>;

// Use complete, attributable statements. Truncating a clause could remove a qualification.
const MAX_STATEMENT = 480;
const RECALL_LIMIT = 12;
const STOP_WORDS = new Set((
  "a an and are as at be because been but by do does doesn't did didn't for from had has have how " +
  "i in into is it its me my not of on or our so than that the their them then these they this " +
  "those to us was we were what when which why will with would you your " +
  "about any can tell show remember recall previous earlier related before again please " +
  "approach change decision decisions decide decided choose chose agreed use using " +
  "outcome outcomes result results work works worked failed failure passed fix fixed"
).split(/\s+/u));

function terms(text: string): Set<string> {
  return new Set((text.toLowerCase().replaceAll("’", "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [])
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word)));
}

function overlap(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  let count = 0;
  for (const word of left) if (right.has(word)) count++;
  return count;
}

const GENERATED_CONTEXT = /^(?:Use these memories as context for the next response\.|Use this Brain recall before file work\.|Selected Brain recall context for this chat:|Evidence-Grounded Chat Context)$/iu;
const firstPersonCheck = /^(?:i|we) (?:(?:independently|separately|also|just|then|actually|personally) )*(?:ran|re-?ran|tested|retested|checked|verified|executed)\b/iu;

export function withoutRecalledMemory(text: string): string {
  const remaining: string[] = [];
  let inRecall = false;
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed === "[Brain memory]") inRecall = true;
    else if (trimmed === "[/Brain memory]") inRecall = false;
    else if (!inRecall) remaining.push(line);
  }
  return remaining.join("\n");
}

function* operatorClauses(message: string, codexRole?: CodexLearningMessage["role"]) {
  let fence = "";
  let example: "awaiting" | "paragraph" | "section" | null = null;
  const lines: string[] = [];
  const hiddenLines = new Set<number>();
  const sourceLines = withoutRecalledMemory(message).split("\n");
  const tableLines = chatTableLines(sourceLines);
  let memoryList = false;
  let noteBlock: "heading" | "body" | null = null;
  for (const [sourceIndex, line] of sourceLines.entries()) {
    let trimmed = line.trim();
    if (fence) {
      if (trimmed.startsWith(fence)) fence = "";
      continue;
    }
    if (GENERATED_CONTEXT.test(trimmed)) break;
    const openingFence = /^(`{3,}|~{3,})/u.exec(trimmed);
    if (openingFence) {
      fence = openingFence[1];
      if (example === "awaiting") example = "paragraph";
      continue;
    }
    if (example === "paragraph" && !trimmed) example = null;
    if (example === "awaiting" && trimmed) example = "paragraph";
    if (!trimmed) {
      if (noteBlock === "body") noteBlock = null;
      continue;
    }
    if (/^\s*>|^(?: {4}|\t)/u.test(line)) {
      if (noteBlock) noteBlock = "body";
      continue;
    }
    if (codexRole) {
      // Keep readable link labels. Link destinations can contain local paths or account identifiers.
      trimmed = trimmed.replace(/!?\[([^\]\n]*)\]\((?:<[^>\n]*>|[^()\n]|\([^()\n]*\))*\)/gu, "$1")
        .replace(/\*\*|__/gu, "");
    }
    // A historical reminder can be quoted as bare bullets without a Markdown blockquote.
    // Let the following paragraph or a new heading report a genuine new check.
    if (memoryList && !/^[-*•]\s+/u.test(trimmed)) memoryList = false;
    if (memoryList) hiddenLines.add(lines.length);
    if (/(?:\b(?:hook|reminder|brain|chat)\b.*\b(?:surfaced|recalled|remembered|returned)\b.*\b(?:memory|outcomes?|results?)|(?:from )?(?:project memory|startup notes|previously recorded results))\s*:\s*$/iu.test(trimmed)) memoryList = true;
    const heading = trimmed.replace(/^#{1,6}\s+|^\*\*|\*\*$/gu, "");
    if (/^(?:(?:from|according to) )?(?:(?:the|our|this|that) )?(?:project notes?|the note)(?: (?:says?|records?|states?))?:?$/iu.test(heading) ||
        (heading.endsWith(":") && citesProjectNote(heading))) {
      noteBlock = "heading";
    } else if (noteBlock) {
      if (/^#|^(?:actual results?|verification|test results?)\s*:/iu.test(trimmed) ||
          firstPersonCheck.test(trimmed.replace(/^[-*•]\s+|^(?:separately|independently),\s*/iu, ""))) noteBlock = null;
      else {
        noteBlock = "body";
        hiddenLines.add(lines.length);
      }
    }
    const exampleHeader = /^(?:#{1,6}\s*)?(?:for example|examples?|sample|hypothetical|e\.g\.)\b/iu.test(trimmed);
    if (exampleHeader) {
      example = trimmed.startsWith("#") ? "section" : trimmed.endsWith(":") ? "awaiting" : null;
    } else if (/^#/u.test(trimmed) || /^(?:actual results?|verification|test results?)\s*:/iu.test(trimmed)) {
      example = null;
    }
    if (exampleHeader || example) {
      if (codexRole) continue;
      // Jarvis used to count these clauses in its source IDs. Suppress their evidence without renumbering later decisions.
      hiddenLines.add(lines.length);
    }
    // Skip the evidence but count its clauses so following source IDs survive an upgrade.
    if (tableLines.has(sourceIndex)) hiddenLines.add(lines.length);
    // A code-formatted identifier can be the object of an explicit technical decision.
    const plainIdentifiers = trimmed.replace(/`([\w./:-]+)`/gu, "$1");
    lines.push(DECISION.test(trimmed) || (plainIdentifiers !== trimmed && parseDecisionChange(plainIdentifiers)) ? plainIdentifiers : trimmed);
  }
  // Mask complete quoted spans, including multiline quotations, before sentence splitting.
  const masked = lines.join("\n").replaceAll("\uFFFB", "\uFFFC").replace(
    /"[^"]*(?:"|$)|“[^”]*(?:”|$)|(?:^|\s)['‘][\s\S]*?(?:['’](?=\s|[.,!?;:]|$)|$)|`[^`]*(?:`|$)/gu,
    (quoted) => codexRole === "assistant" && /^`exec-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}`$/u.test(quoted)
      ? "\uFFFB" + quoted.slice(1, -1) : quoted.replace(/[^\n]+/gu, "\uFFFC")
  );
  for (const [lineIndex, line] of masked.split("\n").entries()) {
    const sentences = line.split(/(?<=[.!?;])\s+/u);
    let nextCue: string | undefined;
    for (const [index, raw] of sentences.entries()) {
      const changeCue = nextCue;
      nextCue = undefined;
      if (codexRole !== "assistant" && !hiddenLines.has(lineIndex) && isCorrectionCue(raw) && sentences[index + 1]) {
        const change = parseDecisionChange(sentences[index + 1], raw);
        if (change && !change.runsPlannedTest) {
          // Preserve the focus and the existing source ordinal of "Let's go with TSV."
          // when the preceding sentence is "I've changed my mind."
          yield { text: raw, recoveredQuestion: false, continuesCorrection: true };
          nextCue = raw;
          continue;
        }
      }
      const instruction = codexRole === "user" && isImplementationRequest(raw);
      const sentence = instruction ? raw : beforeFollowUpRequest(raw);
      if (sentence.includes("?") && !(instruction && /^[^?]+\?$/u.test(sentence)) &&
          !parseDecisionChange(sentence)?.runsPlannedTest && !(codexRole !== "assistant" && plannedTestScope(sentence))) continue;
      const recoveredQuestion = !instruction && raw.includes("?");
      const contrasted = sentence.split(/,?\s+(?:but|and)\s+/iu);
      // Keep qualifications ("worked but only once") and attribution ("we tried X but it failed").
      let parts = contrasted.length > 1 && contrasted.every((part) =>
        classifyMessageClause(part, codexRole) || isChatTurnInstruction(part) || repeatsSavedReport(part)) ? contrasted : [sentence];
      const retelling = codexRole === "assistant" && savedResultRetellingClaim(sentence);
      // An attribution governs the whole list of results, up to an independently reported check.
      if (retelling) parts = [sentence];
      if (retelling || citesProjectNote(sentence)) {
        const statements = sentence.split(/,?\s+(?:but|and)\s+(?=(?:I|we|(?:the|our) (?:project )?notes?)\b)/iu);
        if (statements.length > 1 && statements.some(statement => firstPersonCheck.test(statement))) parts = statements;
      }
      let fromNote = false;
      for (const part of parts) {
        const inlineReceipt = /\uFFFB(exec-[a-f0-9-]+)/u.exec(part)?.[1];
        const clause = part.replaceAll("\uFFFB", "").replace(/^[-*•]\s+/u, "").replace(/;$/u, "").trim();
        if (inlineReceipt && (inlineReceipt !== referencedFixRun(clause) || hiddenLines.has(lineIndex) ||
            part.indexOf("\uFFFB") !== part.lastIndexOf("\uFFFB"))) continue;
        // The source in "the note says X passed and Y failed" governs both
        // clauses. An explicitly reported new run starts its own observation.
        if (citesProjectNote(clause)) fromNote = true;
        else if (fromNote && (firstPersonCheck.test(clause) || reportsRerun(clause))) fromNote = false;
        if (clause && clause.length <= MAX_STATEMENT && !clause.includes("\uFFFC")) {
          yield { text: hiddenLines.has(lineIndex) ? "" : clause, recoveredQuestion, recoveredFix: !!inlineReceipt, changeCue, fromNote };
        }
      }
    }
  }
}

const HEDGED = /\b(?:if|whether|unless|maybe|perhaps|probably|possibly|might|could|would|should|hopefully|suppose|supposed|imagine|example|hypothetical|apparently|allegedly)\b|\b(?:think|thought|guess|wonder|wondering|hope|hoping|assume|suspect|expect|seems?|seemed|looks like|not sure|unclear|not certain|not convinced)\b/iu;
const REPORTED_SPEECH = /\b(?:said|says?|wrote|claims?|claimed|reported|asked|quoted(?!\s+(?:fruit\s+)?(?:field|label|value|column)s?\b)|pretend|repeat|write|print)\b/iu;
const DECISION = /^(?:(?:decision|decided|agreed)\s*:\s*\S|(?:we|i)(?:'ve| have)?\s+(?:decided|chose|selected|picked|agreed|settled on|opted for|went with)\s+\S|(?:let's|let us|(?:we|i)(?:'ll| will))\s+(?:use|go with|keep|choose|switch to|adopt|stop using|drop|stick with|build)\s+\S)/iu;
const NEGATIVE_LABEL = /^(?:what (?:failed|(?:didn't|did not|doesn't|does not) work)|didn't work|did not work|failed)\s*:\s*\S/iu;
const POSITIVE_LABEL = /^(?:what worked|what works|worked|succeeded)\s*:\s*\S/iu;
const NEGATIVE = /\b(?:(?:didn't|did not|doesn't|does not|never)\s+(?:work|fix|solve|resolve|pass|help|succeed)|(?:isn't|is not|wasn't|was not) working|no longer works|(?:is|was|were|are|still)\s+(?:still\s+)?(?:broken|failing)|failed|fails|broke|regressed|timed out|made (?:it|things) worse)\b/iu;
const POSITIVE = /\b(?:worked|works|passed|passes|succeeded|fixed|resolved|prevented|solved|helped|(?:are|were|is|was) passing)\b/iu;

function classify(clause: string): Kind | null {
  // “The quoted tab” names input data. Keep reporting verbs such as “the tester quoted” intact.
  const text = clause.replaceAll("’", "'").replace(
    /\b(a|the|each|any|on|with|for)\s+quoted\s+(?=(?:embedded\s+)?(?:tab|comma|newline|delimiter|separator)s?\b)/giu, "$1 "
  );
  // Keep the condition as part of the decision. It describes when to apply it.
  const commitment = text.split(/\s+\b(?:if|unless)\b/iu, 1)[0];
  if (DECISION.test(commitment) && !HEDGED.test(commitment) && !REPORTED_SPEECH.test(commitment)) return "decision";
  if (HEDGED.test(text) || REPORTED_SPEECH.test(text)) return null;
  if (NEGATIVE_LABEL.test(text)) return "did-not-work";
  if (POSITIVE_LABEL.test(text)) return "worked";
  if (isChatRecallQuestion(text)) return null;
  if (/^(?:did|does|can|is|are|was|were|why|how|when|will|tell|show|find|explain|check|verify|ensure|consider)\b/iu.test(text) ||
      /\b(?:will|won't|going to|used to|may|cannot tell|can't tell|make sure|(?:want|need|trying) to (?:know|understand|find|see)|needs? to be|has to be|must be)\b/iu.test(text)) return null;
  // In "the test that records what failed passed", only the final verb reports this test's outcome.
  const observation = text.replace(/\swhat (?:worked|failed|passed|(?:didn't|did not) work)\b/giu, " that result");
  if (reportsAppliedFix(observation) && !NEGATIVE.test(observation.replace(/\b(?:the|a|our|this) (?:failed|failing|broken) /giu, "the "))) return "worked";
  if (NEGATIVE.test(observation) && !/\b(?:not|never|no longer|\w+n't)\s+(?:failed|failing|broken|timed out|regressed)\b/iu.test(observation)) return "did-not-work";
  if (/^(?:nothing|neither approach) worked\b/iu.test(text)) return "did-not-work";
  if (/\b(?:not|never|no|nothing|neither|\w+n't)\b/iu.test(observation)) return null;
  if (/\bworked (?:on|at|for a|as|together|hard)\b|\b(?:a|an|the|our|some|any) fixed\b|\b(?:fixed|resolved) (?:width|height|budget|price|rate|cost|deadline|size)\b/iu.test(text)) return null;
  return POSITIVE.test(observation) ? "worked" : null;
}

const unsafeDesktopClause = /[\p{Cc}\p{Cf}\p{Cs}<>]|https?:\/\/|[A-Za-z]:[\\/]|\/Users\/|\/home\//u;

// A request to change the software records the user's chosen direction. Questions
// about feasibility or diagnosing an outcome do not establish that choice.
function isImplementationRequest(text: string): boolean {
  const request = text.replace(/^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?/iu, "");
  if (!/^(?:build|implement|add|make|remove|replace|switch|use|enable|disable|set up|connect|integrate|fix|keep)\s+\S/iu.test(request)) return false;
  return !/^(?:make sure|use an example|use this example)\b|\b(?:whether|hypothetically|maybe|might|wonder|instead of actually|or would|or should|if we decide)\b/iu.test(request);
}

export function classifyMessageClause(text: string, codexRole?: CodexLearningMessage["role"]): Kind | null {
  if (isChatTurnInstruction(text)) return null;
  if (isPreferenceStatement(text)) return codexRole !== "assistant" && projectPreference(text) ? "decision" : null;
  if (!codexRole) return classify(text);
  // Desktop messages did not pass through Jarvis's local request admission.
  if (unsafeDesktopClause.test(text)) return null;
  if (codexRole === "user") {
    const direction = text.replace(/^(?:yes|no|ok(?:ay)?|actually)[,;]\s*/iu, "");
    if (isImplementationRequest(direction) || /^this (?:chat is|is (?:a|the) chat) for\s+\S/iu.test(text)) return "decision";
    return classify(direction);
  }
  // Assistant evidence is a report, never a substitute for an operator decision.
  // Require an observed outcome, so suggestions and example assertions stay out.
  if (referencedFixRun(text) && isStartupEvidenceText(text)) return "worked";
  if (isChatRecallQuestion(text) || HEDGED.test(text) || /\b(?:for example|for instance|you can|you could|you will|you’ll|should|would|will|recommend|suggest|recommendation is|plan to|to verify|run this|try this)\b/iu.test(text)) return null;
  const check = /\b(?:tests?|checks?|lint|eslint|typescript|tsc|typecheck|build|smokes?|suites?|verification|validation|browser|migration|deployment|integration|fix|repair|re-?runs?|reran|retests?)\b/iu.test(text);
  if (/\b(?:no|none of the) (?:tests?|checks?) failed\b|\b(?:did not|didn't) fail\b/iu.test(text)) return null;
  if (check && /\b(?:checks?|tests?|lint) (?:still |continue to )?flags?\s|\b(?:still|remain(?:s)?) failing\b/iu.test(text)) return "did-not-work";
  const outcome = classify(text);
  if (outcome === "decision") return null;
  if (!outcome && check && /\b(?:verified|confirmed|demonstrated) that\b/iu.test(text) &&
      !/\b(?:not|never|no|\w+n't|didn’t|couldn’t)\b/iu.test(text)) return "worked";
  const concreteResult = /^(?:switching to|using|replacing|updating|adding|removing|enabling|disabling|reverting)\s+.+\s(?:fixed|resolved|prevented|solved|broke|regressed)\s+\S/iu.test(text);
  if (check || concreteResult || reportsAppliedFix(text) || POSITIVE_LABEL.test(text) || NEGATIVE_LABEL.test(text)) return outcome;
  return null;
}

const ACCEPT_RECOMMENDATION = /^(?:(?:yes|agreed|ok(?:ay)?|sounds good)[,!.]?\s+)?(?:(?:let's|let us|we'll|we will)\s+)?(?:go (?:with|ahead with)|use|do|implement) (?:that|your recommendation|that approach)[.!]?$/iu;

function singleRecommendation(message: string): string | null {
  const text = message.trim();
  if (text.length > 400 || /[\r\n;?`"“”<>]|(?<=[.!])\s|^>|(?:^|\s)['‘]|\b(?:or|alternatively|instead|options?|alternatives?)\b/iu.test(text) ||
      HEDGED.test(text) || /(?:https?:\/\/|[A-Za-z]:[\\/]|\/Users\/|\/home\/)/u.test(text)) return null;
  const recommendation = /^(?:I (?:recommend|suggest)|my recommendation is)\s+(.+)$/iu.exec(text);
  return recommendation?.[1] ?? null;
}

function relatedDecision(
  text: string, decisionsByTerm: ReadonlyMap<string, ProjectMemoryEntry | null>, recent: readonly ProjectMemoryEntry[]
): ProjectMemoryEntry | null {
  let matched: ProjectMemoryEntry | undefined;
  for (const term of terms(text)) {
    const candidate = decisionsByTerm.get(term);
    // Shared terms such as "exports" do not identify a version. Distinctive values can still identify one.
    if (candidate && matched && candidate !== matched) return null;
    if (candidate) matched = candidate;
  }
  if (matched) return matched;
  const refersBack = /^(?:that|this|it)(?:\s+(?:approach|change|decision|fix))?\s+(?:(?:still|actually|also|finally)\s+)?(?:did|didn't|does|doesn't|never|was|is|isn't|worked|works|passed|failed|fails|succeeded|fixed|solved|helped|broke)\b/iu;
  if (recent.length === 1 && refersBack.test(text.replaceAll("’", "'"))) return recent[0];
  return null;
}

function confirmsTurnDecision(text: string, decisionsByTerm: ReadonlyMap<string, ProjectMemoryEntry | null>,
  decision: ProjectMemoryEntry | undefined, turnDecisions: readonly ProjectMemoryEntry[] | undefined) {
  if (!decision || !turnDecisions?.includes(decision)) return false;
  const reply = text.replaceAll("’", "'");
  return /^(?:yes[,!]?\s+)?(?:i|we)(?:'ll| will|'ve| have)\s+(?:use|us(?:ed|ing)|configure[d]?|set up|implement(?:ed)?|keep|kept|adopt(?:ed)?|apply|applied|enable[d]?|update[d]?)\s+/iu.test(reply) &&
    !HEDGED.test(reply) && !/\b(?:instead|not|alternative|compare|versus|rather than|but|or)\b/iu.test(reply) &&
    relatedDecision(reply, decisionsByTerm, []) === decision;
}

type MemoryMessage = CodexLearningMessage & { label: string; verifiesSavedResults?: boolean; planReply?: string; referenceOnly?: boolean };

function runProvenance(message: MemoryMessage, text: string, passed: boolean, previousText: string, exit?: ChatCheckRun) {
  if (exit) {
    const checkName = exit.terms.join(" ");
    return isExitReportSubject(checkName, text, passed) && isStartupEvidenceText(checkName)
      ? { outcomeRunId: exit.id, outcomeRunSubject: checkName } : { outcomeRunId: exit.id };
  }
  if (historicalOutcome(text)) return {};
  const receipt = matchingCheckRun(message.checkRuns ?? [], text, passed);
  // Counted commands are matched against all measured executions together after extracting the
  // final report. The last same-name check in this turn may be a different run.
  if (receipt && !message.countedRuns?.some(run => run.executionId === receipt)) return { outcomeRunId: receipt };
  if (reportsRerun(text) || (reportsRerun(previousText) && /^(?:it|that|the rerun|the retest)\s/iu.test(text))) {
    return { outcomeRunId: message.id.replace(/^(?:assistant|user):/u, "") };
  }
  return {};
}

// After an authorized test, the final report can name both observed behaviors
// without repeating "test" in either half. Require a past result and a specific missed operation.
function pairedExecutionResults(text: string): [string, string] | null {
  if (!isStartupEvidenceText(text) || unsafeDesktopClause.test(text) || HEDGED.test(text) || REPORTED_SPEECH.test(text) ||
      /\b(?:old|older|earlier|previous(?:ly)?|historical|recalled|expected|intentionally|deliberately|will|would|should|according to|last (?:time|run))\b/iu.test(text)) return null;
  const halves = text.split(/,?\s+but\s+/iu);
  if (halves.length !== 2) return null;
  const [worked, failed] = halves;
  if (!/\bpassed\b/iu.test(worked) || classify(worked) !== "worked" || /^(?:I|we)\b/iu.test(failed) ||
      !/^[\p{L}][\p{L}\p{N} '-]*?\s+(?:did not|didn't|didn’t|failed to)\s+(?:capture|recogni[sz]e|save|record|restore|load|parse|persist|link|recall)\s+\S/iu.test(failed) ||
      /\b(?:by design|intended|supposed to|designed to)\b/iu.test(failed)) return null;
  return [worked, failed];
}

function offersDifferentTest(prose: string) {
  return /\bwhich (?:one|test|check|validation|do you mean)\b[^.!?]*\?/iu.test(prose) ||
    (/\b(?:tests?|checks?|validation)\b/iu.test(prose) &&
      /\b(?:instead|unrelated|alternative)\b|\bor\b[^.!?]*\?/iu.test(prose));
}

const retractsRun = /(?:^|[.!?;,]\s*|\bbut\s+)(?:(?:actually|instead|please|on second thought)[, ]+)*(?:let['’]s\s+)?(?:hold off|wait|scratch that|(?:do not|don['’]t|never) (?:run|execute|start)|keep (?:this|it) planning[- ]only)\b/iu;
const acknowledgement = /^(?:yes|ok(?:ay)?|sure|go ahead)(?:\s+please)?[.!]?$/iu;

function planExecutionClause(clauses: readonly { text: string }[]) {
  let execution = -1;
  for (const [index, { text }] of clauses.entries()) {
    if (parseDecisionChange(text)?.runsPlannedTest) execution = index;
    // "Go ahead. Yes, run the test." is one commitment. Prefer its specific request.
    if (!acknowledgement.test(text) && !isCorrectionCue(text)) break;
  }
  return execution;
}
const neutralAcknowledgement = /^(?:ok(?:ay)?|sure|acknowledged|understood|got it|done|sounds good|(?:ok(?:ay)?[, ]+)?I(?:['’]ll| will) do that)[.!]?$/iu;

function acknowledgesCorrection(reply: string) {
  const clarification = /^(?:what would you (?:prefer|like)(?: to (?:use|choose|go with))?(?: instead)?|what(?:['’]s| is) (?:the|your) new choice)\??$/iu;
  return reply.trim().split(/(?<=[.!?])\s+/u)
    .every(sentence => neutralAcknowledgement.test(sentence) || clarification.test(sentence));
}

function keepsChoiceInFocus(reply: string | undefined, choice: ProjectMemoryEntry, byTerm: ReadonlyMap<string, ProjectMemoryEntry | null>) {
  if (!reply) return true;
  return reply.trim().split(/(?<=[.!?])\s+|\n+/u).every(sentence => {
    if (acknowledgesCorrection(sentence) || confirmsTurnDecision(sentence, byTerm, choice, [choice])) return true;
    const kind = classifyMessageClause(sentence, "assistant");
    return (kind === "worked" || kind === "did-not-work") && relatedDecision(sentence, byTerm, [choice])?.id === choice.id;
  });
}

// "The test passed" could describe any task. Index the subject the operator named in the plan.
const planVocabulary = new Set("test tests testing check checks checking validate validates validation verify verification plan planned run execute".split(" "));
function planSubject(scope: string | null) {
  return new Set([...terms(scope ?? "")].filter(word => !planVocabulary.has(word)));
}

function keepsPlanInFocus(prose: string, subject: ReadonlySet<string>) {
  const sentences = prose.trim().split(/(?<=[.!?])\s+|\n+/u).filter(Boolean);
  const aboutPlan = (sentence: string) => overlap(subject, terms(sentence)) > 0 ||
    /^(?:ok(?:ay)?|sure|understood|got it|the plan is ready|ready when you are|(?:should|shall|can) I (?:run|execute) (?:it|(?:this|that|the) (?:test|check|plan))(?: now)?)[.!?]?$/iu.test(sentence.trim());
  // A new proposal can change what "do it" refers to even after an accurate summary of the plan.
  const proposals = sentences.filter(sentence => sentence.endsWith("?") ||
    /\b(?:i|we)(?:['’]ll| will| can| could| recommend| suggest)\s|^(?:let['’]s|run|execute|start|deploy|switch|use|build)\s/iu.test(sentence));
  return sentences.some(aboutPlan) && proposals.every(aboutPlan);
}

function extractMessageMemory(
  sourceType: "jarvis" | "codex-chat", sourceId: string, messages: readonly MemoryMessage[]
): ProjectMemoryEntry[] {
  const entries: ProjectMemoryEntry[] = [];
  // A term points to one decision or to null when multiple decisions contain it.
  const decisionsByTerm = new Map<string, ProjectMemoryEntry | null>();
  const turnDecisions = new Map<string, ProjectMemoryEntry[]>();
  let recent: ProjectMemoryEntry[] = [];
  let immediate: ProjectMemoryEntry | undefined;
  let pendingCue: string | undefined;
  let pendingPlan: { entry: ProjectMemoryEntry; subject: ReadonlySet<string>; inFocus: boolean } | undefined;
  for (const [messageIndex, message] of messages.entries()) {
    const precedingCue = message.referenceOnly ? undefined : pendingCue;
    pendingCue = undefined;
    if (message.referenceOnly) {
      // A quoted change of mind must not redirect the next typed instruction.
      immediate = undefined;
      pendingPlan = undefined;
    }
    // A change of mind can be one message and the replacement the next. Carry
    // the focused choice across a neutral reply, and drop it on a topic change.
    if (message.role === "user" && !message.origin && immediate && isCorrectionCue(message.text)) {
      const previous = messages[messageIndex - 1];
      const previousReply = previous?.role === "assistant" ? previous.text : previous?.planReply;
      if (keepsChoiceInFocus(previousReply, immediate, decisionsByTerm) &&
          (!message.planReply || acknowledgesCorrection(message.planReply))) {
        pendingCue = message.text.trim();
        continue;
      }
    }
    if (precedingCue && message.role === "assistant") {
      if (acknowledgesCorrection(message.text)) {
        pendingCue = precedingCue;
        continue;
      }
      immediate = undefined;
      recent = [];
    }
    const firstEntry = entries.length;
    const role = sourceType === "codex-chat" ? message.role : undefined;
    const currentDecisions: ProjectMemoryEntry[] = [];
    const clauses = [...operatorClauses(message.text, role)];
    const turnChoices = role === "assistant" ? turnDecisions.get(message.turnId) : undefined;
    const execution = turnChoices?.length === 1 && turnChoices[0].changeContextId &&
      parseDecisionChange(turnChoices[0].text)?.runsPlannedTest ? turnChoices[0] : undefined;
    let extraOrdinal = clauses.filter(clause => !clause.recoveredFix).length;
    // A response with the proposed plan may intervene. A different operator turn ends that reference.
    const precedingPlan = pendingPlan;
    const executionClause = precedingPlan && message.role === "user" ? planExecutionClause(clauses) : -1;
    if (message.role === "user") pendingPlan = undefined;
    let clauseIndex = 0;
    // Prior capture skipped questions completely. Give newly recovered observations IDs after existing clauses.
    let recoveredIndex = clauses.filter(clause => !clause.recoveredQuestion && !clause.recoveredFix).length;
    let precedingCitations = 0;
    let directPreferenceTurn: boolean | undefined;
    for (const [clausePosition, { text, recoveredQuestion, recoveredFix, continuesCorrection, changeCue: inlineCue, fromNote }] of clauses.entries()) {
      const ordinal = recoveredFix ? citedFixOrdinal(clauseIndex, precedingCitations++) : recoveredQuestion ? recoveredIndex++ : clauseIndex++;
      if (!recoveredFix) precedingCitations = 0;
      if (continuesCorrection) continue;
      const id = `${sourceType}:${sourceId}:${message.id}:${ordinal}`;
      const results = execution && !fromNote && pairedExecutionResults(text);
      if (execution && results) {
        const evidence = { at: message.at, sourceId, sourceType, sourceLabel: message.label, relatedDecisionId: execution.id };
        // Append the second source ordinal after all existing clauses, keeping later records' IDs stable.
        entries.push({ ...evidence, id, kind: "worked", text: results[0], ...runProvenance(message, results[0], true, "") },
          { ...evidence, id: `${sourceType}:${sourceId}:${message.id}:${extraOrdinal++}`, kind: "did-not-work", text: results[1],
            ...runProvenance(message, results[1], false, "") });
        recent = [execution];
        immediate = execution;
        continue;
      }
      if (message.referenceOnly && (isPreferenceStatement(text) || isPlanningRestriction(text) || plannedTestScope(text))) continue;
      const restriction = message.role === "user" && isPlanningRestriction(text);
      const task = restriction ? clauses[clausePosition - 1]?.text : text;
      const scope = message.role === "user" && task ? plannedTestScope(task) : null;
      if (restriction || scope) {
        if (restriction && task && !scope) continue;
        // An explicit restriction keeps its original source ordinal. A request to plan
        // the test on its own also establishes a subject for the next execution request.
        const combined = restriction && scope ? task + " " + text : text;
        const scoped = combined.length <= MAX_STATEMENT;
        const entry: ProjectMemoryEntry = { id, kind: "decision", text: scoped ? combined : text,
          at: message.at, sourceId, sourceType, sourceLabel: message.label, relatedDecisionId: null };
        const subject = planSubject(scoped ? scope : null);
        // A reference to "the test" cannot select between multiple proposed tests.
        const planPosition = restriction && task ? clausePosition - 1 : clausePosition;
        const beforePlan = clauses.slice(0, planPosition);
        const multiplePlans = beforePlan.some(clause => plannedTestScope(clause.text));
        const singleSubject = !/\b(?:or|versus|vs|and (?:also |then )?(?:to )?(?:test|check|validate|verify))\b/iu.test(scope ?? "");
        pendingPlan = multiplePlans ? undefined : { entry, subject,
          inFocus: subject.size > 0 && singleSubject && beforePlan.every(clause => acknowledgement.test(clause.text)) };
        recent = [];
        immediate = undefined;
        continue;
      }
      if (pendingPlan && message.role === "user" && !isChatTurnInstruction(text)) pendingPlan = undefined;
      if (message.origin === "delegated-task") continue;
      const preference = projectPreference(text);
      if (preference) {
        directPreferenceTurn ??= canCaptureProjectPreference(message.text) && isDirectPreferenceTurn(withoutRecalledMemory(message.text)) &&
          !isSensitiveCodexMessage(message.text);
        if (message.role !== "user" || fromNote || !directPreferenceTurn || message.label === "User-confirmed recommendation") continue;
      }
      const changeCue = inlineCue ?? (clausePosition === 0 && message.text.trimStart().startsWith(text) ? precedingCue : undefined);
      const change = message.role === "user" && message.label !== "User-confirmed recommendation" ? parseDecisionChange(text, changeCue) : null;
      if (change?.runsPlannedTest) {
        if (clausePosition !== executionClause || !precedingPlan || retractsRun.test(message.text)) continue;
        // Even "the test" needs a single subject when the operator named one.
        // A bare planning restriction still supports an explicit "run that test."
        if (!precedingPlan.inFocus && (precedingPlan.subject.size > 0 || change.requiresScopedPlan)) continue;
        entries.push(precedingPlan.entry);
        immediate = precedingPlan.entry;
      }
      const exit = checkForExitReport(message.checkRuns ?? [], text);
      const classified = exit ? (exit.passed ? "worked" : "did-not-work") : change ? "decision" : classifyMessageClause(text, role);
      // Preserve reported test results, but never let pasted instructions replace a choice.
      if (message.referenceOnly && classified === "decision") continue;
      const previousText = clauses[clausePosition - 1]?.text ?? "";
      const run: Pick<ProjectMemoryEntry, "outcomeRunId" | "outcomeRunSubject"> = classified && classified !== "decision"
        ? runProvenance(message, text, classified === "worked", previousText, exit) : {};
      const recapIntro = repeatsSavedReport(previousText) && !classifyMessageClause(previousText, role);
      // A successful lookup is fresh evidence about retrieval. The parser or UI checks in
      // its result are historical unless the same turn also reports performing a real check.
      const fromLookup = message.verifiesSavedResults && !run.outcomeRunId &&
        !/\b(?:lookup|recall|retrieval|attribution|decision[- ]link|link (?:check|verification))\b/iu.test(text);
      const kind = classified !== "decision" && (fromNote || repeatsSavedReport(text) || (role === "assistant" && savedResultRetellingClaim(text)) ||
        fromLookup || (recapIntro && !run.outcomeRunId))
        ? null : classified;
      if (!kind) {
        if (role !== "assistant") recent = [];
        if (message.role !== "assistant" || (!neutralAcknowledgement.test(text) &&
            !confirmsTurnDecision(text, decisionsByTerm, immediate, turnDecisions.get(message.turnId)))) immediate = undefined;
        continue;
      }
      const sameTurn = turnDecisions.get(message.turnId);
      const linked = kind === "decision" ? null : relatedDecision(text, decisionsByTerm, recent) ??
        (role === "assistant" && sameTurn?.length === 1 ? sameTurn[0] : null);
      const entry: ProjectMemoryEntry = {
        id, kind, text, at: message.at, sourceId, sourceType,
        sourceLabel: preference && sourceType === "jarvis" ? "User message" : message.label,
        relatedDecisionId: linked?.id ?? null,
        ...run,
        ...(change && immediate ? { changeContextId: immediate.id } : {}),
        ...(change && changeCue ? { changeCue } : {}),
      };
      // Keep the original words in storage. Index a focused correction with its
      // inherited scope so a result naming both the new choice and its subject
      // is not split between the new and old decision.
      const prior = change && !change.runsPlannedTest && immediate && resolveDecisionChangeTarget(entry, [immediate]).target;
      // Jarvis keeps its answer on the preceding operator turn. Check that answer
      // only when the correction refers back across turns.
      const previousReply = sourceType === "jarvis" && !currentDecisions.length ? messages[messageIndex - 1]?.planReply : undefined;
      if (change?.valueOnly && (!prior || !keepsChoiceInFocus(previousReply, prior, decisionsByTerm))) {
        recent = [];
        immediate = undefined;
        continue;
      }
      entries.push(entry);
      if (kind === "decision") {
        const choice = change && prior ? { ...entry, text: replacementDecisionText(change, prior) } : entry;
        const topic = change?.runsPlannedTest && precedingPlan?.subject.size ? precedingPlan.subject :
          terms(prior ? choice.text : change?.replacementText ?? text);
        for (const term of topic) decisionsByTerm.set(term, decisionsByTerm.has(term) ? null : choice);
        currentDecisions.push(choice);
        if (role === "user") {
          const inTurn = turnDecisions.get(message.turnId) ?? [];
          inTurn.push(choice);
          turnDecisions.set(message.turnId, inTurn);
        }
        recent = currentDecisions;
        immediate = currentDecisions.length === 1 ? choice : undefined;
      } else {
        recent = linked ? [linked] : [];
        immediate = linked ?? undefined;
      }
    }
    const request = messages[messageIndex - 1];
    if (role === "assistant" && !message.verifiesSavedResults && request?.role === "user" && request.turnId === message.turnId &&
        /^(?:(?:(?:can|could|would|will) you|please)\s+)*(?:re-?run|retest)\b/iu.test(request.text.trim()) && !retractsRun.test(request.text)) {
      entries.push(...captureFailedAssertions(withoutRecalledMemory(message.text), {
        sourceId, messageId: message.id, at: message.at, sourceLabel: message.label,
        relatedDecisionId: turnChoices?.length === 1 ? turnChoices[0].id : null,
      }));
    }
    if (role === "assistant" && turnChoices?.length === 1 &&
        /\b(?:fix|correct|repair|re-?run|retest)\b/iu.test(turnChoices[0].text) &&
        !isPlanningRestriction(turnChoices[0].text)) {
      entries.push(...captureRepairSections(withoutRecalledMemory(message.text), {
        sourceId, messageId: message.id, at: message.at, sourceLabel: message.label, relatedDecisionId: turnChoices[0].id,
      }, entries, turnChoices[0].text));
    }
    if (role === "assistant" && message.text && message.countedRuns?.length) {
      const reports = entries.splice(firstEntry);
      entries.push(...attachCountedRuns(reports, message.countedRuns, sourceId, message.at));
    }
    if (clauses.length === 0 && role !== "assistant") recent = [];
    if (clauses.length === 0) immediate = undefined;
    // Jarvis stores only operator evidence. Its reply can still change what a later "do it" refers to.
    const reply = message.role === "assistant" ? message.text : message.planReply;
    if (pendingPlan && reply !== undefined) {
      const prose = withoutRecalledMemory(reply).split("\n").filter(line => !/^\s*>/u.test(line)).join("\n");
      if (offersDifferentTest(prose)) {
        if (message.role === "assistant") pendingPlan = undefined;
        else pendingPlan.inFocus = false;
      } else if (!keepsPlanInFocus(prose, pendingPlan.subject)) pendingPlan.inFocus = false;
    }
  }
  return entries;
}

export function extractConversationMemory(conversation: JarvisChatConversation): ProjectMemoryEntry[] {
  if (conversation.state === "deleting") return [];
  const title = conversation.turns[0]?.userMessage.pasteMode ? "Vivienne chat" : conversation.title;
  return extractMessageMemory("jarvis", conversation.conversationId, conversation.turns.map((turn) => {
    const user = turn.userMessage;
    const preference = user.pasteMode === "remember-preference" && !user.gmailSource
      ? pastedProjectPreference(user.text) : undefined;
    return {
      id: user.messageId, turnId: turn.turnId, role: "user", at: user.createdAt,
      text: preference?.statement ?? user.text, referenceOnly: !!user.pasteMode && !preference,
      label: `${title} · Turn ${turn.ordinal}`, planReply: turn.assistantMessage?.text,
    };
  }));
}

/** A reply that expressly reports what saved records say is citable as a retelling only. */
function chatRetellings(threadId: string, message: CodexLearningMessage, text: string): ProjectMemoryEntry[] {
  const entries: ProjectMemoryEntry[] = [];
  if (!/(?:project memory|(?:chat|test) reports?)\b/iu.test(text)) return entries;
  for (const [ordinal, clause] of [...operatorClauses(text, "assistant")].entries()) {
    const claim = savedResultRetellingClaim(clause.text);
    if (!claim || !isStartupEvidenceText(clause.text)) continue;
    const kind = classifyMessageClause(claim, "assistant");
    if (kind !== "worked" && kind !== "did-not-work") continue;
    entries.push({ id: `codex-chat:${threadId}:confirmation:${message.id}:${ordinal}`, at: message.at,
      sourceType: "codex-chat", sourceId: threadId, sourceLabel: "Chat retelling", kind,
      text: clause.text, relatedDecisionId: null });
  }
  return entries;
}

export function isSensitiveCodexMessage(text: string): boolean {
  return containsPrivateAlphaSecretLikeContent(text) ||
    /\b(?:password|passphrase|api[_ -]?key|access[_ -]?token|client[_ -]?secret)\s*(?:[:=]|\bis\b)\s*\S/iu.test(text) ||
    /<(?:environment_context|user_instructions|system|developer|INSTRUCTIONS)>/iu.test(text);
}

export function extractCodexChatMemory(threadId: string, messages: readonly CodexHistoryRecord[]): ProjectMemoryEntry[] {
  const seen = new Set<string>();
  const safeMessages: MemoryMessage[] = [];
  const tasks = new Map<string, "recall" | "lookup" | "work">();
  const retellings: ProjectMemoryEntry[] = [];
  const commands: ProjectMemoryEntry[] = [];
  let recommendation: string | null = null;
  for (const message of messages) {
    if (message.role === "command") {
      commands.push(...attachCountedRuns([], [message.run], threadId, message.at));
      continue;
    }
    if ((message.role !== "user" && message.role !== "assistant") || !message.id || !message.turnId ||
        !Number.isFinite(Date.parse(message.at))) {
      recommendation = null;
      continue;
    }
    const id = `${message.role}:${message.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    let text = isSensitiveCodexMessage(message.text) ? "" : message.text;
    if (message.role === "user") {
      const task = isOutcomeRecallOnlyTurn(text) ? "recall" : verifiesSavedResults(text) ? "lookup" : "work";
      const earlier = tasks.get(message.turnId);
      tasks.set(message.turnId, earlier === "work" || task === "work" ? "work" :
        earlier === "lookup" || task === "lookup" ? "lookup" : "recall");
    } else {
      retellings.push(...chatRetellings(threadId, message, text));
      if (tasks.get(message.turnId) === "recall") text = "";
    }
    let label = message.origin === "delegated-task" ? "Delegated task" : message.role === "user" ? "User message" : "Assistant report";
    if (!message.origin && message.role === "user" && ACCEPT_RECOMMENDATION.test(text.trim().replaceAll("’", "'")) &&
        (recommendation || !parseDecisionChange(text)?.requiresScopedPlan)) {
      text = recommendation ? `Decision: ${recommendation}` : "";
      label = "User-confirmed recommendation";
    }
    safeMessages.push({ ...message, text, id, label,
      verifiesSavedResults: message.role === "assistant" && tasks.get(message.turnId) === "lookup" });
    recommendation = message.role === "assistant" ? singleRecommendation(text) : null;
  }
  const reports = extractMessageMemory("codex-chat", threadId, safeMessages);
  const reported = new Set(reports.flatMap(entry => entry.countedRuns?.map(run => run.executionId) ?? []));
  return [...reports, ...retellings, ...commands.filter(entry => !reported.has(entry.outcomeRunId!))];
}

function searchTerms(entry: ProjectMemoryEntry) {
  return terms(entry.sourceType === "jarvis" ? entry.text : [entry.sourceLabel, entry.sourceId, entry.text].join(" "));
}

export function recallProjectMemory(entries: readonly ProjectMemoryEntry[], query: string, limit = RECALL_LIMIT): ProjectMemoryEntry[] {
  if (limit <= 0 || !Number.isSafeInteger(limit)) return [];
  const words = terms(query);
  const requested = new Set<Kind>();
  if (/\bdecisions?\b|\bdecided?\b/iu.test(query)) requested.add("decision");
  if (/\b(?:worked|works|passed|succeeded)\b/iu.test(query)) requested.add("worked");
  if (/\b(?:failed|failures?|did(?:n't|n’t| not) work|does(?:n't|n’t| not) work)\b/iu.test(query)) requested.add("did-not-work");
  const directScores = new Map(entries.map(entry => [entry.id, overlap(words, searchTerms(entry))]));
  const linkedScores = new Map<string, number>();
  for (const entry of entries) {
    if (entry.relatedDecisionId) {
      linkedScores.set(entry.relatedDecisionId, Math.max(linkedScores.get(entry.relatedDecisionId) ?? 0, directScores.get(entry.id) ?? 0));
    }
  }
  const ranked = entries.map((entry) => {
    const matched = directScores.get(entry.id) ?? 0;
    const groupId = entry.relatedDecisionId ?? entry.id;
    const linked = Math.max(directScores.get(groupId) ?? 0, linkedScores.get(groupId) ?? 0);
    const relevant = Math.max(2 * matched, linked);
    const requestedKind = requested.has(entry.kind);
    const score = relevant > 0 || words.size === 0 ? 2 * relevant + Number(requestedKind) : 0;
    return { entry, score };
  }).filter(({ score }) => score > 0).sort((left, right) =>
    right.score - left.score || right.entry.at.localeCompare(left.entry.at) || left.entry.id.localeCompare(right.entry.id));

  const selected = ranked.slice(0, limit);
  // Keep at least one relevant contrary observation even when repeated successes fill the first page.
  for (const kind of ["worked", "did-not-work"] as const) {
    const evidence = ranked.find(({ entry }) => entry.kind === kind);
    if (evidence && !selected.some(({ entry }) => entry.kind === kind)) {
      const replace = selected.findLastIndex(({ entry }) => entry.kind === "decision" ||
        selected.filter((item) => item.entry.kind === entry.kind).length > 1);
      if (replace >= 0) selected[replace] = evidence;
    }
  }
  return selected.map(({ entry }) => entry);
}

/** Rank independent revision chains by their strongest evidence. Recency orders
 * events within a history but cannot disambiguate two matching subjects. */
export function searchDecisionHistories(entries: readonly ProjectMemoryEntry[], query: string): ProjectMemoryEntry[][] {
  const revision = /\b(?:what (?:has )?changed|what (?:did (?:we|you) |was )?(?:change|revise)|revised?|replaced?|superseded|earlier|previous|decision history)\b/iu;
  const asking = revision.test(query);
  if (!query.trim()) return [];
  // Keep literal names intact, including words like "New" or identifiers like
  // "C++" that the ordinary keyword ranking deliberately ignores.
  const subject = asking ? /\b(?:for|about)\s+([^,;?!]+?)(?=[,;?!]|\s+and\s+what\b|$)/iu.exec(query)?.[1] : undefined;
  const name = (text: string) => text.trim().toLowerCase().replace(/^(?:the|a|an|our)\s+/u, "").replace(/[.!?]+$/u, "");
  const literal = name(subject ?? query);
  const topic = asking ? query.replace(/\b(?:changed?|revised?|replaced?|superseded|earlier|previous|current|latest|still|history|has|versus|vs|now|new|old)\b/giu, " ") : query;
  const words = terms(topic);
  const decisions = new Map(entries.filter(entry => entry.kind === "decision").map(entry => [entry.id, entry]));
  const replaced = new Set([...decisions.values()].map(entry => entry.supersedesDecisionId));
  const scores = new Map<string, number>();
  let best = 0;
  for (const entry of entries) {
    const owner = entry.relatedDecisionId ?? entry.id;
    const isDecision = entry.kind === "decision";
    const scope = isDecision ? chosenValue(entry)?.scope : null;
    const exact = isDecision && (literal === name(entry.text) || (!!scope && literal === name(scope)));
    const scoped = scope ? terms(scope) : undefined;
    const scopeMatch = scoped ? overlap(words, scoped) : 0;
    if (!asking && !exact && !(words.size >= 2 && scopeMatch === words.size)) continue;
    const matched = overlap(words, searchTerms(entry));
    if (!matched && !exact) continue;
    // A named subject takes precedence over incidental words in another report.
    const fullScope = scoped?.size === words.size && scopeMatch === words.size;
    const score = exact ? Infinity : 3 * matched + Number(isDecision) + Number(fullScope);
    scores.set(owner, Math.max(scores.get(owner) ?? 0, score));
    best = Math.max(best, score);
  }
  if (!best) return [];
  const matches: ProjectMemoryEntry[][] = [];
  for (const current of decisions.values()) {
    if (!current.supersedesDecisionId || replaced.has(current.id) || current.supersededByDecisionId || current.unresolvedDecisionChange) continue;
    const versions = [current];
    const seen = new Set([current.id]);
    let priorId = current.supersedesDecisionId;
    while (priorId) {
      const prior = decisions.get(priorId);
      if (!prior || seen.has(priorId) || prior.unresolvedDecisionChange ||
          (prior.supersededByDecisionId && prior.supersededByDecisionId !== versions[versions.length - 1].id)) break;
      seen.add(priorId);
      versions.push(prior);
      priorId = prior.supersedesDecisionId ?? "";
    }
    if (!priorId && versions.some(version => scores.get(version.id) === best)) matches.push(versions);
  }
  if (!asking && best !== Infinity && matches.length < 2) return [];
  return matches.sort(([a], [b]) => a.text.localeCompare(b.text) || a.sourceLabel.localeCompare(b.sourceLabel) || a.id.localeCompare(b.id));
}

export function selectedDecisionHistory(choices: readonly ProjectMemoryEntry[][], selectedId = "") {
  if (choices.length === 1) return choices[0];
  return choices.find(versions => versions.some(version => version.id === selectedId)) ?? [];
}

export function searchDecisionHistory(entries: readonly ProjectMemoryEntry[], query: string): ProjectMemoryEntry[] {
  return selectedDecisionHistory(searchDecisionHistories(entries, query));
}
