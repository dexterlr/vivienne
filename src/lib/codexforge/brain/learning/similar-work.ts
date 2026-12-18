import { recallableProjectEntries } from "./chat-table-evidence";
import { formatOutcomeReportId, outcomeFactKey, type RepeatedOutcome } from "./outcome-identity";
import { isExecutedReport, outcomeRecapHistories, type OutcomeRecapHistory } from "./outcome-recap";
import { countedRunHistories, countedRunHistoryLines, recentCountedRuns, type CountedRunObservation } from "./counted-run-history";
import { countedSuiteWords, suiteRetellings, suiteRetellingLine } from "./counted-suite-retellings";
import { isChatRecallQuestion } from "./chat-capture-intent";
import { repairHistories, repairHistoryLines, type RepairHistory } from "./repair-recall";
import { withoutRecalledMemory, type ProjectMemoryEntry } from "./project-learning";
import { evidenceAttribution, isStartupEvidenceText } from "./startup-evidence";
import { planningRevisionLines, scopeFromPlanningDecision } from "./decision-change";
import { withTopicEvidence } from "./topic-evidence";
import { adjacentContraryOutcomes, formatDecisionOutcomeCounts, sameOutcomeStatement, summarizeDecisionOutcomes, type DecisionOutcomeSummary } from "./decision-outcome-summary";
import { containsPrivateAlphaSecretLikeContent } from "../../private-alpha/private-alpha-validation";

type PriorOutcome = { entry: ProjectMemoryEntry; decision: ProjectMemoryEntry; related?: true };
// A standalone report uses itself as the root. Its kind identifies it as evidence with no recorded decision.
export type SimilarWorkReminder = {
  decision: ProjectMemoryEntry;
  earlierDecision?: ProjectMemoryEntry;
  outcomes: PriorOutcome[];
  repair?: RepairHistory;
  recapHistory?: OutcomeRecapHistory;
  countedHistory?: CountedRunObservation[];
  countedRetellings?: ProjectMemoryEntry[];
  outcomeCounts?: Pick<DecisionOutcomeSummary, "worked" | "didNotWork" | "sourceReports">;
};

// These words describe nearly any project request. Keep the actual feature, operation and domain terms.
const stop = new Set((
  "a an and are as at be by can could did do does for from had has have how i if in into is it its me my of on or our " +
  "out so some that the their them then there these this those to up us was we were what when where which while will with would you your " +
  "about again all also another any before better build building built change check come continue current decide decided decision " +
  "doing done earlier example existing fail failed failure failures first fix get go going help here hey hi hello implement improve " +
  "just last let lets like make making more need new next now okay other passed please previously project recent remember remind " +
  "report run set should similar software something start task test testing tests thing time try update use used using want " +
  "way work worked working works didn don let ll re js jsx ts tsx"
).split(/\s+/u));

const forms: Readonly<Record<string, string>> = {
  caching: "cache", cached: "cache", migrating: "migration", migrate: "migration", migrated: "migration",
  exporting: "export", exported: "export", exporter: "export", importing: "import", imported: "import", importer: "import",
  syncing: "sync", synchronizing: "sync", synchronising: "sync", synchronization: "sync", synchronisation: "sync",
  postgres: "postgres", postgresql: "postgres", sqlite3: "sqlite", restoring: "restore", restored: "restore",
  visualisation: "visualization", visualise: "visualization", visualize: "visualization",
  learning: "learn", learns: "learn", validating: "validate", validation: "validate",
  styling: "style", styled: "style", wrapping: "wrap",
};

function taskWords(text: string): string[] {
  const normalized = text.toLowerCase()
    .replace(/\b(?:without (?:an? )?(?:internet|network)(?: connection)?|disconnected)\b/gu, "offline")
    .replace(/\bback[ -]up\b/gu, "backup").replace(/\be-mail\b/gu, "email");
  const result: string[] = [];
  for (let word of normalized.match(/[\p{L}][\p{L}\p{N}]*/gu) ?? []) {
    if (word.length < 2 || stop.has(word)) continue;
    if (Object.hasOwn(forms, word)) word = forms[word];
    else {
      if (word.length > 4 && word.endsWith("ies")) word = word.slice(0, -3) + "y";
      else if (word.length > 3 && word.endsWith("s") && !/(?:ss|us|is|ics)$/u.test(word)) word = word.slice(0, -1);
      if (Object.hasOwn(forms, word)) word = forms[word];
    }
    if (!stop.has(word)) result.push(word);
  }
  return result;
}

function taskTerms(text: string): Set<string> {
  return new Set(taskWords(text));
}

function taskPhrases(text: string): string[] {
  const words = taskWords(text);
  return words.slice(2).map((word, i) => [words[i], words[i + 1], word].join(" "));
}

function promptClauses(prompt: string): string[] {
  // Only the operator's own task should trigger recall. Ignore supplied material and generated context.
  if (prompt.length > 32_768 || /(?:# AGENTS\.md instructions for|<environment_context>|<INSTRUCTIONS>)/iu.test(prompt) ||
    containsPrivateAlphaSecretLikeContent(prompt) || /\b(?:password|passphrase|access[_ -]?token|client[_ -]?secret|api[_ -]?key)\s*[:=]/iu.test(prompt)) return [];
  const lines: string[] = [];
  let fence = "";
  for (const line of withoutRecalledMemory(prompt).split("\n")) {
    const trimmed = line.trimStart();
    const marker = /^(`{3,}|~{3,})/u.exec(trimmed)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = "";
    } else if (marker) fence = marker;
    else if (!/^(?: {4}|\t)|^\s*[>|]/u.test(line)) lines.push(line);
  }
  const prose = lines.join("\n")
    .replace(/"[^"]*"|“[^”]*”/gu, "")
    .split(/\b(?:for example|hypothetically|(?:here(?:'s| is)|give me|show me|write|generate) (?:an? |some )?(?:example|sample)|(?:sample|example) (?:prompt|conversation|transcript))\b|\bexamples?\s*:/iu, 1)[0];
  const clauses = prose.split(/(?:[.!?;]\s+|\n|\s+but\s+|,\s*(?=(?:instead\b|let['’]s\b))|\s+and\s+(?=(?:please\s+)?(?:skip|ignore|leave|do not|don['’]t)\b))/iu);
  return clauses.map(clause => clause.trim()
    .replace(/^(?:instead of|rather than)\b[^,]*,\s*/iu, "")
    .replace(/\s+(?:instead of|rather than)\s+.+$/iu, ""))
    .filter(clause => !/^(?:please\s+)?(?:use|using) (?:only )?(?:your|the) (?:opening|starting) context(?: and keep (?:it|(?:the|your) (?:answer|reply|response)) (?:brief|short))?[.!]?$/iu.test(clause))
    .filter(clause => !/^(?:please\s+|let['’]s\s+)?(?:skip|ignore|leave|(?:do not|don['’]t) (?:change|touch|build|include|modify|edit|work on)|no changes? to|never mind|forget about)\b/iu.test(clause));
}

export function canMatchSimilarWork(prompt: string): boolean {
  // One named subject can identify a report with a verified recap and rerun.
  return taskTerms(promptClauses(prompt).join(" ")).size > 0;
}

// An explicit comparison needs every requested decision, including separate
// repairs for one decision that may have appeared on an earlier turn.
export function requestsDecisionComparison(prompt: string, reminders: readonly SimilarWorkReminder[]): boolean {
  const decisions = new Set(reminders.filter(group => group.decision.kind === "decision").map(group => group.decision.id));
  if (decisions.size < 2) return false;
  return promptClauses(prompt).some(clause =>
    /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:compare|give (?:me|us) a comparison of)\b/iu.test(clause) ||
    (isChatRecallQuestion(clause) && /\b(?:both|each|together|decisions|choices)\b/iu.test(clause)));
}

function overlap(query: ReadonlySet<string>, text: string): number {
  let count = 0;
  for (const term of taskTerms(text)) if (query.has(term)) count++;
  return count;
}

function usable(entry: ProjectMemoryEntry, excludeSourceId?: string) {
  return entry.sourceId !== excludeSourceId && !entry.unresolvedDecisionChange && isStartupEvidenceText(entry.text);
}

type ScoredOutcome = PriorOutcome & { current: boolean; matched: number };
type Ranked = { reminder: SimilarWorkReminder; titles: string[]; reports?: PriorOutcome[]; phraseMatch: boolean; score: number; at: string };

// These words can be meaningful in a full task, but do not name the subjects of a recall question.
const recallWords = new Set("both each choice direction latest result happened recorded topic reminder received found lookup separate together".split(" "));

function topicScopes(clauses: readonly string[]) {
  // In "run the <tool> lookup for A and B", the tool name is not a third subject.
  const scopes = clauses.flatMap(clause => clause.split(/,|\bboth\s+|\s+(?:and|&|plus|along with|as well as)\s+/iu))
    .map(part => part.replace(/^.*?\b(?:lookup (?:for|on|about)|look up)\s+/iu, ""))
    .map(part => taskWords(part).filter(word => !recallWords.has(word)))
    .filter(words => words.length);
  return [...new Map(scopes.map(words => [words.join(" "), words])).values()];
}

function decisionSubjectScopes(clauses: readonly string[]) {
  // In "decisions for A and B, which results belong to X and Y?", X and Y describe
  // the requested evidence. Use the full question to rank reports, but A and B to select decisions.
  for (const clause of clauses) {
    const subjects = /\b(?:decisions?|choices?|lookup)\s+(?:for|about|on)\s+([^,;?!]+)/iu.exec(clause)?.[1];
    if (!subjects) continue;
    const list = subjects.split(/\s+(?:then|and\s+(?:what|which|how|why|check|verify|tell|show|explain))\b/iu, 1)[0];
    const scopes = topicScopes([list]);
    if (scopes.length >= 2) return scopes;
  }
  return topicScopes(clauses);
}

type TopicMatch = { candidate: Ranked; titleTerms: Set<string>; matched: Set<string>; names: Set<string>; phrase: boolean };
type TopicChoice = { head: TopicMatch; anchors: Set<string>; matches: TopicMatch[] };

function matchesTopic(match: TopicMatch, anchors: Set<string>) {
  return [...anchors].every(term => match.titleTerms.has(term));
}

function independentReminder(choice: TopicChoice, other: TopicChoice) {
  const scoped = choice.matches.filter(match => matchesTopic(match, choice.anchors) && !matchesTopic(match, other.anchors));
  const primary = scoped.find(({ candidate }) => candidate.reminder.decision.kind === "decision")?.candidate;
  if (!primary) return;
  const reminder = primary.reports ? { ...primary.reminder, outcomes: primary.reports } : primary.reminder;
  // A verification task may name a second feature in a later step. Its
  // outcomes can supplement the topic of its first step with their own source.
  const followUps = choice.matches.filter(match => {
    if (!matchesTopic(match, choice.anchors) || !matchesTopic(match, other.anchors)) return false;
    const [first, later] = match.candidate.reminder.decision.text.split(/\bthen\b/iu, 2);
    if (!later) return false;
    const terms = taskTerms(first);
    return [...choice.anchors].every(term => terms.has(term)) && [...other.anchors].every(term => !terms.has(term));
  });
  return withTopicEvidence(reminder, [...scoped, ...followUps].map(match => match.candidate.reminder));
}

function distinctTopics(ranked: readonly Ranked[], scopes: readonly string[][]): SimilarWorkReminder[] | undefined {
  if (scopes.length < 2) return;
  const subjects = ranked.map(candidate => ({
    candidate,
    terms: new Set(candidate.titles.flatMap(taskWords)),
    phrases: new Set(candidate.titles.flatMap(taskPhrases)),
    names: new Set(candidate.titles.flatMap(title =>
      (title.match(/\b\p{Lu}[\p{L}\p{N}]+/gu) ?? []).flatMap(taskWords))),
  }));
  const choices: TopicChoice[] = [];
  for (const words of scopes) {
    const terms = new Set(words);
    const phrases = words.slice(2).map((word, i) => [words[i], words[i + 1], word].join(" "));
    const matches: TopicMatch[] = [];
    for (const subject of subjects) {
      const matched = new Set([...terms].filter(term => subject.terms.has(term)));
      const names = new Set([...matched].filter(term => subject.names.has(term)));
      // A named subject can stand alone in a coordinated question.
      // It can never trigger recall by itself: a second independent subject must also match.
      if (matched.size < 2 && !names.size) continue;
      matches.push({ candidate: subject.candidate, titleTerms: subject.terms, matched, names,
        phrase: phrases.some(p => subject.phrases.has(p)) });
    }
    // Rank within each subject. An explicit replacement resolves competing records
    // about the same subject when both match the operator's wording.
    matches.sort((a, b) => b.names.size - a.names.size ||
      Number(!!b.candidate.reminder.decision.supersedesDecisionId) - Number(!!a.candidate.reminder.decision.supersedesDecisionId) ||
      b.matched.size - a.matched.size || Number(b.phrase) - Number(a.phrase));
    const head = matches.find(match => match.candidate.reminder.decision.kind === "decision");
    if (head) choices.push({ head, anchors: head.names.size ? head.names : head.matched, matches });
  }
  choices.sort((a, b) => Number(!!b.head.names.size) - Number(!!a.head.names.size) ||
    Number(b.head.phrase) - Number(a.head.phrase) || b.head.matched.size - a.head.matched.size);
  // Each selected decision must identify a subject independently of the other.
  // Rephrasings, standalone observations and decisions spanning both subjects
  // cannot take the other subject's place.
  for (const [i, left] of choices.entries()) {
    for (const right of choices.slice(i + 1)) {
      if ([...left.anchors].some(term => right.anchors.has(term))) continue;
      const first = independentReminder(left, right);
      if (!first) continue;
      const second = independentReminder(right, left);
      if (second) return [first, second];
    }
  }
}

function betterReport(a: ScoredOutcome, b: ScoredOutcome) {
  return Number(b.current) - Number(a.current) || b.matched - a.matched ||
    b.entry.at.localeCompare(a.entry.at) || a.entry.id.localeCompare(b.entry.id);
}

// The same decision or test run can cover several independently repaired failures.
// Identify those failures by the subjects of the diagnosis and fix, not by the common suite or decision.
function requestedRepairReminders(histories: readonly RepairHistory[], query: Set<string>, clauses: readonly string[]): SimilarWorkReminder[] {
  // In a compound recall request, the objects of "what fixed …" name the
  // failures. Instructions for retrieving or presenting them describe a different task.
  const namedFailures = clauses.flatMap(clause => {
    const target = /\b(?:what|which (?:changes?|fix(?:es)?))\s+(?:fixed|repaired|resolved)\s+(.+)/iu.exec(clause);
    return target ? [target[1]] : [];
  });
  const subjects = taskTerms(namedFailures.join(" "));
  const repairQuery = subjects.size ? subjects : query;
  const asksForRepair = /\b(?:fix(?:ed|es)?|repair(?:s|ed)?|resolv(?:ed|e)|re-?runs?|re-?ran|retests?|linked|links?|what changed|(?:tested|checked|ran) again)\b/iu.test(clauses.join(" "));
  const meta = new Set(["original", "rerun", "repair", "passing", "pass", "fixed", "link", "linked", "issue", "both", "each", "result"]);
  const candidates = histories.map(history => {
    const fix = history.outcomes[1].entry;
    const failure = history.outcomes[0].entry;
    const text = failure.text + " " + fix.text;
    const terms = new Set([...taskTerms(text)].filter(term => repairQuery.has(term) && !meta.has(term)));
    const failureMatch = [...taskTerms(failure.text)].filter(term => terms.has(term)).length;
    const fixTerms = [...taskTerms(fix.text)].filter(term => terms.has(term));
    return { history, terms, failureMatch, fixTerms };
  }).filter(candidate => candidate.terms.size > 0)
    .sort((a, b) => b.terms.size - a.terms.size || b.fixTerms.length - a.fixTerms.length || b.failureMatch - a.failureMatch);
  const names = topicScopes(namedFailures);
  if (names.length === 2) {
    // A later lookup failure can mention both checks it failed to recall. Match
    // each named check to what its own repair changed before ranking broader reports.
    const paired = names.map(words => {
      const subject = new Set(words);
      return candidates.map(({ history, terms, fixTerms }) => ({
        history, fix: fixTerms.filter(term => subject.has(term)).length,
        subject: [...terms].filter(term => subject.has(term)).length,
      })).filter(match => match.fix > 0 && match.subject >= Math.min(2, subject.size))
        .sort((a, b) => b.fix - a.fix || b.subject - a.subject)[0]?.history;
    });
    const [left, right] = paired;
    if (left && right && left !== right) {
      return [left, right].map(repair => ({ decision: repair.decision, outcomes: repair.outcomes, repair }));
    }
  }
  const first = candidates[0];
  if (!first || first.terms.size < 2) {
    // An operator asking for "both failures" may only know their shared decision.
    if (!asksForRepair || !/\b(?:both|the two)\s+(?:failures|issues|checks)\b/iu.test(clauses.join(" "))) return [];
    const scopes = topicScopes(clauses).map(words => new Set(words));
    const byDecision = new Map<string, RepairHistory[]>();
    for (const history of histories) {
      if (history.decision.kind !== "decision" || !scopes.some(scope => overlap(scope, history.decision.text) >= 2)) continue;
      const repairs = byDecision.get(history.decision.id) ?? [];
      repairs.push(history);
      byDecision.set(history.decision.id, repairs);
    }
    // A single repair of a later verification task cannot supply the requested pair.
    const pairs = [...byDecision.values()].filter(group => group.length === 2);
    return pairs.length === 1 ? pairs[0].map(repair => ({ decision: repair.decision, outcomes: repair.outcomes, repair })) : [];
  }
  const second = candidates.find(candidate => candidate.fixTerms.some(term => !first.fixTerms.includes(term)) ||
    [...candidate.terms].some(term => !first.terms.has(term)));
  // A fresh chat can name both checks without knowing that they have recorded repairs.
  if (!asksForRepair && !(second && second.terms.size >= 2 && first.fixTerms.some(term => !second.fixTerms.includes(term)))) return [];
  return (second ? [first, second] : [first]).map(({ history }) => ({
    decision: history.decision, outcomes: history.outcomes, repair: history,
  }));
}

function selectReports(ranked: readonly ScoredOutcome[]): ScoredOutcome[] {
  const first = ranked[0];
  if (!first) return [];
  const worked = ranked.find(report => report.entry.kind === "worked");
  const failed = ranked.find(report => report.entry.kind === "did-not-work");
  if (worked && failed) {
    const paired = ranked.find(report => report.entry.kind === "worked" && adjacentContraryOutcomes(report.entry, failed.entry));
    return paired && !sameOutcomeStatement(paired.entry, worked.entry) ? [paired, failed, worked] : [worked, failed];
  }
  const second = ranked.find(report => !sameOutcomeStatement(first.entry, report.entry));
  return second ? [first, second] : [first];
}

// When a question asks for an independent subject's version history as well
// as concrete repairs, give the history and each repair their own attribution.
function versionWithRepairs(ranked: readonly Ranked[], repairs: SimilarWorkReminder[], clauses: readonly string[]) {
  const question = clauses.join(" ");
  if (!repairs.length || !/\b(?:fix(?:ed|es)?|repairs?|reruns?|re-?ran)\b/iu.test(question)) return;
  const asksForHistory = /\b(?:predecessor|previous|earlier|superseded|versions?|formats?|replaced|changed from)\b/iu.test(question);
  const requested = taskTerms(question);
  const repairTerms = taskTerms(repairs.flatMap(group => group.outcomes.map(report => report.entry.text)).join(" "));
  const scopes = topicScopes(clauses).map(words => new Set(words.filter(word => !repairTerms.has(word))));
  let best: Ranked | undefined;
  let bestScore = 0;
  let ambiguous = false;
  for (const candidate of ranked) {
    const { decision, outcomes } = candidate.reminder;
    if (!candidate.reports || !decision.supersedesDecisionId || repairs.some(group => group.decision.id === decision.id) ||
        !outcomes.some(report => report.decision.id !== decision.id)) continue;
    if (!asksForHistory) {
      // Naming both choices (e.g. CSV and JSONL) also requests the two versions.
      // Their common subject alone cannot establish that comparison.
      const previous = outcomes.find(report => report.decision.id === decision.supersedesDecisionId)?.decision;
      if (!previous) continue;
      const before = taskTerms(previous.text);
      const after = taskTerms(decision.text);
      if (![...before].some(term => !after.has(term) && requested.has(term)) ||
          ![...after].some(term => !before.has(term) && requested.has(term))) continue;
    }
    const names = (decision.text.match(/\b\p{Lu}[\p{L}\p{N}]+/gu) ?? []).flatMap(taskWords);
    // Score a single named subject at a time. Words scattered across a repair
    // request and another fixture do not identify the other fixture's history.
    const score = Math.max(0, ...scopes.map(terms => {
      const shared = overlap(terms, decision.text);
      const named = names.some(name => terms.has(name));
      return named || shared >= 2 ? shared + Number(named) : 0;
    }));
    if (score > bestScore) { best = candidate; bestScore = score; ambiguous = false; }
    else if (score === bestScore && best?.reminder.decision.id !== decision.id) ambiguous = true;
  }
  if (best && !ambiguous) return [best.reminder, ...repairs];
}

// When comparing the sources of multiple checks, prefer the decision that owns
// matching observations. A later task to fix the lookup may reuse the same title words.
function decisionForReportQuestion(ranked: readonly Ranked[], question: string) {
  if (!/\b(?:checks|results|outcomes|tests)\b/iu.test(question) ||
      !/\b(?:report IDs?|(?:one|same|single|shared|separate|different|two|multiple) reports?)\b/iu.test(question)) return;
  const subject = taskTerms(question.replace(/\b(?:(?:normal|delegated|opening|brain)\s+)+lookup\b/giu, ""));
  const candidates = ranked.flatMap(({ reminder, reports }) => {
    if (!reports) return [];
    const title = reminder.decision.text;
    const terms = new Set([...taskTerms(title)].filter(term => subject.has(term) && !reportQueryWords.has(term)));
    if (terms.size < 2) return [];
    const support = reminder.outcomes.filter(report => report.decision.id === reminder.decision.id)
      .map(report => overlap(terms, report.entry.text)).sort((a, b) => b - a);
    if (!support[1]) return [];
    const names = new Set((title.match(/\b\p{Lu}[\p{L}\p{N}]+/gu) ?? []).flatMap(taskWords).filter(term => terms.has(term)));
    return [{ reminder, names: names.size, support: support[1] }];
  }).sort((a, b) => b.names - a.names || b.support - a.support);
  const [first, second] = candidates;
  if (first && (!second || first.names !== second.names || first.support !== second.support)) return first.reminder;
}

const sourceChatReference = /\b(?:(?:the )?(?:chat|thread|conversation) (?:that |which )?(?:opened|created|started) this (?:one|chat|thread|conversation)|(?:from|in|of|about|within) (?:the|our|my) (?:parent|source|opening|originating|original|previous|last) (?:chat|thread|conversation))\b/iu;
const originalChatReference = /\b(?:from|in|of|about|within) (?:the|our|my) original (?:chat|thread|conversation)\b/giu;
const sourceRecallWords = new Set("updated both lesson opening original parent source opened created started one chat thread conversation result finding outcome latest trial direction changed tell summarize summary learn learned learnings give concrete two carried carry forward remember remembered".split(" "));

export function refersToOpeningChat(prompt: string | readonly string[]) {
  const clauses = typeof prompt === "string" ? promptClauses(prompt) : prompt;
  return clauses.some(clause => sourceChatReference.test(clause));
}

function recordsFromChat(entries: readonly ProjectMemoryEntry[], sourceId: string) {
  const ids = new Set(entries.filter(entry => entry.sourceType === "codex-chat" && entry.sourceId === sourceId)
    .map(entry => entry.relatedDecisionId ?? entry.id));
  const versions = new Map<string, Set<string>>();
  function link(id: string, other: string) {
    const linked = versions.get(id) ?? new Set<string>();
    linked.add(other);
    versions.set(id, linked);
  }
  for (const entry of entries) {
    if (entry.kind !== "decision") continue;
    for (const other of [entry.supersedesDecisionId, entry.supersededByDecisionId]) {
      if (other) { link(entry.id, other); link(other, entry.id); }
    }
  }
  // A decision from the source chat can later be revised on the Brain page or in another chat.
  for (const id of ids) for (const version of versions.get(id) ?? []) ids.add(version);
  return entries.filter(entry => ids.has(entry.relatedDecisionId ?? entry.id));
}

// A historical question can describe the original plan from several chats away.
// Match its saved test scope, independently of delivery instructions and later tasks about the lookup.
function planningRevisionRecords(entries: readonly ProjectMemoryEntry[], clauses: readonly string[],
  excludeSourceId?: string, preferredSourceId?: string) {
  const transition = /\bplanning\b[^.!?]*?\bto\s+(?:(?:actually|asking (?:you|us) to)\s+)?(?:run(?:ning)?|execut(?:e|ing))\b/iu;
  const questions = clauses.map(clause => clause.replace(/^also[,\s]+/iu, ""))
    .filter(clause => isChatRecallQuestion(clause) || transition.test(clause));
  const question = questions.join(" ");
  const explicit = questions.some(clause => transition.test(clause));
  // The topic can be in the question and the request for its predecessor in the next sentence.
  const asksForPredecessor = clauses.some(clause =>
    /\b(?:earlier|original|previous) (?:decision|instruction|plan) (?:that )?(?:it|we) (?:replaced|superseded)\b/iu.test(clause) ||
    /\b(?:what|which) (?:decision|instruction|plan) did (?:it|this|that) (?:replace|supersede)\b/iu.test(clause));
  if (!explicit && !asksForPredecessor && !/\b(?:updated decision|chang(?:e|ed) (?:their|our|your|my) minds?)\b/iu.test(question)) return;
  if (/\b(?:both|each) (?:decisions|topics)|\bdecisions for\b/iu.test(question)) return;
  const topic = taskTerms(question.replace(originalChatReference, "").replace(
    /\b(?:switch(?:ed)?|mov(?:e|ed)|chang(?:e|ed)|planning|running|executing|actually|asking|updated|operator|minds?|recorded|success|lessons?|outcomes?)\b/giu, ""));
  const decisions = new Map(entries.filter(entry => entry.kind === "decision").map(entry => [entry.id, entry]));
  const retired = new Set([...decisions.values()].map(entry => entry.supersedesDecisionId));
  const candidates = [];
  for (const decision of decisions.values()) {
    if (!decision.supersedesDecisionId || retired.has(decision.id) || decision.supersededByDecisionId ||
        !usable(decision, excludeSourceId) || !planningRevisionLines(decision).length) continue;
    const plan = decisions.get(decision.supersedesDecisionId);
    if (!plan || !usable(plan, excludeSourceId)) continue;
    const scope = scopeFromPlanningDecision(plan.text) ?? "";
    const matched = overlap(topic, scope);
    if (explicit ? (topic.size && !matched) : matched < 2) continue;
    candidates.push({ decision, plan, matched });
  }
  if (!candidates.length) return;
  const best = Math.max(...candidates.map(candidate => candidate.matched));
  const tied = candidates.filter(candidate => candidate.matched === best);
  const local = tied.filter(({ decision, plan }) => decision.sourceId === preferredSourceId || plan.sourceId === preferredSourceId);
  const selected = local.length ? local : tied;
  if (selected.length > 2) return;
  const ids = new Set(selected.flatMap(({ decision, plan }) => [decision.id, plan.id]));
  // Leave a more specific or additional named subject to the ordinary topic ranking.
  const covered = taskTerms(selected.map(({ decision, plan }) => plan.text + " " + decision.text).join(" "));
  const outside = new Set([...topic].filter(term => !covered.has(term) && !reportQueryWords.has(term) &&
    !["exercise", "instruction", "replace", "replaced", "supersede", "superseded"].includes(term)));
  if (outside.size) {
    const observed = new Set(entries.filter(entry => entry.relatedDecisionId && usable(entry, excludeSourceId)).map(entry => entry.relatedDecisionId));
    for (const other of decisions.values()) {
      if (ids.has(other.id) || retired.has(other.id) || other.supersededByDecisionId || !observed.has(other.id) || !usable(other, excludeSourceId)) continue;
      const names = (other.text.match(/\b\p{Lu}[\p{L}\p{N}]+/gu) ?? []).flatMap(taskWords);
      if (overlap(outside, other.text) >= 2 || names.some(name => outside.has(name))) return;
    }
  }
  const records = entries.filter(entry => ids.has(entry.relatedDecisionId ?? entry.id) && usable(entry, excludeSourceId));
  const reminders = selected.flatMap(({ decision, plan }) => {
    const outcomes = records.filter(entry => entry.relatedDecisionId === decision.id || entry.relatedDecisionId === plan.id)
      .map(entry => ({ entry, decision: entry.relatedDecisionId === decision.id ? decision : plan }));
    return outcomes.length ? [{ decision, outcomes }] : [];
  });
  if (reminders.length) return { records, reminders };
}

const reportQueryWords = new Set([
  ...sourceRecallWords, ...recallWords,
  ..."memory recall know say show info information recap recapped repeat repeated duplicate restated rerun retest execution executed count total".split(" "),
]);

function reportContributionReminder(
  records: readonly ProjectMemoryEntry[], repeats: readonly RepeatedOutcome[], prose: string, excludeSourceId?: string,
  versionedDecision?: ProjectMemoryEntry,
): SimilarWorkReminder | undefined {
  const asksForHistory = /\b(?:repeat(?:ed|ing)?|duplicat(?:e|ed)|restat(?:ed|ement)|recap(?:ped)?)\b/iu.test(prose);
  const named = /\b(?:repeated|duplicate|restated)\s+(?!(?:report|result)\b)([^,.!?]{1,100}?)\s+(?:reports?|results?)\b/iu.exec(prose);
  const topic = (named?.[1] ?? prose).replace(/\b(?:the )?brain\s+(?:remember|recall|know|say)s?\b/giu, "");
  const subject = new Set(taskWords(versionedDecision?.text ?? topic).filter(word => !reportQueryWords.has(word)));
  const asked = taskTerms(topic);
  if (!subject.size) return;
  const eligible = records.filter(entry => usable(entry, excludeSourceId));
  const predecessor = versionedDecision && eligible.find(entry => entry.id === versionedDecision.supersedesDecisionId);
  const priorTerms = taskTerms(predecessor?.text ?? "");
  const replacementTerms = new Set([...subject].filter(term => !priorTerms.has(term)));
  const histories = outcomeRecapHistories(eligible, repeats.filter(pair => usable(pair.repeat, excludeSourceId)));
  const candidates = histories.map(history => {
    const matched = overlap(subject, history.original.text);
    // A generic question may name only the feature. A shared format such as CSV
    // on its own does not identify a particular test.
    const names = (history.original.text.match(/\b\p{Lu}\p{Ll}[\p{L}\p{N}]*/gu) ?? []).flatMap(taskWords);
    const namedSubject = names.some(word => subject.has(word) && asked.has(word));
    return { history, matched, namedSubject, fact: outcomeFactKey(history.original) };
  }).filter(candidate => versionedDecision
    // A standalone execution needs both the named subject and a distinguishing
    // decision term, such as its format, before it can supplement a mixed answer.
    ? candidate.namedSubject && candidate.matched >= 2 && overlap(replacementTerms, candidate.history.original.text) > 0
    : (candidate.matched >= 2 || candidate.namedSubject) &&
      (candidate.matched === subject.size || (asksForHistory && !named)))
    .sort((a, b) => b.matched - a.matched);
  const best = candidates[0];
  if (!best || candidates.some(other => other.matched === best.matched && other.fact !== best.fact)) return;
  const { rerun } = best.history;
  return { decision: rerun, outcomes: [{ entry: rerun, decision: rerun }], recapHistory: best.history };
}

export type ResultObservation = { label: string; entry: ProjectMemoryEntry };

/** The UI can show a partial timeline. Only a distinct command receipt identifies a new execution. */
export function searchResultHistory(entries: readonly ProjectMemoryEntry[], query: string, repeats: readonly RepeatedOutcome[] = []) {
  if (!/\b(?:re-?runs?|ran again|repeat(?:ed|ing)?|recaps?|restated|result history)\b/iu.test(query)) return;
  const subject = new Set(taskWords(query).filter(word => !reportQueryWords.has(word)));
  if (!subject.size) return;
  const facts = new Map<string, ProjectMemoryEntry[]>();
  for (const entry of entries) {
    if (entry.kind === "decision" || !usable(entry)) continue;
    const key = outcomeFactKey(entry);
    const fact = facts.get(key);
    if (fact) fact.push(entry);
    else facts.set(key, [entry]);
  }
  const recaps = new Map<string, ProjectMemoryEntry[]>();
  for (const { original, repeat } of repeats) {
    if (repeat.outcomeRunId || outcomeFactKey(original) !== outcomeFactKey(repeat)) continue;
    const list = recaps.get(original.id);
    if (list) list.push(repeat);
    else recaps.set(original.id, [repeat]);
  }
  const candidates: { matched: number; timeline: ResultObservation[] }[] = [];
  const order = (a: ProjectMemoryEntry, b: ProjectMemoryEntry) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id);
  for (const fact of facts.values()) {
    const text = fact[0].text;
    const matched = overlap(subject, text);
    const names = (text.match(/\b\p{Lu}\p{Ll}[\p{L}\p{N}]*/gu) ?? []).flatMap(taskWords);
    if (matched < 2 && !names.some(name => subject.has(name))) continue;
    const scopes = new Set(fact.map(entry => entry.relatedDecisionId).filter(id => id !== null));
    for (const scope of scopes.size > 1 ? [...scopes, null] : [null]) {
      const observations = (scopes.size > 1 ? fact.filter(entry => entry.relatedDecisionId === scope) : fact).sort(order);
      const timeline: ResultObservation[] = [];
      for (const [index, entry] of observations.entries()) {
        const label = index === 0 ? "Original result" : isExecutedReport(entry) ? "Executed rerun · 1 new result" : "Separate report · execution unverified";
        timeline.push({ label, entry });
        for (const repeat of recaps.get(entry.id) ?? []) timeline.push({ label: "Repeated report · 0 new results", entry: repeat });
      }
      if (timeline.length > 1) candidates.push({ matched, timeline: timeline.sort((a, b) => order(a.entry, b.entry)) });
    }
  }
  candidates.sort((a, b) => b.matched - a.matched);
  if (candidates[0] && candidates[0].matched !== candidates[1]?.matched) return candidates[0].timeline;
}

function requestedCountedRuns(records: readonly ProjectMemoryEntry[], prose: string, repeats: readonly RepeatedOutcome[]) {
  const times = new Set(prose.match(/\b\d{1,2}:\d{2}\b/gu)?.map(time => time.padStart(5, "0")));
  if (!times.size && !/\b(?:assertions?|counts?|totals?|re-?runs?|retellings?|confirmations?|executions?)\b/iu.test(prose)) return;
  const words = new Set(prose.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const candidates = countedRunHistories(records).map(history => {
    const subject = new Set(countedSuiteWords(history[0].run.check));
    const matched = [...subject].filter(word => words.has(word)).length;
    if (!matched || (subject.size > 1 && matched < 2)) return;
    const retellings = suiteRetellings(history[0].run.check, repeats)
      .filter(entry => !times.size || times.has(entry.at.slice(11, 16))).slice(0, 2);
    let runs = times.size ? history.filter(({ run }) => times.has(run.at.slice(11, 16))) : recentCountedRuns(history, retellings);
    if (!runs.length && retellings.length) runs = history.filter(({ run }) => run.at <= retellings[0].at).slice(-1);
    if (runs.length) return { runs: runs.slice(-4), matched, retellings };
  }).filter(candidate => candidate !== undefined).sort((a, b) => b.matched - a.matched);
  if (candidates.length && candidates[1]?.matched !== candidates[0].matched) return candidates[0];
}

/** Search full saved project evidence, including decisions outside the bounded startup briefing. */
export function findSimilarWork(
  entries: readonly ProjectMemoryEntry[], prompt: string, excludeSourceId?: string, preferredSourceId?: string,
  savedRepeats: readonly RepeatedOutcome[] = [],
): SimilarWorkReminder[] {
  const clauses = promptClauses(prompt);
  const sourceId = refersToOpeningChat(clauses) ? preferredSourceId : undefined;
  const sourceQuery = !!sourceId;
  const prose = clauses.map(clause => sourceQuery ? clause.replace(sourceChatReference, "") : clause).join(" ");
  const query = taskTerms(prose);
  if (sourceQuery) for (const term of sourceRecallWords) query.delete(term);
  const sourceSummary = sourceQuery && query.size === 0 && /\b(?:decid(?:e|ed)|decisions?|choices?|lessons?|worked|failed|results?|outcomes?|direction)\b/iu.test(prose);
  if (!query.size && !sourceSummary) return [];
  const repeats = [...savedRepeats];
  const available = recallableProjectEntries(entries, repeats);
  const sourceRecords = sourceId ? recordsFromChat(available, sourceId) : available;
  // "The chat that opened this one" names the sender. "In the original chat" can describe the saved test.
  const namesSender = clauses.some(clause => sourceChatReference.test(clause.replace(originalChatReference, "")));
  const revision = planningRevisionRecords(namesSender ? sourceRecords : available, clauses, excludeSourceId, preferredSourceId);
  const records = revision?.records ?? sourceRecords;
  const contribution = reportContributionReminder(records, repeats, prose, excludeSourceId);
  if (contribution) return [contribution];
  if (!revision && !sourceQuery && query.size < 2) return [];
  const continuingSource = !sourceQuery && preferredSourceId && /\b(?:continu(?:e|ing)|resum(?:e|ing)|revisit(?:ing)?|pick(?:ing)? (?:back )?up|return(?:ing)? to)\b/iu.test(prose)
    ? new Set(recordsFromChat(records, preferredSourceId).filter(entry => entry.kind === "decision").map(entry => entry.id)) : undefined;
  const matches: SimilarWorkReminder[] = revision?.reminders ??
    matchingReminders(records, clauses, query, excludeSourceId, sourceQuery, continuingSource);
  const versionHistory = matches.find(group => group.decision.supersedesDecisionId && !group.repair);
  if (versionHistory && matches.some(group => group.repair) && /\bre-?runs?\b/iu.test(prose)) {
    const execution = reportContributionReminder(records, repeats, prose, excludeSourceId, versionHistory.decision);
    if (execution) matches.push(execution);
  }
  const eligible = records.filter(entry => usable(entry, excludeSourceId));
  const counted = requestedCountedRuns(eligible, prose, repeats.filter(pair => usable(pair.repeat, excludeSourceId)));
  if (counted) {
    const { runs, retellings } = counted;
    const evidence = { countedHistory: runs, countedRetellings: retellings };
    const reports = new Set(runs.map(item => item.entry.id));
    const index = matches.findIndex(match => match.outcomes.some(({ entry }) => reports.has(entry.id)));
    if (index >= 0) matches[index] = { ...matches[index], ...evidence };
    else {
      const { entry } = runs[0];
      const decision = eligible.find(item => item.id === entry.relatedDecisionId) ?? entry;
      matches.unshift({ decision, outcomes: [{ entry, decision }], ...evidence });
    }
  }
  if (!matches.length) return [];
  const countsRequested = /\b(?:how many|number of|counts?|totals?)\b/iu.test(clauses.join(" "));
  // A reminder quotes only a few observations. Count the full eligible history of the selected decision.
  const summaries = summarizeDecisionOutcomes(eligible);
  const fitted = fitReminders(matches.map(match => {
    const summary = summaries.get(match.decision.id);
    if (!summary) return match;
    const { worked, didNotWork, sourceReports } = summary;
    if (!countsRequested && worked + didNotWork <= sourceReports) return match;
    return { ...match, outcomeCounts: { worked, didNotWork, sourceReports } };
  }));
  if (/\b(?:changed?|replace(?:d|ment)?|supersede(?:d)?|previous(?:ly)?|earlier|original(?:ly)?|before|switch(?:ed)? from)\b/iu.test(prose)) {
    // An untried predecessor has no report to bring its wording into the reminder.
    // Add it after reserving the evidence and space for every requested topic.
    for (const [index, group] of fitted.entries()) {
      const id = group.decision.supersedesDecisionId;
      if (!id || group.outcomes.some(report => report.decision.id === id)) continue;
      const prior = records.find(entry => entry.id === id && entry.kind === "decision");
      if (!prior || !usable(prior, excludeSourceId)) continue;
      fitted[index] = { ...group, earlierDecision: prior };
      if (renderReminders(fitted).length > REMINDER_LIMIT) fitted[index] = group;
    }
  }
  return fitted;
}

function matchingReminders(records: readonly ProjectMemoryEntry[], clauses: string[], query: Set<string>,
  excludeSourceId: string | undefined, sourceQuery: boolean, continuingSource?: ReadonlySet<string>): SimilarWorkReminder[] {
  // A named task within one clause is stronger evidence than terms scattered across a multi-topic request.
  const phrases = new Set(clauses.flatMap(taskPhrases));
  const matchesPhrase = (text: string) => taskPhrases(text).some(phrase => phrases.has(phrase));
  const decisions = new Map<string, ProjectMemoryEntry>();
  const retired = new Set<string>();
  const outcomes = new Map<string, ProjectMemoryEntry[]>();
  const ranked: Ranked[] = [];
  const histories = repairHistories(records, entry => usable(entry, excludeSourceId));
  const requestedRepairs = requestedRepairReminders(histories, query, clauses);
  for (const entry of records) {
    if (entry.kind === "decision") {
      if (entry.supersedesDecisionId) retired.add(entry.supersedesDecisionId);
      if (entry.supersededByDecisionId) retired.add(entry.id);
      decisions.set(entry.id, entry);
    } else if (usable(entry, excludeSourceId)) {
      if (entry.relatedDecisionId) {
        const related = outcomes.get(entry.relatedDecisionId) ?? [];
        related.push(entry);
        outcomes.set(entry.relatedDecisionId, related);
      } else {
        const matched = overlap(query, entry.text);
        if (matched) ranked.push({
          reminder: { decision: entry, outcomes: [{ entry, decision: entry }] },
          titles: [entry.text], phraseMatch: matchesPhrase(entry.text), score: matched >= 2 ? 2 * matched : 0, at: entry.at,
        });
      }
    }
  }

  for (const decision of decisions.values()) {
    if (retired.has(decision.id) || !usable(decision, excludeSourceId)) continue;
    const reports: ScoredOutcome[] = [];
    const titles: string[] = [];
    const visited = new Set<string>();
    let score = sourceQuery && !query.size ? 1 + Number(!!decision.supersedesDecisionId) : 0;
    let phraseMatch = false;
    let version: ProjectMemoryEntry | undefined = decision;
    while (version && !visited.has(version.id)) {
      visited.add(version.id);
      if (usable(version, excludeSourceId)) {
        titles.push(version.text);
        const topic = overlap(query, version.text);
        if (topic >= (sourceQuery ? 1 : 2)) {
          score = Math.max(score, 3 * topic);
          phraseMatch ||= matchesPhrase(version.text);
        }
        for (const entry of outcomes.get(version.id) ?? []) {
          const matched = overlap(query, entry.text);
          // A lone shared product name or a generic "tests passed" cannot establish a similar task.
          if (matched >= 2 && (topic > 0 || matched >= 3)) {
            score = Math.max(score, 2 * matched + Math.min(topic, 2));
            phraseMatch ||= matchesPhrase(entry.text);
          }
          reports.push({ entry, decision: version, current: version.id === decision.id, matched });
        }
      }
      version = version.supersedesDecisionId ? decisions.get(version.supersedesDecisionId) : undefined;
    }
    if (!reports.length || (!score && !titles.some(title => overlap(query, title)))) continue;
    reports.sort(betterReport);
    const evidence = [
      ...selectReports(reports.filter(report => report.current)),
      ...selectReports(reports.filter(report => !report.current)),
    ].map(report => ({ entry: report.entry, decision: report.decision }));
    const at = evidence.reduce((last, r) => r.entry.at > last ? r.entry.at : last, decision.at);
    ranked.push({ reminder: { decision, outcomes: evidence }, titles, reports, phraseMatch, score, at });
  }
  const byRoot = new Map(ranked.map(candidate => [candidate.reminder.decision.id, candidate.reminder]));
  for (const repair of histories) {
    const topic = repair.decision.kind === "decision" ? overlap(query, repair.decision.text) : 0;
    let score = topic >= 2 ? 3 * topic : 0;
    let phraseMatch = topic >= 2 && matchesPhrase(repair.decision.text);
    for (const { entry } of repair.outcomes) {
      const matched = overlap(query, entry.text);
      if (matched >= 2) {
        score = Math.max(score, 2 * matched + Math.min(topic, 2));
        phraseMatch ||= matchesPhrase(entry.text);
      }
    }
    if (!score) continue;
    const members = new Set(repair.outcomes.map(step => step.entry.id));
    const otherReports = byRoot.get(repair.decision.id)?.outcomes.filter(report => !members.has(report.entry.id)) ?? [];
    const reminder = { decision: repair.decision, repair, outcomes: [...repair.outcomes, ...otherReports] };
    ranked.push({ reminder, titles: [repair.decision.text], score, phraseMatch, at: repair.outcomes.at(-1)!.entry.at });
  }
  // Source provenance resolves equally relevant continuations after matching the named topic.
  const preferred = new Set(continuingSource ? ranked.filter(candidate => continuingSource.has(candidate.reminder.decision.id) &&
    candidate.titles.some(title => overlap(query, title) >= 2)) : []);
  ranked.sort((a, b) => Number(b.phraseMatch) - Number(a.phraseMatch) || b.score - a.score ||
    Number(preferred.has(b)) - Number(preferred.has(a)) || Number(!!b.reminder.repair) - Number(!!a.reminder.repair) ||
    b.at.localeCompare(a.at) || a.reminder.decision.id.localeCompare(b.reminder.decision.id));
  const versioned = versionWithRepairs(ranked, requestedRepairs, clauses);
  const mixed = distinctTopics(ranked, decisionSubjectScopes(clauses));
  // Show both source quotes when the note is a top match. A general request
  // for evidence must not promote a note about a less relevant task.
  const question = clauses.join(" ");
  const reportDecision = decisionForReportQuestion(ranked, question);
  if (!versioned && reportDecision && !mixed?.some(group => group.decision.id === reportDecision.decision.id)) return [reportDecision];
  const times = question.match(/\b\d{1,2}:\d{2}\b/gu) ?? [];
  const asksForSources = /\b(?:sources?|evidence|provenance|independent(?:ly)?|project notes?|corroborat\w*)\b/iu.test(question);
  if (asksForSources || times.length) {
    for (const { reminder: { decision }, reports, score, phraseMatch } of ranked) {
      if (!versioned && (!score || score !== ranked[0].score || phraseMatch !== ranked[0].phraseMatch)) break;
      if (decision.sourceType !== "project-note" || !decision.workedReportIds?.length || !reports) continue;
      if (versioned) {
        // The full question also names an independent decision. Rank supporting
        // notes against the requested repair whose rerun they describe.
        const subject = taskTerms(decision.text);
        if (!requestedRepairs.some(group => {
          const rerun = group.repair!.outcomes.at(-1)!.entry;
          return overlap(subject, rerun.text) >= 2 && [...taskTerms(rerun.text)].some(term => subject.has(term) && query.has(term));
        })) continue;
      }
      const direct = reports.filter(report => report.decision.id === decision.id);
      const note = direct.find(({ entry }) => entry.sourceType === "project-note" && entry.kind === "worked" && overlap(query, entry.text) >= 2 &&
        (!times.length || times.some(time => entry.text.includes(time))));
      const cited = direct.filter(({ entry }) => decision.workedReportIds?.includes(entry.id));
      if (note && cited.length) {
        const sources = { decision, outcomes: [note, ...cited] };
        if (versioned) return [...versioned, sources];
        if (mixed?.some(group => group.decision.id === decision.id)) {
          return mixed.map(group => group.decision.id === decision.id ? sources : group);
        }
        const covered = taskTerms([decision.text, note.entry.text, ...cited.map(report => report.entry.text)].join(" "));
        const shared = new Set([...covered].filter(term => query.has(term)));
        const missing = new Set([...query].filter(term => !covered.has(term)));
        const repair = requestedRepairs.find(history => history.decision.id !== decision.id &&
          history.outcomes.some(({ entry }) => overlap(shared, entry.text) >= 2 && overlap(missing, entry.text) > 0));
        return repair ? [sources, repair] : [sources];
      }
    }
  }
  if (versioned) return versioned;
  // A single named repair is complete. An unrelated or repeated observation obscures its provenance.
  if (requestedRepairs.length && !mixed) return requestedRepairs;
  // A request for two current decisions may also ask about fixes. Two repairs on
  // just one of those subjects must not displace the other decision.
  const asksForDecisions = /\b(?:decisions|decided|choices|(?:current|latest) (?:choice|decision|direction))\b/iu.test(clauses.join(" "));
  if (mixed && (!requestedRepairs.length || asksForDecisions || mixed.every(group => group.decision.supersedesDecisionId))) {
    return mixed;
  }
  if (requestedRepairs.length === 2) return requestedRepairs;
  const first = requestedRepairs[0] ?? ranked.find(candidate => candidate.score > 0)?.reminder;
  if (!first) return [];
  const seen = new Set(first.outcomes.map(({ entry }) => entry.id));
  const others = ranked.filter(({ reminder, score }) => score > 0 && reminder.decision.id !== first.decision.id && reminder.decision.text !== first.decision.text &&
    (!(first.repair || reminder.repair) || !reminder.outcomes.some(({ entry }) => seen.has(entry.id))));
  let second = mixed?.find(group => group.decision.id !== first.decision.id &&
    !group.outcomes.some(({ entry }) => seen.has(entry.id))) ?? others[0]?.reminder;
  const firstKind = first.outcomes[0].entry.kind;
  if (first.outcomes.every(({ entry }) => entry.kind === firstKind)) {
    const matchedTopic = taskTerms([first.decision.text, ...first.outcomes.map(({ entry }) => entry.text)].join(" "));
    for (const term of matchedTopic) if (!query.has(term)) matchedTopic.delete(term);
    // Include a contrary standalone observation only when its task terms also match the first result.
    const contrary = others.find(({ reminder }) => reminder.outcomes.some(({ entry }) =>
      entry.kind !== firstKind && overlap(matchedTopic, entry.text + " " + reminder.decision.text) >= 2));
    if (contrary) second = contrary.reminder;
  }
  return second ? [first, second] : [first];
}

const sources = { "codex-chat": "Codex chat", jarvis: "Vivienne", creator: "Website Creator", "project-note": "project notes", "brain-review": "Brain review" };
function evidenceLine(label: string, entry: ProjectMemoryEntry, compact: boolean, attribution = entry.at.slice(0, 10)) {
  const source = entry.sourceType === "codex-chat" && entry.sourceLabel === "Assistant report" ? "Codex assistant report" : sources[entry.sourceType];
  const quote = compact ? "“" + entry.text + "”" : JSON.stringify(entry.text);
  return label + " (" + source + ", " + attribution + ") " + quote;
}

export function recapHistoryLines({ original, recap, rerun }: OutcomeRecapHistory, compact = false) {
  const quote = (label: string, entry: ProjectMemoryEntry) => evidenceLine(label, entry, compact,
    new Date(entry.at).toISOString().slice(0, 16).replace("T", " ") + " UTC");
  return [
    quote("Previously saved result", original),
    quote("Repeated report added 0 new results", recap),
    quote("Executed rerun added 1 new result", rerun),
    "Run ID: " + rerun.outcomeRunId,
  ];
}

function reminderLines({ decision, earlierDecision, outcomes, repair, outcomeCounts, recapHistory, countedHistory, countedRetellings }: SimilarWorkReminder,
  compact: boolean, includeRepairReceipt: boolean) {
  if (recapHistory) return recapHistoryLines(recapHistory, compact);
  const quote = (label: string, entry: ProjectMemoryEntry) => evidenceLine(label, entry, compact);
  const lines = repair ? repairHistoryLines(repair, quote, includeRepairReceipt)
    : decision.kind === "decision" ? [quote("Current decision", decision)] : [];
  if (outcomeCounts) lines.splice(1, 0, `Current decision outcomes: ${formatDecisionOutcomeCounts(outcomeCounts)}.`);
  lines.push(...planningRevisionLines(decision));
  const linked = new Set(repair?.outcomes.map(({ entry }) => entry.id));
  const byVersion = outcomes.filter(({ entry }) => !linked.has(entry.id))
    .sort((a, b) => Number(b.decision.id === decision.id) - Number(a.decision.id === decision.id));
  for (const { entry, decision: tried, related } of byVersion) {
    const earlier = tried.id !== decision.id;
    if (earlier && tried.kind === "decision") {
      const prior = quote(related ? "Related decision" : "Earlier decision", tried);
      if (!lines.includes(prior)) lines.push(prior);
    }
    const label = entry.kind === "worked" ? "Worked" : "Did not work";
    const scope = related ? (tried.kind === "decision" ? "Related work — " : "Standalone report — ") : earlier ? "Earlier version only — " : "";
    const attribution = evidenceAttribution(entry, tried) + formatOutcomeReportId(entry);
    lines.push(evidenceLine(scope + label, entry, compact, attribution));
  }
  if (countedHistory) lines.push(...countedRunHistoryLines(countedHistory));
  if (countedRetellings) lines.push(...countedRetellings.map(suiteRetellingLine));
  if (earlierDecision) lines.push(quote("Earlier decision", earlierDecision));
  return lines;
}

const REMINDER_LIMIT = 5_400;

function renderReminders(reminders: readonly SimilarWorkReminder[]): string {
  const groups = reminders.filter(reminder => reminder.outcomes.length);
  if (!groups.length) return "";
  // A time-specific lookup already selected its receipts, including any later confirmations.
  const includeRepairReceipt = !groups.some(group => group.countedHistory?.length);
  const render = (compact: boolean) => "Similar work in this project\n" +
    groups.map(reminder => reminderLines(reminder, compact, includeRepairReceipt).join("\n")).join("\n\n");
  const standard = render(false);
  // All admitted statements are single-line text. Typographic quotes preserve
  // the complete statement when JSON escaping would consume the display budget.
  return standard.length <= REMINDER_LIMIT ? standard : render(true);
}

function fitReminders(reminders: readonly SimilarWorkReminder[]): SimilarWorkReminder[] {
  const groups = reminders.filter(group => group.outcomes.length);
  if (renderReminders(groups).length <= REMINDER_LIMIT) return groups;

  // Reserve each topic's primary evidence before spending space on other observations.
  const selected = groups.map(group => {
    const first = group.outcomes[0];
    const contrary = group.outcomes.find(report => report.entry.kind !== first.entry.kind);
    const core: readonly PriorOutcome[] = group.repair?.outcomes ?? (contrary ? [first, contrary] : [first]);
    const ids = new Set(core.map(report => report.entry.id));
    if (group.decision.supersedesDecisionId && !group.repair) {
      for (const id of [group.decision.id, group.decision.supersedesDecisionId]) {
        const version = group.outcomes.filter(report => !report.related && report.decision.id === id);
        if (!version.length) continue;
        ids.add(version[0].entry.id);
        const other = version.find(report => report.entry.kind !== version[0].entry.kind) ?? version[1];
        if (other) ids.add(other.entry.id);
      }
    }
    // A related failure and its fix come from the same secondary record.
    const keepRelated = core.some(report => report.related);
    return { ...group, outcomes: group.outcomes.filter(report => ids.has(report.entry.id) || (keepRelated && report.related)) };
  });
  if (renderReminders(selected).length > REMINDER_LIMIT) {
    // In a comparison of versions and repairs, the linked checks and complete
    // repair histories answer the question. Extra run receipts can be much longer.
    const histories = selected.filter(group => group.repair || (group.decision.supersedesDecisionId &&
      group.outcomes.some(report => report.decision.id === group.decision.supersedesDecisionId && !report.related)));
    if (histories.some(group => group.repair) && histories.some(group => !group.repair)) {
      let fitted: SimilarWorkReminder[] = histories.map(group => ({
        ...group, countedHistory: undefined, countedRetellings: undefined,
      }));
      if (renderReminders(fitted).length <= REMINDER_LIMIT) {
        for (const group of selected) {
          const index = histories.indexOf(group);
          const candidate = [...fitted];
          if (index < 0) candidate.push(group);
          else candidate[index] = group;
          if (renderReminders(candidate).length <= REMINDER_LIMIT) fitted = candidate;
        }
        return fitted;
      }
    }
    // Keep requested histories ahead of supplementary execution receipts and cited notes.
    const primary = selected.filter(group => group.repair || (!group.recapHistory && !group.decision.workedReportIds?.length));
    if (primary.length > 1 && primary.length < selected.length) {
      const fitted = fitReminders(primary);
      for (const [index, group] of groups.entries()) {
        if (!primary.includes(selected[index]) && renderReminders([...fitted, group]).length <= REMINDER_LIMIT) fitted.push(group);
      }
      return fitted;
    }
    // Fall back to one attributed observation per topic, in relevance order.
    // A recap needs its complete sequence and execution ID to be meaningful.
    const limited: SimilarWorkReminder[] = [];
    const admitted: SimilarWorkReminder[] = [];
    for (const group of selected) {
      const step = group.repair?.outcomes[0];
      const report = step && !step.earlier && step.decision.id !== group.decision.id
        ? { ...step, related: true as const } : step ?? group.outcomes[0];
      const minimum = group.recapHistory ? group : { decision: group.decision, outcomeCounts: group.outcomeCounts, outcomes: [report] };
      if (renderReminders([...limited, minimum]).length <= REMINDER_LIMIT) {
        limited.push(minimum);
        admitted.push(group);
      }
    }
    for (const [index, group] of admitted.entries()) {
      const previous = limited[index];
      limited[index] = group;
      if (renderReminders(limited).length > REMINDER_LIMIT) limited[index] = previous;
    }
    return limited;
  }
  const optional = groups.map((group, index) => {
    const saved = new Set(selected[index].outcomes.map(report => report.entry.id));
    const remaining = group.outcomes.filter(report => !saved.has(report.entry.id));
    const bundles = remaining.filter(report => !report.related).map(report => [report]);
    const related = remaining.filter(report => report.related);
    if (related.length) bundles.push(related);
    return bundles;
  });
  for (let round = 0; round < Math.max(...optional.map(queue => queue.length)); round++) {
    for (const [index, queue] of optional.entries()) {
      const bundle = queue[round];
      if (!bundle) continue;
      const group = selected[index];
      const previous = group.outcomes;
      group.outcomes = [...previous, ...bundle];
      if (renderReminders(selected).length > REMINDER_LIMIT) group.outcomes = previous;
    }
  }
  // Returning the fitted evidence ensures prompt receipts identify just what was shown.
  return selected;
}

export function formatSimilarWorkReminder(reminders: readonly SimilarWorkReminder[]): string {
  return renderReminders(fitReminders(reminders));
}
