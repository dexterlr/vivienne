import type { ProjectMemoryEntry } from "./project-learning";
import { citesProjectNote } from "./chat-outcome-run";
import { countedSuiteRepeats, isChatRetelling } from "./counted-suite-retellings";
import { refersToEarlierVersion } from "./decision-change";
import { isStartupEvidenceText } from "./startup-evidence";

const variantSuffix = /:v-[a-f0-9]{64}$/u;
const clauseSuffix = /:\d+(?::v-[a-f0-9]{64})?$/u;
const outcomeLabel = /^(?:what (?:worked|failed|did not work|didn't work)|worked|passed|failed|did not work|didn't work)\s*:\s*/iu;
const recapLabel = /^(?:recap|previous result|historical result|old result)\s*:\s*/iu;
const genericWords = new Set((
  "a an the this that it i we our both all one two three four five some each of for in on to and at " +
  "is are was were be been has have had did do does not no now then again also still " +
  "test tests check checks suite suites run runs build builds result results report reports unit integration regression " +
  "worked works working passed pass passes failed fail fails failing failure failures success succeeded " +
  "first second third original separate other previous current same new latest last prior"
).split(" "));

function normalizedOutcome(text: string) {
  return text.normalize("NFKC").trim().replaceAll("’", "'").replace(outcomeLabel, "")
    .toLowerCase().replace(/\s+/gu, " ").replace(/[.!]+$/u, "");
}

export type RepeatedOutcome = { original: ProjectMemoryEntry; repeat: ProjectMemoryEntry };

function earlierReportInScope(entry: ProjectMemoryEntry, repeat: ProjectMemoryEntry) {
  return Date.parse(entry.at) < Date.parse(repeat.at) && (repeat.relatedDecisionId
    ? entry.relatedDecisionId === repeat.relatedDecisionId
    : entry.sourceId === repeat.sourceId && entry.sourceType === repeat.sourceType);
}

export function outcomeFactKey(entry: ProjectMemoryEntry) {
  const text = entry.sourceType === "jarvis" || entry.sourceType === "codex-chat" ? entry.text.replace(recapLabel, "") : entry.text;
  return entry.kind + "\0" + normalizedOutcome(text);
}

function specificOutcome(text: string) {
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter(word => !genericWords.has(word) && !/^\d+$/u.test(word))).size >= 2;
}

/** Edits share the original source clause ID. Sibling clauses retain their own IDs. */
export function outcomeClauseId(entry: ProjectMemoryEntry) {
  if (entry.sourceType !== "codex-chat" && entry.sourceType !== "jarvis") return entry.id;
  return entry.id.replace(variantSuffix, "");
}

/** Chat IDs identify a clause. All versions of that clause come from one message. */
export function outcomeReportId(entry: ProjectMemoryEntry) {
  if (entry.kind !== "decision" && entry.verifiedReview) return entry.sourceId;
  if (entry.sourceType !== "codex-chat" && entry.sourceType !== "jarvis") return entry.id;
  return entry.id.replace(clauseSuffix, "");
}

export function formatOutcomeReportId(entry: ProjectMemoryEntry): string {
  if (entry.kind === "decision") return "";
  const id = outcomeReportId(entry);
  return id !== entry.id && /^[A-Za-z0-9._:-]+$/u.test(id) && isStartupEvidenceText(id)
    ? ", Report ID: " + id : "";
}

/** A source run may have multiple result clauses or appear in more than one message. */
export function outcomeTrialId(entry: ProjectMemoryEntry) {
  return entry.outcomeRunId ? JSON.stringify([entry.sourceType, entry.sourceId, entry.outcomeRunId]) : outcomeReportId(entry);
}

function projectNoteSources(entries: readonly ProjectMemoryEntry[]) {
  const sentences = new Map<string, ProjectMemoryEntry[]>();
  const citedReports = new Set<string>();
  for (const note of entries) {
    if (note.sourceType !== "project-note") continue;
    for (const id of note.workedReportIds ?? []) citedReports.add(id);
    if (note.kind === "decision") continue;
    // Notes store the complete paragraph. The chat extractor may store just one sentence.
    for (const text of new Set([note.text, ...note.text.split(/(?<=[.!?;])\s+/u)])) {
      const statement = normalizedOutcome(text);
      if (!specificOutcome(statement)) continue;
      const key = note.kind + "\0" + statement;
      const matches = sentences.get(key);
      if (matches) matches.push(note);
      else sentences.set(key, [note]);
    }
  }
  return { sentences, citedReports };
}

/** Keep the original report ID when a replay of the identical clause supplies its verified replacement decision. */
function correctReplayedLinks(entries: readonly ProjectMemoryEntry[]): readonly ProjectMemoryEntry[] {
  if (!entries.some(entry => entry.kind !== "decision" && variantSuffix.test(entry.id))) return entries;
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const corrections = new Map<string, ProjectMemoryEntry>();
  for (const replay of entries) {
    if (replay.sourceType !== "codex-chat" || replay.kind === "decision" || !replay.relatedDecisionId || !variantSuffix.test(replay.id)) continue;
    const original = byId.get(outcomeClauseId(replay));
    if (!original?.relatedDecisionId || original.kind !== replay.kind || original.text !== replay.text || original.at !== replay.at) continue;
    if (refersToEarlierVersion(original.text)) continue;
    const replacement = byId.get(replay.relatedDecisionId);
    if (replacement?.kind !== "decision" || replacement.sourceType !== replay.sourceType || replacement.sourceId !== replay.sourceId ||
        replacement.at > replay.at || replacement.supersedesDecisionId !== original.relatedDecisionId) continue;
    corrections.set(original.id, { ...original, relatedDecisionId: replacement.id,
      ...(!original.outcomeRunId && replay.outcomeRunId ? { outcomeRunId: replay.outcomeRunId } : {}),
      ...(!original.outcomeRunSubject && replay.outcomeRunSubject &&
        (!original.outcomeRunId || original.outcomeRunId === replay.outcomeRunId)
        ? { outcomeRunSubject: replay.outcomeRunSubject } : {}) });
  }
  return corrections.size ? entries.map(entry => corrections.get(entry.id) ?? entry) : entries;
}

/** Resolve report identity before counting or selecting evidence for a page or a reminder. */
export function distinctProjectOutcomes(source: readonly ProjectMemoryEntry[], repeats?: RepeatedOutcome[]): ProjectMemoryEntry[] {
  // A later capture may connect a previously standalone command to its final report.
  // The immutable archive retains both citations, but they describe one execution.
  const reportedRuns = new Set(source.filter(entry => entry.sourceLabel === "Assistant report" && entry.countedRuns?.length)
    .map(outcomeTrialId));
  const entries = correctReplayedLinks(source.filter(entry => entry.sourceLabel !== "Command result" || !reportedRuns.has(outcomeTrialId(entry))));
  const facts = new Map<string, ProjectMemoryEntry[]>();
  const labeledRecaps: ProjectMemoryEntry[] = [];
  // A recap can repeat both checks from a multi-sentence report. Leave any
  // separately identified execution or decision in a mixed report independent.
  const recapReports = new Set(entries.filter(entry => entry.kind !== "decision" && !entry.outcomeRunId &&
    (entry.sourceType === "jarvis" || entry.sourceType === "codex-chat") && recapLabel.test(entry.text) &&
    outcomeClauseId(entry) === outcomeReportId(entry) + ":0").map(outcomeReportId));
  for (const entry of entries) {
    if (entry.outcomeRunId || entry.kind === "decision") recapReports.delete(outcomeReportId(entry));
  }
  const notes = projectNoteSources(entries);
  const attributed = new Set<string>();
  for (const entry of entries) {
    if (entry.kind === "decision") continue;
    if ((entry.sourceType === "jarvis" || entry.sourceType === "codex-chat") && !entry.outcomeRunId && recapLabel.test(entry.text)) {
      attributed.add(entry.id);
      labeledRecaps.push(entry);
      continue;
    }
    const key = outcomeFactKey(entry);
    if (isChatRetelling(entry)) {
      attributed.add(entry.id);
      continue;
    }
    if (entry.sourceType === "codex-chat" || entry.sourceType === "jarvis") {
      const copy = !entry.outcomeRunId && !notes.citedReports.has(entry.id) && notes.sentences.get(key)?.find(note =>
        Date.parse(note.at) <= Date.parse(entry.at) && (!entry.relatedDecisionId || note.relatedDecisionId === entry.relatedDecisionId));
      if (copy || citesProjectNote(entry.text)) {
        attributed.add(entry.id);
        if (copy) repeats?.push({ original: copy, repeat: entry });
        continue;
      }
    }
    const group = facts.get(key);
    if (group) group.push(entry);
    else facts.set(key, [entry]);
  }
  const repeated = new Map<string, string>();
  for (const group of facts.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) ||
      Number(!a.relatedDecisionId) - Number(!b.relatedDecisionId) || a.id.localeCompare(b.id));
    const seenRuns = new Map<string, ProjectMemoryEntry>();
    const seenClauses = new Map<string, ProjectMemoryEntry>();
    const observations = group.filter(entry => {
      if (entry.sourceType !== "codex-chat" && entry.sourceType !== "jarvis") return true;
      // The first clause can introduce several repeated checks. Only inherit
      // that attribution for an exact earlier observation of this decision.
      if (!entry.outcomeRunId && recapReports.has(outcomeReportId(entry)) &&
          group.some(prior => !attributed.has(prior.id) && earlierReportInScope(prior, entry))) {
        attributed.add(entry.id);
        labeledRecaps.push(entry);
        return false;
      }
      // Edited archive variants can give the exact same source clause a second link.
      const clause = outcomeClauseId(entry);
      const run = JSON.stringify([outcomeTrialId(entry), entry.relatedDecisionId]);
      const original = seenClauses.get(clause) ?? seenRuns.get(run);
      if (original) {
        if (original.id !== entry.id) repeated.set(entry.id, original.id);
        return false;
      }
      seenRuns.set(run, entry);
      seenClauses.set(clause, entry);
      return true;
    });
    const specific = specificOutcome(normalizedOutcome(group[0].text));
    const scopes = new Set(observations.map(entry => entry.relatedDecisionId).filter(id => id !== null));
    const [onlyDecision] = scopes;
    const firstReport = new Map<string | null, ProjectMemoryEntry>();
    for (const entry of observations) {
      const scope = entry.relatedDecisionId;
      // Preserve independent audit records and explicitly attested reruns. Only an
      // unmarked chat report can be folded into evidence already present in the project.
      const scopedReport = scope === null && scopes.size === 1 ? firstReport.get(onlyDecision) : undefined;
      const previous = scopedReport ?? firstReport.get(scope);
      if (previous && !entry.outcomeRunId && !notes.citedReports.has(entry.id) && (entry.sourceType === "codex-chat" || entry.sourceType === "jarvis") &&
          (specific || scope !== null) && (entry.sourceId !== previous.sourceId || entry.sourceType !== previous.sourceType)) {
        repeated.set(entry.id, previous.id);
        repeats?.push({ original: previous, repeat: entry });
        continue;
      }
      if (!firstReport.has(scope)) firstReport.set(scope, entry);
    }
  }
  // A source variant can point at a report that was itself a cross-chat repeat.
  for (const [id, original] of repeated) repeated.set(id, repeated.get(original) ?? original);
  const emitted = new Set<string>();
  const distinct = entries.filter(entry => {
    if (entry.kind === "decision") return true;
    if (attributed.has(entry.id) || repeated.has(entry.id) || emitted.has(entry.id)) return false;
    emitted.add(entry.id);
    return true;
  }).map(entry => {
    if (!entry.repair) return entry;
    if (attributed.has(entry.repair.fixId) || attributed.has(entry.repair.rerunId)) {
      const reviewed = { ...entry };
      delete reviewed.repair;
      return reviewed;
    }
    const fixId = repeated.get(entry.repair.fixId) ?? entry.repair.fixId;
    const rerunId = repeated.get(entry.repair.rerunId) ?? entry.repair.rerunId;
    return fixId !== entry.repair.fixId || rerunId !== entry.repair.rerunId
      ? { ...entry, repair: { fixId, rerunId } } : entry;
  });
  if (repeats) {
    const kept = new Set(distinct.map(entry => entry.id));
    for (const repeat of labeledRecaps) {
      const key = outcomeFactKey(repeat);
      const candidates = facts.get(key)?.filter(entry => kept.has(entry.id) && earlierReportInScope(entry, repeat));
      // An explicit recap contributes zero even after multiple runs of this
      // exact result. Anchor it to the earliest saved fact within its scope.
      if (candidates?.length && new Set(candidates.map(entry => entry.relatedDecisionId)).size === 1) {
        repeats.push({ original: candidates[0], repeat });
      }
    }
    repeats.push(...countedSuiteRepeats(distinct, entries.filter(isChatRetelling)));
  }
  return distinct;
}
