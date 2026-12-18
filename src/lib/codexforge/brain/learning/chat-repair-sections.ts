import type { ProjectMemoryEntry } from "./project-learning";
import { isStartupEvidenceText } from "./startup-evidence";
import { citesProjectNote } from "./chat-outcome-run";

type Entry = ProjectMemoryEntry;
type Role = "failure" | "fix" | "rerun";
type Section = { subject: string; body: string[]; line: number };
const roles: Role[] = ["failure", "fix", "rerun"];
// Reserve a distinct range of source ordinals. Backfilling section context must not
// renumber clauses or invalidate the decision links already in immutable archives.
const firstOrdinal = 200_000_000;
const genericHeading = /^(?:what (?:worked|failed)|(?:the )?(?:tests?|checks?|verification|results?|fix(?:es)?|failure[s]?|reruns?|examples?|notes?|summary|status))$/iu;
const attributed = /\b(?:project (?:memory|notes)|previous (?:chat|report)|according to|as (?:previously )?reported|example|hypothetical|suggest(?:ed)?|recommend(?:ed)?|should|would|might|could|will|hope to|plan to)\b/iu;
const unsafe = /[<>`"“”]|https?:\/\/|[A-Za-z]:[\\/]|\/(?:home|Users)\/|\?/u;
const applied = /\b(?:i|we) (?:have |also )?(?:fixed|changed|replaced|updated|corrected|removed|added|deferred|switched|restored|moved|guarded)\b|\b(?:now|already) (?:uses?|defers?|schedules?|cancels?|checks?|verif(?:y|ies)|wraps?|skips?|rejects?|accepts?|loads?|reads?|waits?|handles?|sets?|replaces?|removes?|includes?)\b|\b(?:fix(?: applied)?\s*:|(?:fix|correction) was to|(?:fixed|resolved|cleared|repaired|corrected) (?:by|with|after)\b)|\b\w+ing\s+.+?\b(?:fixed|cleared|resolved|repaired|corrected)\b/iu;
const failed = /\b(?:failed|fails|broke|regressed|timed out|(?:did not|didn['’]t) (?:work|pass)|(?:was|still is) (?:failing|broken))\b/iu;
const passed = /\b(?:pass(?:ed|es)|succeeded)\b/iu;
const check = /\b(?:assertions?|checks?|tests?|verification|validation|lint|eslint|build|suite|smoke|reran|re-?runs?|retests?|retested)\b/iu;
const negative = /\b(?:not|never|no|neither|\w+n['’]t)\b/iu;

function sections(text: string) {
  const found: Section[] = [];
  let active: Section | undefined;
  let fence = "";
  let example = false;
  for (const [line, raw] of text.split(/\r?\n/u).entries()) {
    const trimmed = raw.trim();
    if (fence) { if (trimmed.startsWith(fence)) fence = ""; continue; }
    const opener = /^(`{3,}|~{3,})/u.exec(trimmed);
    if (opener) { fence = opener[1]; active = undefined; continue; }
    if (!trimmed) {
      if (active?.body.length) active = undefined;
      continue;
    }
    if (/^\s*>|^(?: {4}|\t)|^\s*\|/u.test(raw)) { active = undefined; continue; }
    const heading = /^(?:[-*]\s+)?\*\*([^*]{2,80}?)\*\*\s*([\s\S]*)$/u.exec(trimmed)
      ?? /^#{1,6}\s+(.{2,80})$/u.exec(trimmed);
    if (/^(?:#{1,6}\s+|\*\*)?(?:for example|examples?|hypothetical|sample)\b/iu.test(trimmed)) {
      example = true;
      active = undefined;
      continue;
    }
    if (example && !/^#{1,6}\s+(?:actual results?|verification|test results?)\b/iu.test(trimmed)) continue;
    example = false;
    if (heading) {
      const subject = heading[1].replace(/[.:]+$/u, "").trim();
      active = undefined;
      if (!/^[\p{L}\p{N}][\p{L}\p{N} _./'-]{1,79}$/u.test(subject) || genericHeading.test(subject)) continue;
      active = { subject, line, body: [] };
      found.push(active);
      if (heading[2]) active.body.push(heading[2]);
    } else if (active) {
      active.body.push(trimmed);
    }
  }
  return found;
}

function sentences(section: Section) {
  // Use readable identifier-only inline code. Drop link destinations and other
  // code/quotations just as the ordinary chat classifier does.
  const plain = section.body.join(" ").replace(/!?\[[^\]\n]*\]\((?:<[^>\n]*>|[^()\n]|\([^()\n]*\))*\)/gu, "")
    .replace(/\*\*|__/gu, "").replace(/`([A-Za-z][A-Za-z0-9_.-]*)`/gu, "$1").trim();
  if (!plain || unsafe.test(plain) || attributed.test(plain) || citesProjectNote(plain)) return [];
  return plain.split(/(?<=[.!?;])\s+/u).map(s => s.trim()).filter(Boolean);
}

type Capture = Pick<Entry, "sourceId" | "at" | "sourceLabel" | "relatedDecisionId"> & { messageId: string };

// Keep the action and the labels the operator actually saw together. Cells to the
// right describe earlier fixture results and must never become fresh executions.
const selectionOrdinal = firstOrdinal + 3 * 65_536;
const selectionAction = /^In ((?:headless )?(?:Edge|Chrome|Chromium|Firefox|Safari|WebKit)), (?:I|we) selected each ([\w-]+(?: [\w-]+){0,3}) (?:decision|option)\b.+? and checked (?:the )?visible .+?[.!]$/iu;

function selectionReport(text: string, source: Capture, request: string): Entry[] {
  if (!/\bselect\b/iu.test(request) || !/\b(?:check|verify)\b/iu.test(request)) return [];
  const blocks = text.trim().split(/\r?\n\s*\r?\n/u);
  if (blocks.length !== 3 || !/^\|\s*Selected (?:decision|option)\s*\|/iu.test(blocks[1])) return [];
  const prose = blocks[0].replace(/\[([^\]\n]+)\]\(https?:\/\/[^()\s]+\)/gu, "$1").replace(/\*\*/gu, "");
  const [fix, action, extra] = prose.split(/(?<=[.!?])\s+/u);
  const observation = action && selectionAction.exec(action);
  const surface = /^(?:I|we) fixed (?:the )?([\w-]+(?: [\w-]+){0,5}) (?:so (?:it|the [\w -]+) |by )\S/iu.exec(fix)?.[1];
  if (extra || !observation || !surface || !action.toLowerCase().includes(surface.toLowerCase()) ||
      unsafe.test(prose) || attributed.test(prose) || negative.test(action)) return [];
  const [, browser, subject] = observation;
  const [header, separator, ...rows] = blocks[1].split(/\r?\n/u);
  if (!/^\|(?:\s*:?-+:?\s*\|){2,}$/u.test(separator ?? "") || !header.endsWith("|") || rows.length < 2) return [];
  const labels = rows.map(row => /^\|\s*(?:\*\*)?([\w-]+(?: [\w-]+){0,4})(?:\*\*)?\s*\|/u.exec(row)?.[1]);
  if (labels.some(label => !label) || new Set(labels).size !== rows.length) return [];
  const confirmation = /^(Each selection showed (?:exactly )?its own [\w -]+\.)/iu.exec(blocks[2])?.[1];
  if (!confirmation || !/\b(?:both|all) selections completed\b/iu.test(blocks[2]) ||
      /\b(?:except|unless|failed|incorrect|missing|never|not all)\b/iu.test(blocks[2]) || attributed.test(blocks[2])) return [];
  const heading = browser + " " + subject + " option. ";
  const statements = [heading + fix, heading + action + " Selected options: " + labels.join(", ") + ". " + confirmation];
  if (!statements.every(isStartupEvidenceText)) return [];
  return statements.map((statement, index) => ({
    id: `codex-chat:${source.sourceId}:${source.messageId}:${selectionOrdinal + index + 1}`,
    text: statement, kind: "worked", at: source.at, sourceId: source.sourceId, sourceType: "codex-chat",
    sourceLabel: source.sourceLabel, relatedDecisionId: source.relatedDecisionId,
  }));
}

// Check each observed option separately. "Current CSV, Superseded JSONL" does
// not confirm a wait for current JSONL, even though those words all occur.
export function selectedOptionScopes(fix: Entry, rerun: Entry): string[] | undefined {
  const section = sectionOf(rerun);
  if (!section || !section.selection) return undefined;
  if (section.role !== "rerun" || sectionOf(fix)?.key !== section.key) return [];
  const options = /\. Selected options: ([\w, -]+)\. Each selection showed /u.exec(rerun.text)?.[1];
  return options?.split(", ").map(label => section.subject + " " + label) ?? [];
}

const failedHeading = /^(.+?) (?:still |again )?failed$/iu;
const scalarComparison = /\b([A-Za-z][\w-]*): ([A-Za-z][\w-]*)\b/gu;

/** Capture an observed expected/actual mismatch even when the fix comes in a later turn. */
export function captureFailedAssertions(text: string, source: Capture): Entry[] {
  const reports: Entry[] = [];
  for (const section of sections(text)) {
    if (!failedHeading.test(section.subject) || attributed.test(section.subject) || negative.test(section.subject)) continue;
    // Allow identifier-valued property literals. Other quoted text and arbitrary code stay excluded.
    const clauses = sentences({ ...section, body: section.body.map(line =>
      line.replace(/`([A-Za-z][\w-]*):\s*"([A-Za-z][\w-]*)"`/gu, "$1: $2")) });
    const details = clauses.filter(line => /\b(?:check|test|assertion) (?:expects?|expected|requires?|required)\b.+\b(?:but|whereas)\b/iu.test(line));
    if (details.length !== 1) continue;
    const [expected, actual, extra] = [...details[0].matchAll(scalarComparison)];
    if (!expected || !actual || extra || expected[1] !== actual[1] || expected[2] === actual[2] ||
        !/\b(?:but|whereas)\b/iu.test(details[0].slice(expected.index! + expected[0].length, actual.index))) continue;
    const statement = section.subject + ". " + details[0];
    if (isStartupEvidenceText(statement)) reports.push({
      id: `codex-chat:${source.sourceId}:${source.messageId}:${firstOrdinal + 3 * section.line}`,
      kind: "did-not-work", text: statement, at: source.at, sourceType: "codex-chat",
      sourceId: source.sourceId, sourceLabel: source.sourceLabel, relatedDecisionId: source.relatedDecisionId,
    });
  }
  return reports;
}

function matchingPass(clause: string, subject: string) {
  if (!passed.test(clause) || !check.test(clause) || negative.test(clause) || failed.test(clause) ||
      /\b(?:unrelated|separate|different|elsewhere|before|previously|formerly)\b/iu.test(clause)) return false;
  const named = /^(?:(?:the|our)\s+)?([\w -]{2,80}?)\s+(?:checks?|tests?|suites?) (?:also |now |then )?(?:passed|succeeded)/iu.exec(clause)?.[1];
  if (!named || /^(?:original|same|updated|corrected|all|both)$/iu.test(named)) return true;
  const words = new Set(subjectWords(subject));
  return named.split(/\s+and\s+/iu).some(part => {
    const expected = subjectWords(part.replace(/^(?:(?:all|both|the|original|same|updated|corrected|\d+)\s+)+/iu, ""));
    return expected.length > 0 && expected.every(word => words.has(word));
  });
}

export function captureRepairSections(text: string, source: Capture, ordinary: readonly Entry[], request: string): Entry[] {
  const rows = selectionReport(text, source, request);
  const message = ordinary.filter(e => e.id.startsWith(`codex-chat:${source.sourceId}:${source.messageId}:`));
  for (const section of sections(text)) {
    const clauses = sentences(section);
    const rerunIndex = clauses.findIndex(c => matchingPass(c, section.subject));
    if (rerunIndex < 1) continue;
    const fixIndex = clauses.findIndex((c, index) => {
      if (index >= rerunIndex || !applied.test(c) || negative.test(c)) return false;
      // "I fixed it" gives no repair to recall. A following sentence may
      // describe the implementation, as in "It now verifies the heading".
      if (/^(?:i|we) (?:have |also )?fixed\b/iu.test(c) && !/\b(?:by|with|using|after)\b/iu.test(c)) {
        return clauses.slice(index + 1, rerunIndex).some(next => applied.test(next) && !negative.test(next));
      }
      return true;
    });
    if (fixIndex < 0 || clauses.slice(fixIndex + 1, rerunIndex).some(c => failed.test(c))) continue;
    const before = clauses.slice(0, fixIndex);
    const failure = before.find(c => failed.test(c) && !negative.test(c));
    const context = before.find(c => /^(?:the |our )?(?:original|previous)\b/iu.test(c));
    const fix = [context !== failure ? context : undefined, ...clauses.slice(fixIndex, rerunIndex)].filter(Boolean).join(" ");
    const rerun = clauses[rerunIndex];
    const rerunId = message.find(e => e.kind === "worked" && e.text === rerun)?.outcomeRunId;
    // Ordinary complete statements already retain their own check name. Only
    // capture scoped copies when the heading supplies evidence otherwise lost.
    const namedIn = (statement: string) => {
      const words = new Set(subjectWords(statement));
      return subjectWords(section.subject).every(word => words.has(word)) &&
        message.some(e => e.kind === "worked" && e.text === statement);
    };
    if (namedIn(fix) && namedIn(rerun) && (!failure || message.some(e => e.text === failure))) continue;
    for (const [index, evidence] of [failure, fix, rerun].entries()) {
      if (!evidence) continue;
      const statement = section.subject + ". " + evidence;
      if (!isStartupEvidenceText(statement)) continue;
      if (index === 0 && message.some(e => e.kind === "did-not-work" && e.text === evidence)) continue;
      rows.push({ id: `codex-chat:${source.sourceId}:${source.messageId}:${firstOrdinal + 3 * section.line + index}`,
        text: statement, kind: index === 0 ? "did-not-work" : "worked", at: source.at,
        sourceId: source.sourceId, sourceLabel: source.sourceLabel, sourceType: "codex-chat", relatedDecisionId: source.relatedDecisionId,
        ...(index !== 0 && rerunId ? { outcomeRunId: rerunId } : {}) });
    }
  }
  return rows;
}

function subjectWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(word => word.replace(/(?:ing|ed|es|s)$/u, "").replace(/e$/u, ""))
    .filter(w => w.length > 1 && !/^(?:the|and|for|check|test|smok|suit|fail)$/u.test(w));
}

function sectionOf(entry: Entry) {
  if (entry.sourceType !== "codex-chat" || entry.sourceLabel !== "Assistant report") return undefined;
  const ordinal = /^(.*):(\d+)(?::v-[a-f0-9]{64})?$/u.exec(entry.id);
  if (!ordinal) return undefined;
  const offset = Number(ordinal[2]) - firstOrdinal;
  const selection = Number(ordinal[2]) === selectionOrdinal + 1 || Number(ordinal[2]) === selectionOrdinal + 2;
  if (offset < 0 || (!selection && offset > 3 * 65_536)) return undefined;
  const subject = entry.text.split(". ", 1)[0];
  return { key: ordinal[1] + ":" + Math.floor(offset / 3), role: roles[offset % 3], subject, selection };
}

function individualCheckFailures(entry: Entry): Entry[] {
  // Preserve the original collective report. If it explicitly enumerated two
  // checks, a repair can cite an individual check without certifying its sibling.
  const both = /^(?:both|two|2) (older |original )?(?:checks|tests) (?:still )?(?:flag|flagged) ((?:the|an?) .+?) and ((?:the|an?) .+?)[.!]?$/iu.exec(entry.text);
  const ordinal = /^(.*):(\d+)(:v-[a-f0-9]{64})?$/u.exec(entry.id);
  if (!both || !ordinal || Number(ordinal[2]) > 60_000 || both[2].includes(" and ") || both[3].includes(" and ")) return [];
  return [both[2], both[3]].map((subject, i) => ({
    ...entry, id: ordinal[1] + ":" + (300_000_000 + 2 * Number(ordinal[2]) + i) + (ordinal[3] ?? ""),
    originalFailureId: entry.id,
    text: (both[1] ? "An " + both[1] : "A ") + "check flagged " + subject.replace(/[.!]$/u, "") + ".",
  }));
}

/** A heading narrows each report to one named check. Adjacent headings can
 * describe unrelated failures even when the original test run was shared. */
export function namedSectionRepairs(entries: readonly Entry[], collective: (text: string) => boolean,
  verifies: (failure: Entry, fix: Entry, rerun: Entry) => boolean) {
  type Group = { subject: string; failure?: Entry; fix?: Entry; rerun?: Entry; ambiguous?: boolean };
  const groups = new Map<string, Group>();
  for (const entry of entries) {
    const section = sectionOf(entry);
    if (!section || entry.kind !== (section.role === "failure" ? "did-not-work" : "worked") ||
        !isStartupEvidenceText(entry.text)) continue;
    const group = groups.get(section.key) ?? { subject: section.subject };
    if (group.subject !== section.subject || (group[section.role] && group[section.role]!.text !== entry.text)) group.ambiguous = true;
    group[section.role] ??= entry;
    groups.set(section.key, group);
  }
  const result = new Map<string, NonNullable<Entry["repair"]>>();
  const splitIds = new Set<string>();
  const failures = entries.filter(entry => entry.kind === "did-not-work" && !sectionOf(entry) && isStartupEvidenceText(entry.text) &&
    (entry.sourceType === "codex-chat" || entry.sourceType === "jarvis") && !attributed.test(entry.text) &&
    !/^(?:what failed:|historical result:)|\bhad flagged\b/iu.test(entry.text)).flatMap(entry => {
      const parts = individualCheckFailures(entry);
      for (const part of parts) splitIds.add(part.id);
      return parts.length || collective(entry.text) ? parts : [entry];
    });
  const supersedes = new Map(entries.filter(e => e.kind === "decision").map(e => [e.id, e.supersedesDecisionId]));
  function root(id: string) {
    const seen = new Set<string>();
    while (supersedes.get(id) && !seen.has(id)) { seen.add(id); id = supersedes.get(id)!; }
    return id;
  }
  function conflictsWithFix(failure: Entry, fix: Entry) {
    const previous = failure.relatedDecisionId, current = fix.relatedDecisionId;
    return previous && current && previous !== current && root(previous) === root(current);
  }
  const all = [...groups.values()].filter((g): g is Group & { fix: Entry; rerun: Entry } =>
    !!(g.fix && g.rerun && !g.ambiguous));
  // A second report of a still-failing assertion can carry the original expected/actual values.
  // Keep its own source and connect it only to a uniquely corroborated later execution.
  for (const { subject, failure, ambiguous } of groups.values()) {
    const name = failedHeading.exec(subject)?.[1].toLowerCase();
    if (!failure || ambiguous || !name) continue;
    const expected = [...failure.text.matchAll(scalarComparison)][0]?.[2].toLowerCase();
    if (!expected) continue;
    const observedAt = Date.parse(failure.at);
    const matches = all.filter(({ subject: repairedName, fix, rerun }) =>
      repairedName.toLowerCase() === name && verifies(failure, fix, rerun) && !conflictsWithFix(failure, fix) && Date.parse(fix.at) >= observedAt &&
      fix.text.toLowerCase().match(/[\w-]+/gu)?.includes(expected) &&
      rerun.countedRuns?.some(run => run.executionId === rerun.outcomeRunId && Date.parse(run.at) > observedAt));
    if (matches.length === 1) result.set(failure.id, { fixId: matches[0].fix.id, rerunId: matches[0].rerun.id });
  }
  for (const group of all.sort((a, b) => Date.parse(a.fix.at) - Date.parse(b.fix.at))) {
    const { fix, rerun } = group;
    const repair = { fixId: fix.id, rerunId: rerun.id };
    if (group.failure && verifies(group.failure, fix, rerun)) result.set(group.failure.id, repair);
    const words = subjectWords(group.subject);
    if (!words.length) continue;
    const candidates = failures.filter(entry => {
      const time = Date.parse(entry.at), fixedAt = Date.parse(fix.at);
      if (time > fixedAt || result.has(entry.id) || !verifies(entry, fix, rerun)) return false;
      if (time === fixedAt && entry.id.replace(/:\d+(?::v-[a-f0-9]{64})?$/u, "") !==
          fix.id.replace(/:\d+(?::v-[a-f0-9]{64})?$/u, "")) return false;
      if (conflictsWithFix(entry, fix)) return false;
      if (words.length < 2 && entry.sourceId !== fix.sourceId && !(entry.relatedDecisionId && entry.relatedDecisionId === fix.relatedDecisionId)) return false;
      const terms = new Set(subjectWords(entry.text));
      return words.every(word => terms.has(word));
    });
    // Prefer a standalone report over a check mentioned in a collective report.
    const byScope = (entry: Entry) => 4 * Number(splitIds.has(entry.id))
      - 2 * Number(!!fix.relatedDecisionId && entry.relatedDecisionId === fix.relatedDecisionId)
      - Number(entry.sourceId === fix.sourceId);
    candidates.sort((a, b) => byScope(a) - byScope(b) || a.at.localeCompare(b.at));
    const first = candidates[0];
    if (first && candidates.every(c => byScope(c) !== byScope(first) ||
        (c.text === first.text && c.relatedDecisionId === first.relatedDecisionId))) result.set(first.id, repair);
  }
  return { links: result, individualFailures: failures.filter(entry => splitIds.has(entry.id) && result.has(entry.id)) };
}
