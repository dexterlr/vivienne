import "server-only";

import { createHash } from "node:crypto";
import { openCreatorNativeRoot } from "../../creator/creator-native-filesystem.server";
import { containsPrivateAlphaSecretLikeContent } from "../../private-alpha/private-alpha-validation";
import type { ProjectMemoryEntry } from "./project-learning";
import { entryCountedRun } from "./counted-run-history";
import { reportsAppliedFix } from "./outcome-repair";

const NOTE_SOURCE = "docs/development/project-memory.md";
const MAX_NOTE_BYTES = 131_072;
const KINDS = { "Decision": "decision", "Worked": "worked", "Did not work": "did-not-work" } as const;

function safeText(value: string, limit: number) {
  return value.length > 0 && value.length <= limit && !/[\p{Cc}\p{Cf}\p{Cs}<>`"“”]/u.test(value) &&
    !/^['‘]|['’]$/u.test(value) && !containsPrivateAlphaSecretLikeContent(value);
}

function datedSection(line: string) {
  const match = /^## (\d{4}-\d{2}-\d{2})\s+[—–-]\s+(.+)$/u.exec(line);
  if (!match) return null;
  const [, date, title] = match;
  if (!safeText(title, 160)) return null;
  const at = `${date}T00:00:00.000Z`;
  const parsed = new Date(at);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === at ? { at, title } : null;
}

export function parseProjectNoteMemory(markdown: string): ProjectMemoryEntry[] {
  if (Buffer.byteLength(markdown, "utf8") > MAX_NOTE_BYTES) throw new Error("Project note exceeds its read limit.");
  const entries = new Map<string, ProjectMemoryEntry>();
  let section: ReturnType<typeof datedSection> = null;
  let sectionEntries: ProjectMemoryEntry[] = [];
  const workedReportIds = new Set<string>();
  const repairCitations: NonNullable<ProjectMemoryEntry["repairCitation"]>[] = [];
  let fence = "";
  let inComment = false;
  let inQuote = false;

  function finishSection() {
    const decisions = sectionEntries.filter((entry) => entry.kind === "decision");
    const fixes = sectionEntries.filter(entry => entry.kind === "worked");
    for (const entry of sectionEntries) {
      const relatedDecisionId = entry.kind !== "decision" && decisions.length === 1 ? decisions[0].id : null;
      const references = entry === decisions[0] && decisions.length === 1 && workedReportIds.size
        ? { workedReportIds: [...workedReportIds] } : {};
      const repairCitation = fixes.length === 1 && entry === fixes[0] && repairCitations.length === 1 &&
        reportsAppliedFix(entry.text) ? repairCitations[0] : undefined;
      entries.set(entry.id, { ...entry, relatedDecisionId, ...references, ...(repairCitation && { repairCitation }) });
    }
    sectionEntries = [];
    workedReportIds.clear();
    repairCitations.length = 0;
  }

  for (const line of markdown.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (fence) {
      if (trimmed.startsWith(fence) && [...trimmed].every((char) => char === fence[0])) fence = "";
      continue;
    }
    if (inComment || trimmed.includes("<!--")) {
      inComment = !trimmed.includes("-->");
      continue;
    }
    if (/^>/.test(trimmed)) inQuote = true;
    if (!trimmed || /^#{1,6} /u.test(line)) inQuote = false;
    if (inQuote) continue;
    const openingFence = /^ {0,3}(`{3,}|~{3,})/u.exec(line);
    if (openingFence) {
      fence = openingFence[1];
      continue;
    }
    if (/^#{1,6}(?:\s|$)/u.test(line)) {
      finishSection();
      section = datedSection(line.trimEnd());
      continue;
    }
    if (!section) continue;
    const repair = /^Verified repair: ((?:codex-chat|jarvis):[A-Za-z0-9._:-]+) \| ((?:exec-|call_)[A-Za-z0-9._-]+) \| (.+)$/u.exec(line);
    if (repair && safeText(repair[1], 480) && safeText(repair[2], 160) && safeText(repair[3], 120)) {
      repairCitations.push({ failureId: repair[1], executionId: repair[2], passedCheck: repair[3] });
      continue;
    }
    const reference = /^Worked report:\s+((?:codex-chat|jarvis):[A-Za-z0-9._:-]+)\s*$/u.exec(line);
    if (reference && safeText(reference[1], 480)) {
      workedReportIds.add(reference[1]);
      continue;
    }
    const labeled = /^(?:[-*] )?(Decision|Worked|Did not work):\s+(.+)$/u.exec(line);
    if (!labeled) continue;
    const kind = KINDS[labeled[1] as keyof typeof KINDS];
    const text = labeled[2].trim();
    if (!safeText(text, 480)) continue;
    const digest = createHash("sha256").update(JSON.stringify([section.at, section.title, kind, text])).digest("hex");
    sectionEntries.push({
      id: `project-note:${digest}`, kind, text, at: section.at, sourceLabel: section.title,
      sourceType: "project-note", sourceId: NOTE_SOURCE, relatedDecisionId: null,
    });
  }
  finishSection();
  return [...entries.values()];
}

/** Resolve exact references against surviving reports. Quotes, counts and timestamps remain at their original source. */
export function linkProjectNoteReports(entries: readonly ProjectMemoryEntry[], notes: readonly ProjectMemoryEntry[]): ProjectMemoryEntry[] {
  const presentDecisions = new Set(entries.filter(e => e.kind === "decision" && e.sourceType === "project-note").map(e => e.id));
  const claims = new Map<string, string | null>();
  for (const decision of notes) {
    if (decision.sourceType !== "project-note" || decision.kind !== "decision" || !presentDecisions.has(decision.id)) continue;
    for (const reportId of decision.workedReportIds ?? []) {
      const owner = claims.get(reportId);
      claims.set(reportId, owner === undefined || owner === decision.id ? decision.id : null);
    }
  }

  const resolved = new Map<string, string[]>();
  const linked = entries.map(entry => {
    const owner = claims.get(entry.id);
    if (!owner || entry.kind !== "worked" || (entry.sourceType !== "codex-chat" && entry.sourceType !== "jarvis") ||
        (entry.relatedDecisionId !== null && entry.relatedDecisionId !== owner)) return entry;
    const ids = resolved.get(owner);
    if (ids) ids.push(entry.id);
    else resolved.set(owner, [entry.id]);
    return entry.relatedDecisionId === owner ? entry : { ...entry, relatedDecisionId: owner };
  });
  return linked.map(entry => {
    if (entry.sourceType !== "project-note" || entry.kind !== "decision") return entry;
    const ids = resolved.get(entry.id);
    if (ids) return { ...entry, workedReportIds: ids.sort() };
    if (!entry.workedReportIds) return entry;
    const decision = { ...entry };
    delete decision.workedReportIds;
    return decision;
  });
}

/** Use the original report and the surviving command receipt, without copying either observation. */
export function linkVerifiedNoteRepairs(entries: ProjectMemoryEntry[]): ProjectMemoryEntry[] {
  const fixes = new Map<string, ProjectMemoryEntry | null>();
  for (const fix of entries) {
    if (fix.sourceType !== "project-note" || fix.kind !== "worked" || !fix.repairCitation) continue;
    const { failureId } = fix.repairCitation;
    fixes.set(failureId, fixes.has(failureId) ? null : fix);
  }
  if (!fixes.size) return entries;
  const reruns = new Map<string, ProjectMemoryEntry | null>();
  for (const entry of entries) {
    const run = entryCountedRun(entry);
    if (run) reruns.set(run.executionId, reruns.has(run.executionId) ? null : entry);
  }
  return entries.map(failure => {
    if (failure.kind !== "did-not-work" || failure.repair) return failure;
    const fix = fixes.get(failure.id);
    if (!fix?.repairCitation) return failure;
    const rerun = reruns.get(fix.repairCitation.executionId);
    if (!rerun) return failure;
    const run = entryCountedRun(rerun);
    if (!run || !run.passedChecks?.includes(fix.repairCitation.passedCheck) ||
        Date.parse(run.at) <= Date.parse(failure.at)) return failure;
    return { ...failure, repair: { fixId: fix.id, rerunId: rerun.id } };
  });
}

export async function readProjectNoteMemory(): Promise<ProjectMemoryEntry[]> {
  try {
    const root = openCreatorNativeRoot(["docs", "development"], "existing");
    try {
      const bytes = root.readFile(["project-memory.md"], MAX_NOTE_BYTES);
      return parseProjectNoteMemory(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } finally {
      root.close();
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "not_found") return [];
    throw error;
  }
}
