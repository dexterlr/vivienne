import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { type CreatorNativeRoot } from "../../creator/creator-native-filesystem.server";
import { openBrainDataRoot } from "./brain-storage.server";
import { JarvisChatPolicyError } from "../../jarvis-chat/jarvis-chat-policy";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";
import type { ProjectMemoryEntry } from "./project-learning";
import { isStartupEvidenceText } from "./startup-evidence";
import { isPlannedTestDecision, linkVersionReports, parseDecisionChange } from "./decision-change";

type Supersession =
  | Readonly<{ version: 1; original: ProjectMemoryEntry; replacementText: string; at: string }>
  | Readonly<{ version: 2; original: ProjectMemoryEntry; replacementText: string; change: ProjectMemoryEntry }>;
const SOURCES = new Set(["jarvis", "creator", "project-note", "codex-chat", "brain-review"]);
const MAX_BYTES = 32_768;

function rootSegments(): string[] {
  const { testSuffix } = resolveJarvisCreatorRuntimeIdentity();
  return testSuffix ? [".codexforge", "brain-tests", testSuffix, "decision-supersessions"]
    : [".codexforge", "brain", "decision-supersessions"];
}

function digest(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? error.code : undefined;
}

function isDecisionSnapshot(value: unknown): value is ProjectMemoryEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<ProjectMemoryEntry>;
  return typeof entry.id === "string" && !!entry.id && entry.kind === "decision" &&
    typeof entry.text === "string" && !!entry.text && entry.relatedDecisionId === null &&
    typeof entry.sourceId === "string" && typeof entry.sourceLabel === "string" && SOURCES.has(entry.sourceType ?? "") &&
    typeof entry.at === "string" && Number.isFinite(Date.parse(entry.at)) &&
    (entry.supersedesDecisionId === undefined || typeof entry.supersedesDecisionId === "string") &&
    entry.supersededByDecisionId === undefined;
}

function isUserChange(entry: ProjectMemoryEntry) {
  return entry.kind === "decision" && (
    (entry.sourceType === "jarvis" && entry.id.startsWith(`jarvis:${entry.sourceId}:`)) ||
    (entry.sourceType === "codex-chat" && entry.id.startsWith(`codex-chat:${entry.sourceId}:user:`) &&
      (entry.sourceLabel === "User message" || entry.sourceLabel === "User-confirmed recommendation"))
  );
}

function readRecord(root: CreatorNativeRoot, key: string): Supersession {
  const bytes = root.readFile([key.slice(0, 2), key + ".json"], MAX_BYTES);
  const record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!isDecisionSnapshot(record?.original) || digest(record.original.id) !== key ||
      typeof record.replacementText !== "string" || !record.replacementText || record.replacementText.length > 480) {
    throw new Error("Invalid saved decision supersession.");
  }
  if (record.version === 1 && typeof record.at === "string" && Number.isFinite(Date.parse(record.at))) return record;
  const next = record.change;
  if (record.version !== 2 || !isDecisionSnapshot(next) || !isUserChange(next) || next.supersedesDecisionId ||
      next.id === record.original.id || Date.parse(next.at) < Date.parse(record.original.at) ||
      !isStartupEvidenceText(record.replacementText)) {
    throw new Error("Invalid saved decision supersession.");
  }
  return record;
}

function replacement(record: Supersession): ProjectMemoryEntry {
  if (record.version === 2) {
    const { original, change } = record;
    const next = { ...change, text: record.replacementText, supersedesDecisionId: original.id };
    const restriction = original.text.split(/(?<=[.!?])\s+/u).at(-1);
    if (restriction && isPlannedTestDecision(restriction) && change.changeContextId === original.id &&
        change.sourceId === original.sourceId && change.sourceType === original.sourceType && parseDecisionChange(change.text)?.runsPlannedTest) {
      return { ...next, planningRevision: { restriction, request: change.text } };
    }
    return next;
  }
  const id = `brain-review:${digest(record.original.id)}`;
  return { id, kind: "decision", text: record.replacementText, at: record.at, sourceId: id,
    sourceType: "brain-review", sourceLabel: "Brain review", relatedDecisionId: null,
    supersedesDecisionId: record.original.id };
}

function readRecords(): Supersession[] {
  let root: CreatorNativeRoot;
  try {
    root = openBrainDataRoot(rootSegments(), "existing");
  } catch (error) {
    if (errorCode(error) === "not_found") return [];
    throw error;
  }
  try {
    const records: Supersession[] = [];
    for (const bucket of root.listDirectory([])) {
      if (!/^[a-f0-9]{2}$/u.test(bucket)) continue;
      for (const file of root.listDirectory([bucket])) {
        if (!/^[a-f0-9]{64}\.json$/u.test(file)) continue;
        const key = file.slice(0, 64);
        if (!key.startsWith(bucket)) throw new Error("Misplaced decision supersession.");
        records.push(readRecord(root, key));
      }
    }
    return records;
  } finally {
    root.close();
  }
}

export function readDecisionHistory(entries: readonly ProjectMemoryEntry[]): Map<string, ProjectMemoryEntry> {
  const records = readRecords();
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  for (const record of records) byId.set(record.original.id, record.original);
  // A chat replacement keeps the message's ID. Its current wording takes precedence over the raw change clause.
  for (const record of records) {
    const next = replacement(record);
    byId.set(next.id, next);
  }
  // Apply links after loading every record so filesystem enumeration order cannot affect chains.
  for (const record of records) {
    const old = byId.get(record.original.id)!;
    byId.set(old.id, { ...old, supersededByDecisionId: replacement(record).id });
  }
  return byId;
}

export function withDecisionSupersessions(entries: readonly ProjectMemoryEntry[]): ProjectMemoryEntry[] {
  const byId = readDecisionHistory(entries);
  linkVersionReports(byId);
  return [...byId.values()].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

export function parseSupersession(body: unknown): { decisionId: string; replacementText: string } {
  if (!body || typeof body !== "object" || Object.keys(body).length !== 2 ||
      !("decisionId" in body) || typeof body.decisionId !== "string" || !body.decisionId || body.decisionId.length > 1024 ||
      !("replacementText" in body) || typeof body.replacementText !== "string") {
    throw new JarvisChatPolicyError(400, "invalid_request", "Choose a decision and enter its replacement.");
  }
  const text = body.replacementText.trim();
  if (!text || !isStartupEvidenceText(text)) {
    throw new JarvisChatPolicyError(400, "invalid_replacement",
      "Enter one line of plain decision text, up to 480 characters, suitable for the project briefing.");
  }
  return { decisionId: body.decisionId, replacementText: text };
}

/** Manual and automatic changes share the same atomic, single-winner boundary for each prior decision. */
function saveOrRead(record: Supersession): Supersession {
  const key = digest(record.original.id);
  const root = openBrainDataRoot(rootSegments(), "persistent");
  try {
    if (record.original.supersededByDecisionId) return readRecord(root, key);
    const bucket = key.slice(0, 2);
    const bytes = Buffer.from(JSON.stringify(record));
    if (bytes.length > MAX_BYTES) throw new Error("Decision exceeds the storage limit.");
    root.ensureDirectory([bucket]);
    try {
      root.writeAtomicExclusive([bucket, key + ".json"], `.supersede-${randomUUID()}.tmp`, bytes);
      return record;
    } catch (error) {
      if (!["already_exists", "conflict", "busy"].includes(String(errorCode(error)))) throw error;
      return readRecord(root, key);
    }
  } finally {
    root.close();
  }
}

export function writeDecisionSupersession(original: ProjectMemoryEntry, text: string): ProjectMemoryEntry {
  if (original.kind !== "decision") {
    throw new JarvisChatPolicyError(400, "not_a_decision", "Only a decision can be superseded.");
  }
  if (original.text.trim() === text) {
    throw new JarvisChatPolicyError(400, "unchanged_decision", "Enter a different decision.");
  }
  const saved = saveOrRead({ version: 1, original, replacementText: text, at: new Date().toISOString() });
  if (saved.version !== 1 || saved.replacementText !== text) {
    throw new JarvisChatPolicyError(409, "decision_superseded", "This decision already has a replacement. Refresh to see it.");
  }
  return replacement(saved);
}

/** Called inside the project reconciliation lock after resolving the change to a single current decision. */
export function writeChatDecisionSupersession(
  original: ProjectMemoryEntry, change: ProjectMemoryEntry, replacementText: string
): ProjectMemoryEntry | null {
  if (original.kind !== "decision" || !isDecisionSnapshot(change) || !isUserChange(change) ||
      change.supersedesDecisionId || change.id === original.id || Date.parse(change.at) < Date.parse(original.at) ||
      original.text.trim() === replacementText || !isStartupEvidenceText(replacementText)) return null;
  const saved = saveOrRead({ version: 2, original, change, replacementText });
  return saved.version === 2 && saved.change.id === change.id && saved.replacementText === replacementText
    ? replacement(saved) : null;
}
