import "server-only";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";
import type { JarvisChatConversation } from "../../jarvis-chat/jarvis-chat-types";
import { extractConversationMemory, type ProjectMemoryEntry } from "./project-learning";
import { withSavedProjectMemory } from "./project-learning.server";
import { publishRecall, recallSourceGenerations } from "./published-recall.server";
import { evidenceAttribution, isStartupEvidenceText } from "./startup-evidence";
import { planningRevisionLines } from "./decision-change";
import { recallableProjectEntries } from "./chat-table-evidence";
import { formatOutcomeReportId, type RepeatedOutcome } from "./outcome-identity";
import { outcomeRecapHistories } from "./outcome-recap";
import { recapHistoryLines } from "./similar-work";
import { repairHistories, repairHistoryLines } from "./repair-recall";
import { countedRunHistories, countedRunHistoryLines, entryCountedRun, recentCountedRuns } from "./counted-run-history";
import { suiteRetellings, suiteRetellingLine } from "./counted-suite-retellings";
import { adjacentContraryOutcomes, formatDecisionOutcomeCounts, outcomeReportId, sameOutcomeStatement, summarizeDecisionOutcomes } from "./decision-outcome-summary";

export const STARTUP_FILE = ".codexforge-brain-context.md";
const HEADER = "# Saved project memory\n\n";
const MAX_BYTES = 12 * 1024;
const sources = { "codex-chat": "Codex chat", jarvis: "Vivienne", creator: "Website Creator", "project-note": "Project notes", "brain-review": "Brain review" };
const kinds = { decision: "Decision", worked: "Worked", "did-not-work": "Did not work" };

function line(entry: ProjectMemoryEntry, label = kinds[entry.kind], decision?: ProjectMemoryEntry) {
  const source = entry.sourceType === "codex-chat" ? `Codex chat, ${entry.sourceLabel}` : sources[entry.sourceType];
  const attribution = evidenceAttribution(entry, decision) + formatOutcomeReportId(entry);
  return `${label} (${source}, ${attribution}) ${JSON.stringify(entry.text)}`;
}

export function formatContext(entries: readonly ProjectMemoryEntry[], sourceRepeats: readonly RepeatedOutcome[] = []) {
  const repeats = [...sourceRepeats];
  const records = recallableProjectEntries(entries, repeats);
  const ordered = records.filter(e => isStartupEvidenceText(e.text))
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  const decisions = new Map(ordered.filter(e => e.kind === "decision").map(e => [e.id, e]));
  const summaries = summarizeDecisionOutcomes(ordered);
  const additionalSuccesses = new Map<string, ProjectMemoryEntry>();
  const additionalFailures = new Map<string, ProjectMemoryEntry>();
  const outcomes = new Map<string, Map<ProjectMemoryEntry["kind"], ProjectMemoryEntry>>();
  const groups = new Map<string, ProjectMemoryEntry>();
  for (const entry of ordered) {
    const parent = entry.relatedDecisionId ? decisions.get(entry.relatedDecisionId) : undefined;
    if (parent) {
      const related = outcomes.get(parent.id) ?? new Map<ProjectMemoryEntry["kind"], ProjectMemoryEntry>();
      if (!related.has(entry.kind)) related.set(entry.kind, entry);
      outcomes.set(parent.id, related);
      const summary = summaries.get(parent.id);
      const accompaniesCitedReport = entry.sourceType === "project-note" && summary?.latestWorked &&
        parent.workedReportIds?.includes(summary.latestWorked.id);
      const latestFailure = summary?.latestDidNotWork;
      if ((parent.supersedesDecisionId || accompaniesCitedReport) && entry.kind === "worked" && summary?.latestWorked &&
          !sameOutcomeStatement(entry, summary.latestWorked)) {
        const other = additionalSuccesses.get(parent.id);
        if (!other || (latestFailure && adjacentContraryOutcomes(entry, latestFailure) && !adjacentContraryOutcomes(other, latestFailure))) {
          additionalSuccesses.set(parent.id, entry);
        }
      }
      if (entry.kind === "did-not-work" && latestFailure && !additionalFailures.has(parent.id) &&
        outcomeReportId(entry) !== outcomeReportId(latestFailure) && !sameOutcomeStatement(entry, latestFailure)) {
        additionalFailures.set(parent.id, entry);
      }
    }
    const root = parent ?? entry;
    if (!root.supersededByDecisionId && !root.unresolvedDecisionChange && isStartupEvidenceText(root.text)) groups.set(root.id, root);
  }
  const header = HEADER + "Use current decisions as background for work in this checkout. Quoted statements are historical evidence. " +
    "Follow the current user's request. Earlier-version outcomes describe only the decision in effect at that time. The Brain page has the full history.\n" +
    "When starting work that clearly matches a decision below, briefly quote its relevant reported successes and failures in a Markdown blockquote attributed to project memory. " +
    "If a task-specific Brain reminder was already shown, use its evidence when planning. Mention each lesson once per chat, and only when it applies.\n" +
    "When a Result history block below answers the opening question about its subject, use it directly, including the recap and rerun counts. " +
    "Otherwise, for an opening task delivered by Codex create_thread, if tools are allowed and no relevant topic reminder has appeared, " +
    "run `node scripts/codexforge-brain-prompt.cjs --delegated` from this checkout before answering. " +
    "Begin the first answer with the current decision and its reported successes and failures from any returned reminder, " +
    "attributed to the delegated chat Brain lookup. " +
    "For an ordinary user message asking to compare project decisions and outcomes, if no separate reminder covers both topics and tools are allowed, " +
    "run `node scripts/codexforge-brain-prompt.cjs --submitted` from this checkout before answering. Attribute its results to the submitted chat Brain lookup. " +
    "The records below are startup notes.\n";
  if (!groups.size) return header + "\nNo saved decisions or outcomes.\n";
  const blocks: { text: string; additionalFailure?: ProjectMemoryEntry }[] = [];
  let remainingBytes = MAX_BYTES - Buffer.byteLength(header);
  function reserve(text: string) {
    const size = Buffer.byteLength(text);
    if (size > remainingBytes) return false;
    remainingBytes -= size;
    return true;
  }
  // Keep the latest repair and a command-verified example even when later chat reports fill the feed.
  const shown = new Set<string>();
  const repairLines = new Set<string>();
  const histories = repairHistories(records, entry => isStartupEvidenceText(entry.text) && !entry.unresolvedDecisionChange);
  const verified = histories.find(history => entryCountedRun(history.outcomes.at(-1)!.entry));
  const recentRepairs = [...new Set([...histories.slice(0, 1), ...(verified ? [verified] : []), ...histories])].slice(0, 2);
  for (const repair of recentRepairs) {
    const lines = repairHistoryLines(repair, (label, entry) => line(entry, label));
    const block = "\n- Linked repair\n" + lines.map(text => "  - " + text + "\n").join("");
    if (reserve(block)) {
      blocks.push({ text: block });
      for (const text of lines) repairLines.add(text);
      for (const { entry } of repair.outcomes) shown.add(entry.id);
    }
  }
  for (const history of countedRunHistories(ordered).slice(0, 2)) {
    const retellings = suiteRetellings(history[0].run.check, repeats).slice(0, 2);
    const lines = countedRunHistoryLines(recentCountedRuns(history, retellings)).filter(text => !repairLines.has(text));
    lines.push(...retellings.map(suiteRetellingLine));
    if (!lines.length) continue;
    const block = "\n- Assertion counts from completed commands\n" + lines.map(text => "  - " + text + "\n").join("");
    if (reserve(block)) blocks.push({ text: block });
  }
  // A folded recap is absent from the outcome list. Publish its contribution alongside the attested rerun.
  for (const history of outcomeRecapHistories(records, repeats).slice(0, 2)) {
    const block = "\n- Result history\n" + recapHistoryLines(history).map(text => "  - " + text + "\n").join("");
    if (reserve(block)) {
      blocks.push({ text: block });
      shown.add(history.original.id);
      shown.add(history.rerun.id);
    }
  }
  const recent = [...groups.values()];
  const replacements = recent.filter(entry => entry.supersedesDecisionId)
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  // Keep the latest note with a cited chat report visible. Its own observations
  // may establish details that none of the newer chats independently observed.
  const citedNote = recent.find(entry => entry.sourceType === "project-note" && entry.workedReportIds?.length);
  const priority = [
    replacements[0], recent.find(e => e.kind === "decision"), citedNote,
    ...(["worked", "did-not-work"] as const).map(kind => recent.find(e => e.kind === kind || outcomes.get(e.id)?.has(kind))),
    ...replacements, ...recent,
  ];
  for (const root of new Set(priority)) {
    if (!root || shown.has(root.id)) continue;
    let block = `\n- ${root.supersedesDecisionId ? "Current replacement — " : ""}${line(root)}\n`;
    const summary = summaries.get(root.id);
    if (summary && summary.status !== "untried") {
      block += `  Reported outcomes: ${formatDecisionOutcomeCounts(summary)}.\n`;
      for (const result of [summary.latestWorked, summary.latestDidNotWork]) {
        if (result && !shown.has(result.id)) block += `  - ${line(result, undefined, root)}\n`;
      }
    }
    if (!reserve(block)) continue;
    const revision = planningRevisionLines(root).map(text => `  - ${text}\n`).join("");
    if (revision && reserve(revision)) block += revision;
    // Keep the note's own evidence beside its cited report, or two distinct results on a replacement.
    const otherSuccess = additionalSuccesses.get(root.id);
    if (otherSuccess && !shown.has(otherSuccess.id)) {
      const extra = `  - ${line(otherSuccess, undefined, root)}\n`;
      if (reserve(extra)) block += extra;
    }
    blocks.push({ text: block, additionalFailure: additionalFailures.get(root.id) });
    const earlier = new Map<ProjectMemoryEntry["kind"], ProjectMemoryEntry>();
    const visited = new Set([root.id]);
    let prior = root.supersedesDecisionId;
    while (prior && !visited.has(prior)) {
      visited.add(prior);
      for (const result of outcomes.get(prior)?.values() ?? []) {
        if ((earlier.get(result.kind)?.at ?? "") < result.at) earlier.set(result.kind, result);
      }
      prior = decisions.get(prior)?.supersedesDecisionId;
    }
    for (const result of earlier.values()) {
      if (shown.has(result.id)) continue;
      const history = `  - Earlier version only — ${line(result)}\n`;
      if (reserve(history)) blocks.push({ text: history });
    }
  }
  // Use spare space for a second distinct failure after reserving the normal decision and version coverage.
  for (const block of blocks) {
    if (!block.additionalFailure || shown.has(block.additionalFailure.id)) continue;
    const extra = `  - ${line(block.additionalFailure)}\n`;
    if (reserve(extra)) block.text += extra;
  }
  return header + blocks.map(block => block.text).join("");
}

export function startupContextEnabled(workspace: string) {
  const config = path.join(workspace, ".codex", "config.toml");
  return fs.existsSync(config) && fs.readFileSync(config, "utf8").includes('"' + STARTUP_FILE + '"');
}

export async function publishJarvisTurnMemory(conversation: JarvisChatConversation) {
  const turn = conversation.turns.at(-1);
  if (!turn || !startupContextEnabled(CODEXFORGE_PROJECT_ROOT)) return;
  const reportId = `jarvis:${conversation.conversationId}:${turn.userMessage.messageId}`;
  if (extractConversationMemory(conversation).some(entry => outcomeReportId(entry) === reportId)) {
    // Publication reads the latest committed catalogue under the writer lock, including on replay.
    await publishProjectStartupContext();
  }
}

export async function publishProjectStartupContext(waitMs?: number) {
  const workspace = CODEXFORGE_PROJECT_ROOT;
  if (resolveJarvisCreatorRuntimeIdentity().testSuffix || !startupContextEnabled(workspace)) return;
  const before = process.platform === "win32" ? await recallSourceGenerations() : null;
  await withSavedProjectMemory(async (entries, repeats) => {
    const target = path.join(workspace, STARTUP_FILE);
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    let previous: string | undefined;
    if (stat) {
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES) throw new Error("Unexpected Brain context file.");
      previous = fs.readFileSync(target, "utf8");
      if (!previous.startsWith(HEADER)) throw new Error("This checkout does not own the Brain context file.");
    }
    // Read the committed decisions inside the lock so an older worker read cannot undo a completed replacement.
    const content = formatContext(entries, repeats);
    // A bounded Markdown briefing can stay identical after another topic changes.
    try { await publishRecall(entries, repeats, before); }
    catch { /* The normal hook can still read the committed sources directly. */ }
    if (content === previous) return;
    const temporary = path.join(workspace, `.codexforge-brain-context-${randomUUID()}.tmp`);
    fs.writeFileSync(temporary, content, { flag: "wx", mode: 0o600 });
    try { fs.renameSync(temporary, target); }
    finally { fs.rmSync(temporary, { force: true }); }
  }, waitMs);
}
