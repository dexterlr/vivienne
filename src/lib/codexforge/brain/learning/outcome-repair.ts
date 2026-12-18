import { outcomeReportId } from "./decision-outcome-summary";
import type { ProjectMemoryEntry } from "./project-learning";
import { isStartupEvidenceText } from "./startup-evidence";
import { namedSectionRepairs, selectedOptionScopes } from "./chat-repair-sections";
import { isCountedCheckRun } from "./counted-check-run";
import { historicalOutcome } from "./chat-outcome-run";

type Entry = ProjectMemoryEntry;
type Evidence = { entry: Entry; words: Set<string>; subject?: Set<string>; time: number; message: string; clause: number };

// Newly recovered inline-code citations sit between existing clause IDs. Keep their source
// order without renumbering the passing result already retained from the same message.
const citedFixBase = 500_000_000;
const citationSlots = 2048;
export function citedFixOrdinal(nextClause: number, precedingCitations: number) {
  return citedFixBase + nextClause * citationSlots + precedingCitations + 1;
}

// These words describe a test report or an action, not the check that was repaired.
const generic = new Set(("a an and are as at be been before both but by can did do for from had has have i in into is it its " +
  "of on or our so than that the their them then there these they this those to was we were which will with without " +
  "after again all also applied approach by change changed check checks corrected earlier error errors fail failed failing fails failure " +
  "first fix fixed fixes for found issue last now observed only original pass passed passes passing previous problem " +
  "ran recorded regression relevant repair repaired reran rerun reruns resolved result results retry run running runs " +
  "same second smoke still succeeded successful suite suites test tested tests updated using verified worked working").split(/\s+/u));

function subjectWords(text: string) {
  const words = new Set<string>();
  for (let word of text.toLowerCase().match(/[\p{L}][\p{L}\p{N}_-]*/gu) ?? []) {
    if (word.length < 2 || generic.has(word)) continue;
    if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss")) word = word.slice(0, -1);
    if (!generic.has(word)) words.add(word);
  }
  return words;
}

function evidence(entry: Entry): Evidence {
  // Preserve explicit check names. "Atlas footer" and "Atlas header" must not be joined via "Atlas".
  const name = /\b(?:the|our|this|that|a|an)\s+([\w-]+(?:\s+[\w-]+){0,6}?)\s+(?:tests?|checks?|suites?)\b/iu.exec(entry.text)?.[1]
    ?? /^([\w-]+(?:\s+[\w-]+){0,6}?)\s+(?:tests?|checks?|suites?)\b/iu.exec(entry.text)?.[1];
  const checkName = entry.outcomeRunSubject ?? (name && !/\b(?:was|has|can|will|is|and|by|for|failed|passed|fixed)\b/iu.test(name) ? name : undefined);
  const subject = checkName ? subjectWords(checkName.replace(/[-_]/gu, " ")) : undefined;
  const ordinal = Number(/:(\d+)(?::v-[a-f0-9]{64})?$/u.exec(entry.id)?.[1] ?? -1);
  const clause = ordinal >= citedFixBase && referencedFixRun(entry.text) ? (ordinal - citedFixBase) / citationSlots - 1 : ordinal;
  return { entry, words: subjectWords(entry.text), subject, time: Date.parse(entry.at), message: outcomeReportId(entry), clause };
}

const tentative = /\b(?:should|could|might|would|will|maybe|plan to|hope to|proposed|recommend|for example|hypothetical|according to|project memory (?:says|shows|confirms)|last time|as previously reported)\b/iu;
const negated = /\b(?:not|never|didn['’]t|wasn['’]t|couldn['’]t|hasn['’]t)\s+(?:(?:actually|yet)\s+)?(?:fix|resolve|repair|correct|pass|succeed)/iu;

/** An applied change explicitly citing its failed execution. A conditional logging behavior
 * can follow an observed move, while a conditional or suggested change is not evidence. */
export function referencedFixRun(text: string): string | undefined {
  if (text.includes("?") || tentative.test(text)) return;
  const action = text.split(/\s+and\s+(?:now\s+)?(?:preserves|retains|records|reports|surfaces)\s+/iu, 1)[0];
  if (/\b(?:if|unless|maybe|possibly|apparently|not|never|proposed|suggested|alleged|example|hypothetical)\b/iu.test(action)) return;
  return /^(?:the|our) (?:[\w-]+ ){0,3}(?:fix|repair|correction) for (?:the )?(?:(?:original|failed) )?(?:run|execution) (exec-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}) (?:moved|changed|replaced|updated|removed|added|switched|restored|corrected)\s+\S/iu.exec(action)?.[1];
}

export function reportsAppliedFix(text: string): boolean {
  if (tentative.test(text) || negated.test(text) || text.includes("?") ||
      /\b(?:returned|recalled|retrieved|quoted) (?:a|the) report that\b/iu.test(text)) return false;
  // An observed correction must state an action. Merely saying "fixed" supplies no fix to recall.
  return !!referencedFixRun(text) || /\b(?:fixed|resolved|corrected|repaired|cleared)\b.+\b(?:by|with|after|using)\s+\S/iu.test(text) ||
    /^(?:(?:i|we)\s+(?:changed|replaced|updated|removed|added|switched|deferred)|[\w-]+ing)\s+.+\b(?:fixed|resolved|corrected|cleared|repaired)\b/iu.test(text) ||
    /\b(?:passed|succeeded)\s+(?:on (?:the )?re-?run\s+)?after\s+(?:(?:i|we) (?:changed|replaced|updated|removed|added|corrected|fixed)|changing|replacing|updating|removing|adding|correcting|fixing)\s+\S/iu.test(text) ||
    /^(?:(?:the|our|my) fix was to|fix(?: applied)?\s*:)\s+\S/iu.test(text);
}

function reportsPass(text: string) {
  // A summary of multiple executions cannot identify the one that verified a fix.
  if (historicalOutcome(text) || /\b(?:(?:runs|re-?runs|executions)\s+(?:(?:each|both|all)\s+)?|(?:each|every) (?:run|re-?run|execution)\s+)(?:passed|succeeded)\b/iu.test(text)) return false;
  if (/\b(?:passed|succeeded)\b[^.;!?]*\b(?:checks|tests|assertions|suites)\b\s*,?\s+and\b[^.;!?]*\b(?:passed|succeeded)\b/iu.test(text)) return false;
  return /\b(?:reruns?|re-runs?|reran|retested|retest|tests?|checks?|suite|lint|build|validation|verification)\b/iu.test(text) &&
    /\b(?:passed|succeeded|now passes|now succeeds)\b/iu.test(text) && !negated.test(text) && !tentative.test(text) &&
    !/\b(?:before|prior to)\s+(?:(?:the|this|our|my|that)\s+)?(?:fix|change|patch|correction|repair|we fixed|i fixed)\b/iu.test(text) &&
    !/\b(?:failed|failing|timed out|broke|regressed)\b/iu.test(text.replace(/\b(?:the|a|our) (?:previously )?failed (?=\w)/giu, ""));
}

// A fix and a pass in one statement can belong to different checks. Match the
// subject of the passing clause itself, and require the fix to precede that pass.
function combinedPassVerifies(failure: Evidence, report: Evidence) {
  const result = /\b(?:passed|succeeded|now passes|now succeeds)\b/iu.exec(report.entry.text);
  if (!result) return false;
  const beforePass = report.entry.text.slice(0, result.index);
  const clauses = beforePass.split(/[;,:]\s*|\b(?:and then|then|and|but|although|while)\s+/iu);
  const last = clauses.at(-1)!.trim();
  if (/\b(?:fixed|corrected|cleared|repaired|resolved)\b.+\bafter\b/iu.test(last)) return false;
  if (/^(?:(?:the|its|that)\s+)?(?:re-?run|retest|same check)$/iu.test(last)) return true;
  const passing = evidence({ ...report.entry, text: last + " " + result[0] });
  return scoreSubject(failure, passing) > 0;
}

export function failureRepairEvidence(entry: Entry, byId: ReadonlyMap<string, Entry>) {
  if (entry.kind !== "did-not-work" || !entry.repair) return undefined;
  const fix = byId.get(entry.repair.fixId), rerun = byId.get(entry.repair.rerunId);
  return fix?.kind === "worked" && rerun?.kind === "worked" ? { fix, rerun } : undefined;
}

function before(a: Evidence, b: Evidence) {
  return a.time < b.time || (a.time === b.time && a.entry.sourceId === b.entry.sourceId && a.message === b.message && a.clause < b.clause);
}

function shared(left: Set<string>, right: Set<string>) {
  let count = 0;
  for (const word of left) if (right.has(word)) count++;
  return count;
}

// A timed-out wait identifies the missing behavior. The successful setup preceding it
// (for example, loading the page) is not evidence that the awaited control appeared.
function waitTarget(failure: Entry) {
  const waited = /\btimed out (?:while )?waiting for\s+([^.,;!?]+)/iu.exec(failure.text);
  return waited ? subjectWords(waited[1].replace(/\s+to (?:appear|load|become visible)\b.*$/iu, "")) : undefined;
}

function namesTarget(words: Set<string>, text: string) {
  return words.size > 0 && shared(words, subjectWords(text)) === words.size;
}

function addressesWait(failure: Entry, fix: Entry, target = waitTarget(failure)) {
  return !target || namesTarget(target, fix.text) ||
    (!!failure.outcomeRunId && referencedFixRun(fix.text) === failure.outcomeRunId);
}

function verifiesWait(failure: Entry, fix: Entry, rerun: Entry) {
  const target = waitTarget(failure);
  const options = selectedOptionScopes(fix, rerun);
  if (!target) return options === undefined;
  if (!target.size || (!options && !addressesWait(failure, fix, target))) return false;
  const browser = /\b(?:edge|chrome|chromium|firefox|safari|webkit)\b/iu.exec(failure.text)?.[0];
  if (browser) target.add(browser.toLowerCase());
  if (/\bheadless\b/iu.test(failure.text)) target.add("headless");
  const describesTarget = (text: string) => namesTarget(target, text);
  if (options) return options.some(describesTarget);
  if (rerun.countedRuns && rerun.countedRuns.length > 1) return false;
  const receipt = rerun.countedRuns?.length === 1 ? rerun.countedRuns[0] : undefined;
  if (receipt) return isCountedCheckRun(receipt) && receipt.executionId === rerun.outcomeRunId &&
    Date.parse(receipt.at) > Date.parse(failure.at) &&
    (Date.parse(receipt.at) >= Date.parse(fix.at) || outcomeReportId(rerun) === outcomeReportId(fix)) &&
    !!receipt.passedChecks?.some(describesTarget);
  return rerun.text.split(/[;,.!?]|\b(?:and|but|while|although|whereas)\b/iu).some(clause =>
    describesTarget(clause) && reportsPass(clause) && !/\b(?:skipped|excluded|except|unverified)\b/iu.test(clause));
}

/** Return no target on a tie, including two equally plausible failures from the same conversation. */
function uniqueMatch<T>(candidates: Iterable<T>, score: (candidate: T) => number): T | undefined {
  let result: T | undefined, best = 0;
  for (const candidate of candidates) {
    const value = score(candidate);
    if (value > best) { best = value; result = candidate; }
    else if (value === best) result = undefined;
  }
  return result;
}

function scoreSubject(target: Evidence, report: Evidence) {
  if (differentCheck(target, report)) return 0;
  const sameChat = target.entry.sourceId === report.entry.sourceId && target.entry.sourceType === report.entry.sourceType;
  const sameDecision = target.entry.relatedDecisionId !== null && target.entry.relatedDecisionId === report.entry.relatedDecisionId;
  // An exit code says nothing about which suite failed. Match the name recorded by the
  // runner to the whole named check, never to incidental words in a fix or its explanation.
  if (target.entry.outcomeRunSubject || report.entry.outcomeRunSubject) {
    if (!target.subject?.size || !report.subject?.size || target.subject.size !== report.subject.size) return 0;
    return 4 * target.subject.size + Number(sameChat) + Number(sameDecision);
  }
  const common = shared(target.words, report.words);
  const exactName = target.subject?.size === 1 && report.subject?.size === 1 && shared(target.subject, report.subject) === 1;
  if (common < 2 && !(common === 1 && (sameChat || sameDecision || exactName))) return 0;
  return 4 * common + Number(sameChat) + Number(sameDecision);
}

function differentCheck(a: Evidence, b: Evidence) {
  if ((a.entry.outcomeRunSubject || b.entry.outcomeRunSubject) && a.subject?.size && b.subject?.size &&
      a.subject.size !== b.subject.size) return true;
  return !!(a.subject?.size && b.subject?.size && shared(a.subject, b.subject) < Math.min(a.subject.size, b.subject.size));
}

function multipleFailures(text: string) {
  // One "fixed" badge cannot certify a report about several different failed checks.
  return /\b(?:both|two|three|several|multiple|\d+) (?:\w+ ){0,2}(?:checks|tests|failures|errors)\b.+\band\b/iu.test(text) ||
    /\band\b.{1,90}\b(?:checks|tests|suites) (?:both )?(?:failed|broke|regressed)\b/iu.test(text) ||
    /\b(?:failed|timed out|broke)\b[^.!?;]*\band\b[^.!?;]*\b(?:failed|timed out|broke)\b/iu.test(text);
}

/** Project complete failure → fix → passing rerun chains from chat evidence, leaving the original records intact. */
export function linkFailureRepairs(source: readonly Entry[]): Entry[] {
  const entries = source.filter(entry => !entry.originalFailureId);
  const rows = entries.filter(e => (e.sourceType === "jarvis" || e.sourceType === "codex-chat") &&
    isStartupEvidenceText(e.text) && !tentative.test(e.text)).map(evidence).sort((a, b) =>
      a.time - b.time || a.message.localeCompare(b.message) || a.clause - b.clause || a.entry.id.localeCompare(b.entry.id));
  const failures: Evidence[] = [];
  const pending = new Map<string, { failure: Evidence; fix: Evidence }>();
  const { links: verified, individualFailures } = namedSectionRepairs(entries, multipleFailures, verifiesWait);
  const previous = new Map<string, Evidence>();
  const decisions = new Map(entries.filter(e => e.kind === "decision").map(e => [e.id, e]));
  function version(id: string | null) {
    if (!id) return undefined;
    const seen = new Set<string>();
    let key = id;
    for (let decision = decisions.get(key); decision?.supersedesDecisionId && !seen.has(key); decision = decisions.get(key)) {
      seen.add(key);
      key = decision.supersedesDecisionId;
    }
    return key;
  }
  function conflictingVersions(a: Entry, b: Entry) {
    return !!(a.relatedDecisionId && b.relatedDecisionId && a.relatedDecisionId !== b.relatedDecisionId &&
      version(a.relatedDecisionId) === version(b.relatedDecisionId));
  }

  for (const row of rows) {
    const { entry } = row;
    const chat = entry.sourceType + ":" + entry.sourceId;
    const prior = previous.get(chat);
    previous.set(chat, row);
    if (entry.kind === "did-not-work") {
      // Some retained clauses describe the operator's intended verification.
      // "Wanted to check ... what worked and failed" records no incident to repair.
      if (/^(?:the operator|the user|we|I) (?:wanted|asked|planned) to (?:check|verify|find out)\b/iu.test(entry.text)) continue;
      // A new failure of this check breaks the chain from an earlier fix to a later passing test.
      for (const [id, attempt] of pending) {
        if (before(attempt.fix, row) && !conflictingVersions(attempt.failure.entry, entry) && scoreSubject(attempt.failure, row)) pending.delete(id);
      }
      if (!multipleFailures(entry.text)) failures.push(row);
      continue;
    }
    if (entry.kind !== "worked") continue;
    let fixed: Evidence | undefined;
    if (reportsAppliedFix(entry.text)) {
      // "I fixed the export check. The fix was to read the final block."
      // Bind the action to its preceding named check only within the same report.
      const namedFix = prior?.message === row.message && prior.clause + 1 === row.clause && prior.entry.kind === "worked" &&
        /^(?:i|we)\s+(?:fixed|corrected|repaired|resolved)\b/iu.test(prior.entry.text) &&
        /^(?:the|our|my) fix was to\b/iu.test(entry.text) ? prior : row;
      const appliedTo = referencedFixRun(entry.text);
      const citedRun = appliedTo ?? /\b(?:original|failed) (?:run|execution)(?: id)?\s+((?:exec-|call_)[a-z0-9_-]+)\b/iu.exec(entry.text)?.[1];
      fixed = uniqueMatch(failures, candidate => {
        if (verified.has(candidate.entry.id) || !before(candidate, row) || conflictingVersions(candidate.entry, entry) ||
            !addressesWait(candidate.entry, entry)) return 0;
        if (citedRun && candidate.entry.outcomeRunId !== citedRun) return 0;
        if (appliedTo && candidate.entry.sourceType === "codex-chat") return 1;
        const score = scoreSubject(candidate, namedFix);
        if (!score && candidate === prior && /\b(?:fixed|resolved|corrected|repaired) (?:it|this|that|the issue) by\b/iu.test(entry.text) &&
            candidate.message === row.message) return 1;
        return score;
      });
      if (fixed) pending.set(fixed.entry.id, { failure: fixed, fix: row });
    }
    if ((!entry.outcomeRunSubject && !reportsPass(entry.text)) || (fixed && !combinedPassVerifies(fixed, row))) continue;
    const target = fixed ? pending.get(fixed.entry.id) : uniqueMatch(pending.values(), ({ failure, fix }) => {
      if (!before(fix, row) || conflictingVersions(entry, failure.entry) || conflictingVersions(entry, fix.entry)) return 0;
      if (waitTarget(failure.entry)) return verifiesWait(failure.entry, fix.entry, entry) ? 1 : 0;
      if (differentCheck(failure, row) || differentCheck(fix, row)) return 0;
      const byFailure = scoreSubject(failure, row);
      if (failure.entry.outcomeRunSubject) return byFailure;
      const byName = Math.max(byFailure, scoreSubject(fix, row));
      // A named check can be confirmed in another chat. A pronoun needs its immediate fix in the same chat.
      const refersBack = /^(?:(?:the|its|that) (?:re-?run|retest) (?:now )?(?:passed|succeeded)|(?:i|we) (?:reran|retested) (?:it|that check|the same (?:test|check))\b)/iu.test(entry.text);
      return byName || (prior === fix && refersBack ? 1 : 0);
    });
    if (target && !verified.has(target.failure.entry.id) && verifiesWait(target.failure.entry, target.fix.entry, entry)) {
      verified.set(target.failure.entry.id, { fixId: target.fix.entry.id, rerunId: entry.id });
      pending.delete(target.failure.entry.id);
    }
  }
  return [...entries, ...individualFailures].map(entry => {
    const repair = verified.get(entry.id);
    if (repair) return { ...entry, repair };
    if (!entry.repair) return entry;
    const raw = { ...entry };
    delete raw.repair;
    return raw;
  });
}
