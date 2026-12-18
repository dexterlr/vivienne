import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { type CreatorNativeRoot } from "../../creator/creator-native-filesystem.server";
import { BrainStorageUnavailable, controlSegments, localDatabase, openBrainDataRoot, storageLocation, verifiedContainer } from "./brain-storage.server";
import { existsSync } from "node:fs";
import path from "node:path";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";
import { containsPrivateAlphaSecretLikeContent } from "../../private-alpha/private-alpha-validation";
import { isCorrectionCue } from "./decision-change";
import { isExitReportSubject } from "./chat-outcome-run";
import { isCountedCheckRun } from "./counted-check-run";
import { outcomeReportId } from "./outcome-identity";
import { isExecutedReport } from "./outcome-recap";
import { extractCodexChatMemory, type CodexHistoryRecord, type ProjectMemoryEntry } from "./project-learning";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const VARIANT_SUFFIX = /:v-[a-f0-9]{64}$/u;
// Each publication fits comfortably below the native filesystem's 1 MiB transfer limit.
// Numbered, immutable pages allow the archive as a whole to grow beyond that limit.
const PAGE_BYTES = 512 * 1024;
const ENTRIES_PER_PAGE = 128;
const MAX_CONTENTION_RETRIES = 12;

function archiveRoot(testSuffix?: string): string[] {
  if (testSuffix === undefined) return [".codexforge", "brain", "retained-chats"];
  if (process.env.NODE_ENV !== "test" || !/^[a-z0-9][a-z0-9-]{0,60}$/u.test(testSuffix)) {
    throw new Error("Invalid Brain archive test scope.");
  }
  return [".codexforge", "brain-tests", testSuffix, "retained-chats"];
}

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error ? error.code : null;
}

function existingRoot(segments: string[]): CreatorNativeRoot | null {
  try {
    return openBrainDataRoot(segments, "existing");
  } catch (error) {
    if (errorCode(error) === "not_found") return null;
    throw error;
  }
}

function memoryId(id: unknown, threadId: string): id is string {
  const prefix = `codex-chat:${threadId}:`;
  return typeof id === "string" && id.startsWith(prefix) &&
    /^(?:user|assistant|command|confirmation):[A-Za-z0-9._-]{1,160}:(?:0|[1-9]\d{0,8})(?::v-[a-f0-9]{64})?$/u.test(id.slice(prefix.length));
}

function validateEntry(value: unknown, threadId: string): asserts value is ProjectMemoryEntry {
  if (!value || typeof value !== "object") throw new Error("Invalid retained chat memory.");
  const e = value as Partial<ProjectMemoryEntry>;
  if (Object.keys(e).length !== 8 + Number(e.changeContextId !== undefined) + Number(e.outcomeRunId !== undefined) +
      Number(e.changeCue !== undefined) + Number(e.countedRuns !== undefined) + Number(e.outcomeRunSubject !== undefined) ||
      e.sourceType !== "codex-chat" || e.sourceId !== threadId ||
      !memoryId(e.id, threadId) || typeof e.at !== "string" ||
      !Number.isFinite(Date.parse(e.at)) || new Date(e.at).toISOString() !== e.at ||
      (e.kind !== "worked" && e.kind !== "did-not-work" && e.kind !== "decision") ||
      (e.sourceLabel !== "User message" && e.sourceLabel !== "Assistant report" && e.sourceLabel !== "Command result" && e.sourceLabel !== "Chat retelling" &&
       e.sourceLabel !== "User-confirmed recommendation" && e.sourceLabel !== "Delegated task") ||
      (e.sourceLabel === "Assistant report") !== e.id.startsWith(`codex-chat:${threadId}:assistant:`) ||
      (e.sourceLabel === "Assistant report" && e.kind === "decision") ||
      (e.sourceLabel === "Command result") !== e.id.startsWith("codex-chat:" + threadId + ":command:") ||
      (e.sourceLabel === "Chat retelling") !== e.id.startsWith("codex-chat:" + threadId + ":confirmation:") ||
      (e.sourceLabel === "Chat retelling" && (e.kind === "decision" || e.relatedDecisionId !== null ||
        e.outcomeRunId !== undefined || e.countedRuns !== undefined)) ||
      (e.sourceLabel === "Command result" && (!e.countedRuns || e.relatedDecisionId !== null ||
        e.id !== "codex-chat:" + threadId + ":command:" + e.outcomeRunId + ":0")) ||
      (e.countedRuns !== undefined && ((!Array.isArray(e.countedRuns) || e.countedRuns.length !== 1) ||
        !isCountedCheckRun(e.countedRuns[0]) || e.countedRuns[0].executionId !== e.outcomeRunId ||
        e.countedRuns[0].at > e.at || e.kind !== "worked" ||
        (e.sourceLabel !== "Command result" && e.sourceLabel !== "Assistant report"))) ||
      ((e.sourceLabel === "User-confirmed recommendation" || e.sourceLabel === "Delegated task") && e.kind !== "decision") ||
      (e.relatedDecisionId !== null && (!memoryId(e.relatedDecisionId, threadId) || e.kind === "decision")) ||
      (e.outcomeRunId !== undefined && (e.kind === "decision" || typeof e.outcomeRunId !== "string" ||
        !/^[A-Za-z0-9._-]{1,160}$/u.test(e.outcomeRunId))) ||
      (e.outcomeRunSubject !== undefined && (!e.outcomeRunId || e.sourceLabel !== "Assistant report" ||
        !isExitReportSubject(e.outcomeRunSubject, e.text, e.kind === "worked") || containsPrivateAlphaSecretLikeContent(e.outcomeRunSubject))) ||
      (e.changeContextId !== undefined && (e.kind !== "decision" || !memoryId(e.changeContextId, threadId) ||
        e.changeContextId === e.id || !e.changeContextId.startsWith(`codex-chat:${threadId}:user:`))) ||
      (e.changeCue !== undefined && (e.kind !== "decision" || e.sourceLabel !== "User message" ||
        typeof e.changeCue !== "string" || e.changeCue.length > 480 || !isCorrectionCue(e.changeCue))) ||
      typeof e.text !== "string" || !e.text.trim() || e.text.length > 480 ||
      /[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(e.text) || containsPrivateAlphaSecretLikeContent(e.text) ||
      /\b(?:password|passphrase|api[_ -]?key|access[_ -]?token|client[_ -]?secret)\s*(?:[:=]|\bis\b)\s*\S/iu.test(e.text)) {
    throw new Error("Invalid retained chat memory.");
  }
}

function ordered(entries: ProjectMemoryEntry[]): ProjectMemoryEntry[] {
  return entries.sort((left, right) => left.at.localeCompare(right.at) || left.id.localeCompare(right.id));
}

function variantId(entry: ProjectMemoryEntry): string {
  const content = JSON.stringify([entry.kind, entry.text, entry.relatedDecisionId]);
  return `${entry.id}:v-${createHash("sha256").update(content).digest("hex")}`;
}

function enrichesCountedRun(previous: ProjectMemoryEntry, candidate: ProjectMemoryEntry): boolean {
  const run = candidate.countedRuns?.[0];
  if (!run) return false;
  const saved = previous.countedRuns?.[0];
  if (!saved) return !previous.outcomeRunId || previous.outcomeRunId === run.executionId ||
    previous.id.includes(":assistant:" + previous.outcomeRunId + ":");
  // Re-reading the original command may recover its printed assertion labels. A replay
  // may only add those labels to the already verified receipt, never replace its totals.
  return !saved.passedChecks && !!run.passedChecks?.length && saved.executionId === run.executionId &&
    saved.threadId === run.threadId && saved.turnId === run.turnId && saved.at === run.at &&
    saved.check === run.check && saved.passedAssertions === run.passedAssertions;
}

function newEntries(observed: readonly ProjectMemoryEntry[], saved: Map<string, ProjectMemoryEntry>): ProjectMemoryEntry[] {
  const pending: ProjectMemoryEntry[] = [];
  const decisions = new Map<string, string>();
  // The input is decision-first, so even a multi-page write publishes cited evidence in order.
  for (const entry of observed) {
    let candidate = entry;
    if (entry.changeContextId) {
      const { changeContextId, ...evidence } = entry;
      const previousDecision = decisions.get(changeContextId) ??
        (saved.get(changeContextId)?.kind === "decision" ? changeContextId : undefined);
      candidate = previousDecision ? { ...evidence, changeContextId: previousDecision } : evidence;
    }
    if (entry.relatedDecisionId) {
      const target = decisions.get(entry.relatedDecisionId) ??
        (saved.get(entry.relatedDecisionId)?.kind === "decision" ? entry.relatedDecisionId : null);
      candidate = { ...entry, relatedDecisionId: target };
    }
    const original = saved.get(entry.id);
    if (original && (original.kind !== candidate.kind || original.text !== candidate.text ||
        (candidate.relatedDecisionId !== null && original.relatedDecisionId !== candidate.relatedDecisionId))) {
      candidate = { ...candidate, id: variantId(candidate) };
    }
    if (entry.kind === "decision") decisions.set(entry.id, candidate.id);
    const previous = saved.get(candidate.id);
    if (!previous) pending.push(candidate);
    else if ((candidate.changeContextId && !previous.changeContextId) || (candidate.changeCue && !previous.changeCue)) {
      // An earlier capture may predate context tracking, or may have seen only the final message.
      pending.push({ ...previous,
        ...(candidate.changeContextId && !previous.changeContextId ? { changeContextId: candidate.changeContextId } : {}),
        ...(candidate.changeCue && !previous.changeCue ? { changeCue: candidate.changeCue } : {}),
      });
    } else if (enrichesCountedRun(previous, candidate)) {
      pending.push({ ...previous, outcomeRunId: candidate.outcomeRunId, countedRuns: candidate.countedRuns });
    } else if (candidate.outcomeRunId && (!previous.outcomeRunId || (candidate.outcomeRunId === previous.outcomeRunId &&
        candidate.outcomeRunSubject && !previous.outcomeRunSubject))) {
      pending.push({ ...previous, outcomeRunId: candidate.outcomeRunId,
        ...(candidate.outcomeRunSubject ? { outcomeRunSubject: candidate.outcomeRunSubject } : {}) });
    }
  }
  return pending;
}

// A corrected historical quote may be replayed at another clause index by a newer extractor.
// Scope the correction to the source message and the exact finding, so a new run remains eligible.
export function retainedOutcomeCopyDigest(entry: ProjectMemoryEntry): string {
  const message = entry.id.replace(/:\d+(?::v-[a-f0-9]{64})?$/u, "");
  return createHash("sha256").update(JSON.stringify([message, entry.kind, entry.text])).digest("hex");
}

function reportRowDigest(reportId: string, at: string, executionId: string) {
  return createHash("sha256").update(JSON.stringify([reportId, at, executionId])).digest("hex");
}

function withdrawnCheckedClaims(saved: Iterable<ProjectMemoryEntry>, observedRows: ReadonlySet<string>,
  observedClaims: ReadonlySet<string>, excluded: ReadonlySet<string>) {
  const withdrawn = new Set<string>();
  if (!observedRows.size) return withdrawn;
  for (const entry of saved) {
    if (!isExecutedReport(entry) || !observedRows.has(reportRowDigest(outcomeReportId(entry), entry.at, entry.outcomeRunId))) continue;
    const digest = retainedOutcomeCopyDigest(entry);
    if (!observedClaims.has(digest) && !excluded.has(digest)) withdrawn.add(digest);
    if (withdrawn.size === ENTRIES_PER_PAGE) break;
  }
  return withdrawn;
}

function readPage(root: CreatorNativeRoot, file: string[], threadId: string, page: number, copies: Set<string>): ProjectMemoryEntry[] | null {
  let bytes: Buffer;
  try {
    bytes = root.readFile(file, PAGE_BYTES);
  } catch (error) {
    if (errorCode(error) === "not_found") return null;
    throw error;
  }
  const record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  // A correction may keep other findings on the page. An explicit empty marker
  // holds its page number when there is nothing left; a missing page remains an error.
  if ((record?.correction === "discarded-non-evidence" || record?.correction === "withdrawn-checked-report") &&
      record.threadId === threadId && record.page === page) {
    if (record.correction === "withdrawn-checked-report" && (record.version !== 2 ||
        !Array.isArray(record.entries) || record.entries.length || !Array.isArray(record.outcomeCopies) || !record.outcomeCopies.length)) {
      throw new Error("Invalid checked report withdrawal.");
    }
    if (record.outcomeCopies !== undefined) {
      if (!Array.isArray(record.outcomeCopies) || record.outcomeCopies.length > ENTRIES_PER_PAGE ||
          !record.outcomeCopies.every((digest: unknown) => typeof digest === "string" && /^[a-f0-9]{64}$/u.test(digest))) {
        throw new Error("Invalid retained outcome correction.");
      }
      for (const digest of record.outcomeCopies) copies.add(digest);
    }
    if (record.version === 2 && Array.isArray(record.entries) && record.entries.length === 0) return [];
  }
  if (record?.version !== 1 || record.threadId !== threadId || record.page !== page ||
      !Array.isArray(record.entries) || !record.entries.length || record.entries.length > ENTRIES_PER_PAGE) {
    throw new Error("Invalid retained chat memory page.");
  }
  for (const entry of record.entries) validateEntry(entry, threadId);
  return record.entries;
}

// A missing page is the end only when the next committed files do not already exist.
// This also detects loss of the last page in a full bucket. No mutable index is required.
function hasLaterPage(root: CreatorNativeRoot, bucket: number, page: number): boolean {
  try {
    const names = root.listDirectory([`pages-${bucket}`]);
    if (names.some(name => /^\d+\.json$/u.test(name) && Number.parseInt(name, 10) > page)) return true;
  } catch (error) {
    if (errorCode(error) !== "not_found") throw error;
  }
  try {
    root.stat([`pages-${bucket + 1}`]);
    return true;
  } catch (error) {
    if (errorCode(error) === "not_found") return false;
    throw error;
  }
}

function mergePages(
  root: CreatorNativeRoot, threadId: string, observations: readonly ProjectMemoryEntry[], observedRows: ReadonlySet<string>
): ProjectMemoryEntry[] {
  const saved = new Map<string, ProjectMemoryEntry>();
  const copies = new Set<string>();
  const observedClaims = new Set(observedRows.size ? observations.filter(entry => entry.sourceLabel === "Assistant report").map(retainedOutcomeCopyDigest) : []);
  const isEvidence = (entry: ProjectMemoryEntry) =>
    !copies.size || entry.kind === "decision" || !copies.has(retainedOutcomeCopyDigest(entry));
  let pending: ProjectMemoryEntry[] | null = null;
  let pendingOffset = 0;
  let contention = 0;
  let page = 1;
  for (;;) {
    const bucket = Math.floor((page - 1) / 256);
    const file = [`pages-${bucket}`, `${page}.json`];
    let entries: ProjectMemoryEntry[] | null;
    try {
      entries = readPage(root, file, threadId, page, copies);
      if (!entries) {
        if (hasLaterPage(root, bucket, page)) {
          // A competing writer may have published several pages after our initial read.
          if (readPage(root, file, threadId, page, copies)) continue;
          throw new Error("The retained chat archive has a missing page.");
        }
        if (pending === null) {
          pending = newEntries(observations.filter(isEvidence), saved);
          pendingOffset = 0;
        }
        if (pendingOffset === pending.length) {
          // Only a still-present, identity-matched projection row can withdraw a claim.
          // Missing rows, incomplete rollouts and a deleted chat cannot retract prior evidence.
          const withdrawn = withdrawnCheckedClaims(saved.values(), observedRows, observedClaims, copies);
          if (!withdrawn.size) return ordered([...saved.values()].filter(isEvidence));
          root.writeAtomicExclusive(file, `.page-${randomUUID()}.tmp`, Buffer.from(JSON.stringify({
            version: 2, threadId, page, correction: "withdrawn-checked-report", outcomeCopies: [...withdrawn], entries: []
          })));
          for (const digest of withdrawn) copies.add(digest);
          page++;
          continue;
        }
        entries = pending.slice(pendingOffset, pendingOffset + ENTRIES_PER_PAGE);
        let bytes = Buffer.from(JSON.stringify({ version: 1, threadId, page, entries }));
        while (bytes.length > PAGE_BYTES && entries.length > 1) {
          entries = entries.slice(0, Math.ceil(entries.length / 2));
          bytes = Buffer.from(JSON.stringify({ version: 1, threadId, page, entries }));
        }
        if (bytes.length > PAGE_BYTES) throw new Error("Retained chat memory page is too large.");
        root.writeAtomicExclusive(file, `.page-${randomUUID()}.tmp`, bytes);
        pendingOffset += entries.length;
      } else {
        // A competing process may have won a page with a different original decision.
        // Rebuild pending variant IDs and links against that winner at the new tail.
        pending = null;
      }
    } catch (error) {
      const code = errorCode(error);
      if ((code === "already_exists" || code === "conflict" || code === "busy") &&
          ++contention <= MAX_CONTENTION_RETRIES) continue;
      throw error;
    }
    contention = 0;
    for (const entry of entries) {
      const previous = saved.get(entry.id);
      // A later immutable page may enrich the same evidence with its verified conversation context.
      const addsContext = previous && (enrichesCountedRun(previous, entry) || (!previous.changeContextId && entry.changeContextId) || (!previous.changeCue && entry.changeCue) ||
        (!previous.outcomeRunId && entry.outcomeRunId) || (!previous.outcomeRunSubject && entry.outcomeRunSubject && previous.outcomeRunId === entry.outcomeRunId)) &&
        entry.kind === previous.kind && entry.text === previous.text && entry.at === previous.at &&
        entry.sourceLabel === previous.sourceLabel && entry.relatedDecisionId === previous.relatedDecisionId;
      const reference = entry.changeContextId ?? entry.relatedDecisionId;
      if ((previous && !addsContext) || (reference && saved.get(reference)?.kind !== "decision")) {
        throw new Error("Retained chat memory page has an inconsistent evidence link or identity.");
      }
      saved.set(entry.id, entry);
    }
    page++;
  }
}

function mergeObservations(
  threadId: string, observed: readonly ProjectMemoryEntry[], testSuffix?: string, observedRows: readonly string[] = []
): ProjectMemoryEntry[] {
  if (!UUID.test(threadId)) throw new Error("Invalid retained chat identity.");
  if (!Array.isArray(observedRows) || !observedRows.every(value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value))) {
    throw new Error("Invalid projected report identities.");
  }
  const observations = new Map<string, ProjectMemoryEntry>();
  for (const entry of observed) {
    validateEntry(entry, threadId);
    if (VARIANT_SUFFIX.test(entry.id)) throw new Error("Expected a source entry rather than an archived version.");
    if (!observations.has(entry.id)) observations.set(entry.id, entry);
  }
  const directory = [...archiveRoot(testSuffix), threadId];
  let root = observations.size ? openBrainDataRoot(directory, "persistent") : existingRoot(directory);
  if (!root) return [];
  if (!observations.size && observedRows.length) {
    // A wholly neutral edit may need to append a withdrawal to an existing archive.
    root.close();
    root = openBrainDataRoot(directory, "persistent");
  }
  try {
    const decisionsFirst = [...observations.values()].sort((a, b) =>
      Number(b.kind === "decision") - Number(a.kind === "decision"));
    return mergePages(root, threadId, decisionsFirst, new Set(observedRows));
  } finally {
    root.close();
  }
}

const queueFile = path.join(CODEXFORGE_PROJECT_ROOT, ...controlSegments, "pending-capture.sqlite");
export class BrainCaptureQueued extends Error {}

function savePending(threadId: string, entries: readonly ProjectMemoryEntry[], observedRows: readonly string[]) {
  const payload = JSON.stringify(observedRows.length ? { entries, observedRows } : entries);
  const db = localDatabase("pending-capture.sqlite");
  try {
    db.exec("PRAGMA busy_timeout=1200; CREATE TABLE IF NOT EXISTS captures (id INTEGER PRIMARY KEY, thread TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(thread, digest))");
    db.prepare("INSERT OR IGNORE INTO captures(thread,digest,payload) VALUES(?,?,?)")
      .run(threadId, createHash("sha256").update(payload).digest("hex"), payload);
  } finally { db.close(); }
}

/** Publish in arrival order. A crash between archive publication and acknowledgement replays the original IDs. */
export function replayPendingCaptures() {
  if (!existsSync(queueFile)) return;
  const db = localDatabase("pending-capture.sqlite");
  try {
    db.exec("PRAGMA busy_timeout=250; PRAGMA secure_delete=ON");
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='captures'").get()) return;
    while (db.prepare("SELECT 1 FROM captures LIMIT 1").get()) {
      db.exec("BEGIN IMMEDIATE");
      const row = db.prepare("SELECT thread,payload,digest FROM captures ORDER BY id LIMIT 1").get();
      if (row) {
        if (typeof row.thread !== "string" || typeof row.payload !== "string" || createHash("sha256").update(row.payload).digest("hex") !== row.digest) {
          throw new Error("Invalid queued Brain capture.");
        }
        const capture = JSON.parse(row.payload);
        if (Array.isArray(capture)) mergeObservations(row.thread, capture);
        else mergeObservations(row.thread, capture.entries, undefined, capture.observedRows);
        db.prepare("DELETE FROM captures WHERE thread=? AND digest=?").run(row.thread, String(row.digest));
      }
      db.exec("COMMIT");
    }
  } finally { db.close(); }
}

/** Call only with final message rows from this project's verified desktop projection. */
export function mergeProjectedChatMemory(threadId: string, messages: readonly CodexHistoryRecord[], entries = extractCodexChatMemory(threadId, messages)) {
  const rows = new Set<string>();
  for (const row of messages) {
    if (row.role !== "assistant") continue;
    const reportId = `codex-chat:${threadId}:assistant:${row.id}`;
    // The same final message can become temporarily unclassifiable if the command
    // projection is incomplete. Require the original execution to be visible too.
    for (const run of row.checkRuns ?? []) rows.add(reportRowDigest(reportId, row.at, run.id));
    for (const run of row.countedRuns ?? []) rows.add(reportRowDigest(reportId, row.at, run.executionId));
  }
  return saveRetainedChatMemory(threadId, entries, undefined, [...rows]);
}

export function mergeRetainedChatMemory(threadId: string, observed: readonly ProjectMemoryEntry[], testSuffix?: string) {
  return saveRetainedChatMemory(threadId, observed, testSuffix, []);
}

function saveRetainedChatMemory(threadId: string, observed: readonly ProjectMemoryEntry[], testSuffix: string | undefined, observedRows: readonly string[]) {
  if (testSuffix || (!observed.length && !observedRows.length)) return mergeObservations(threadId, observed, testSuffix);
  try {
    replayPendingCaptures();
    return mergeObservations(threadId, observed, undefined, observedRows);
  } catch (error) {
    // The queue accepts the same bounded project evidence as the archive; it never accepts raw chat turns.
    if (!(error instanceof BrainStorageUnavailable || (error instanceof Error && "errcode" in error && error.errcode === 5))) {
      // The volume may have disconnected after its identity was checked, during the native operation.
      try { verifiedContainer(storageLocation()); }
      catch (cause) { if (cause instanceof BrainStorageUnavailable) error = cause; }
      if (!(error instanceof BrainStorageUnavailable)) throw error;
    }
    if (!UUID.test(threadId)) throw new Error("Invalid queued chat identity.");
    for (const entry of observed) {
      validateEntry(entry, threadId);
      if (VARIANT_SUFFIX.test(entry.id)) throw new Error("Expected a source entry for capture.");
    }
    savePending(threadId, observed, observedRows);
    throw new BrainCaptureQueued("Project evidence is queued locally for the selected Brain store.");
  }
}

export function readAllRetainedChatMemory(testSuffix?: string, excludedThreadId?: string): ProjectMemoryEntry[] {
  if (!testSuffix) replayPendingCaptures();
  const root = existingRoot(archiveRoot(testSuffix));
  if (!root) return [];
  try {
    const entries: ProjectMemoryEntry[] = [];
    for (const threadId of root.listDirectory([])) {
      if (UUID.test(threadId) && threadId !== excludedThreadId) {
        for (const entry of mergeRetainedChatMemory(threadId, [], testSuffix)) entries.push(entry);
      }
    }
    return ordered(entries);
  } finally {
    root.close();
  }
}
