import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";
import { openBrainDataRoot } from "./brain-storage.server";
import { extractChatGPTEvidence } from "./chatgpt-project-extract";
import { assessChatGPTSourceNote } from "./chatgpt-source-note";

type Role = "user" | "assistant";
type Evidence = { kind: "decision" | "reported-outcome" | "source-note"; text: string };
type Revision = number | null;
type SourceDate = { turnCompletedAt?: string };
type Row = SourceDate & { conversationId: string; messageId: string; revision: Revision; role: Role; digest: string | null; evidence: Evidence | null; ambiguous?: true };
type Project = { id: string; generation: string; rows: Row[]; alias?: string };
type State = { version: 1; projects: Project[] };
type Event = SourceDate & { version: 1; projectId: string; conversationId: string; messageId: string; revision: Revision; role: Role; text: string; truncated: false };
type Status = "stored" | "superseded" | "unchanged" | "ignored" | "stale";
type Receipt = Pick<Event, "projectId" | "conversationId" | "messageId" | "revision"> &
  SourceDate & { currentRevision: Revision; retained: boolean; status: Status };
type SkipReason = Exclude<ReturnType<typeof assessChatGPTSourceNote>["reason"], "eligible">;
type NoteReceipt = Receipt & { kind: Evidence["kind"] | null; reason?: SkipReason };
type Mode = "ingest" | "reconsider" | "source-note";
type Failure = "invalid_input" | "incomplete_message" | "input_too_large" | "not_enrolled" | "revision_conflict" |
  "revision_mode_conflict" | "ambiguous_edit" | "author_conflict" | "turn_date_conflict" | "alias_conflict" | "not_reconsiderable" |
  "store_invalid" | "store_full" | "store_unavailable" | "store_busy";
class StoreError extends Error {
  constructor(readonly code: Failure) { super(code); }
}
const fail = (code: Failure): never => { throw new StoreError(code); };
const file = ["projects.json"];
const maxBytes = 512 * 1024, maxProjects = 32, maxRows = 512, maxInputBytes = 16 * 1024;
const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,96}$/u.test(v);
const rev = (v: unknown): v is Revision => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v > 0);
const role = (v: unknown): v is Role => v === "user" || v === "assistant";
const owns = (v: unknown, key: string) => v !== null && typeof v === "object" && Object.prototype.hasOwnProperty.call(v, key);
function sourceDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(v)) return false;
  const time = Date.parse(v);
  return Number.isFinite(time) && new Date(time).toISOString() === v;
}
function normalizedAlias(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 96 || !/^[A-Za-z0-9 _-]+$/u.test(v)) return null;
  const name = v.trim().replace(/ +/gu, " ").toLowerCase();
  return /^[a-z0-9][a-z0-9 _-]{0,47}$/u.test(name) ? name : null;
}
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === keys.length &&
    keys.every(key => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field?.enumerable === true && "value" in field;
    });
}
function parseEvent(value: unknown): Event {
  if (typeof value !== "object" || value === null) return fail("invalid_input");
  if (Object.getOwnPropertyDescriptor(value, "truncated")?.value !== false) return fail("incomplete_message");
  const keys = ["version", "projectId", "conversationId", "messageId", "revision", "role", "text", "truncated"];
  const dated = owns(value, "turnCompletedAt");
  if (!exact(value, dated ? [...keys, "turnCompletedAt"] : keys) ||
      value.version !== 1 || !id(value.projectId) || !id(value.conversationId) || !id(value.messageId) ||
      !rev(value.revision) || !role(value.role) || typeof value.text !== "string" ||
      (dated && !sourceDate(value.turnCompletedAt))) return fail("invalid_input");
  if (value.text.length > maxInputBytes || Buffer.byteLength(value.text) > maxInputBytes) return fail("input_too_large");
  return { version: 1, projectId: value.projectId, conversationId: value.conversationId, messageId: value.messageId,
    revision: value.revision, role: value.role, text: value.text, truncated: false,
    ...(typeof value.turnCompletedAt === "string" ? { turnCompletedAt: value.turnCompletedAt } : {}) };
}
const bodyDigest = (author: Role, text: string) => createHash("sha256").update(JSON.stringify([author, text])).digest("hex");
function validEvidence(value: unknown, author: Role, digest: string): value is Evidence {
  if (!exact(value, ["kind", "text"]) || typeof value.text !== "string") return false;
  if (value.kind === "source-note") {
    // A note is the admitted *entire* original body. Unlike a typed excerpt it can also verify the recorded digest.
    const checked = assessChatGPTSourceNote(value.text);
    return checked.reason === "eligible" && checked.note === value.text && digest === bodyDigest(author, value.text);
  }
  const checked = extractChatGPTEvidence(author, value.text);
  return checked !== null && checked.kind === value.kind && checked.text === value.text;
}
function decode(bytes: Buffer): State {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!exact(value, ["version", "projects"]) || value.version !== 1 || !Array.isArray(value.projects) ||
        value.projects.length > maxProjects) return fail("store_invalid");
    const projects = new Set<string>(), aliases = new Set<string>();
    let rows = 0;
    for (const p of value.projects) {
      const pinned = owns(p, "alias");
      if (!exact(p, pinned ? ["id", "generation", "rows", "alias"] : ["id", "generation", "rows"]) ||
          !id(p.id) || projects.has(p.id) ||
          typeof p.generation !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(p.generation) ||
          !Array.isArray(p.rows) || (rows += p.rows.length) > maxRows) return fail("store_invalid");
      if (pinned) {
        if (typeof p.alias !== "string" || normalizedAlias(p.alias) !== p.alias || aliases.has(p.alias)) return fail("store_invalid");
        aliases.add(p.alias);
      }
      projects.add(p.id);
      const messages = new Set<string>();
      for (const r of p.rows) {
        const keys = ["conversationId", "messageId", "revision", "role", "digest", "evidence"];
        const flagged = owns(r, "ambiguous"), dated = owns(r, "turnCompletedAt");
        if (flagged) keys.push("ambiguous");
        if (dated) keys.push("turnCompletedAt");
        if (!exact(r, keys) || !id(r.conversationId) || !id(r.messageId) || !rev(r.revision) || !role(r.role) ||
            (dated && !sourceDate(r.turnCompletedAt))) return fail("store_invalid");
        if (flagged) {
          if (r.ambiguous !== true || r.revision !== null || r.digest !== null || r.evidence !== null) return fail("store_invalid");
        } else if (typeof r.digest !== "string" || !/^[0-9a-f]{64}$/u.test(r.digest) ||
                   (r.evidence !== null && !validEvidence(r.evidence, r.role, r.digest))) return fail("store_invalid");
        const key = r.conversationId + ":" + r.messageId;
        if (messages.has(key)) return fail("store_invalid");
        messages.add(key);
      }
    }
    for (const projectId of projects) if (aliases.has(projectId.toLowerCase())) return fail("store_invalid");
    // Reject duplicate JSON keys, trailing data and noncanonical encodings.
    if (!Buffer.from(JSON.stringify(value)).equals(bytes)) return fail("store_invalid");
    return value as State;
  } catch { return fail("store_invalid"); }
}

function directory(suffix?: string) {
  if (suffix !== undefined && (process.env.NODE_ENV !== "test" || !/^[a-z0-9][a-z0-9-]{0,60}$/u.test(suffix))) {
    return fail("invalid_input");
  }
  const scope = suffix ?? resolveJarvisCreatorRuntimeIdentity().testSuffix;
  return [".codexforge", ...(scope ? ["brain-tests", scope] : ["brain"]), "chatgpt-project-evidence"];
}
const nativeCode = (e: unknown) => e && typeof e === "object" && "code" in e ? e.code : null;
function read(segments: string[]): { state: State; raw: Buffer | null } {
  try {
    const root = openBrainDataRoot(segments, "existing");
    try {
      const raw = root.readFile(file, maxBytes);
      return { state: decode(raw), raw };
    } finally { root.close(); }
  } catch (error) {
    if (nativeCode(error) !== "not_found") throw error;
    return { state: { version: 1, projects: [] }, raw: null };
  }
}

// Enrollment and all rows share one bounded publication. A forget therefore cannot leave
// evidence orphaned, and two concurrent enrollments cannot bypass the project limit.
function access<T>(suffix: string | undefined, visit: (state: State) => { result: T; changed?: boolean }): T {
  for (let i = 0; i < 12; i++) {
    try {
      const segments = directory(suffix);
      const { state, raw } = read(segments);
      const { result, changed } = visit(state);
      if (!changed) return result;
      const next = Buffer.from(JSON.stringify(state));
      if (next.length > maxBytes) return fail("store_full");
      const root = openBrainDataRoot(segments, "persistent");
      try {
        const temp = randomUUID() + ".tmp";
        if (raw) root.writeAtomicReplace(file, temp, next, raw, null, null);
        else root.writeAtomicExclusive(file, temp, next);
      } finally { root.close(); }
      return result;
    } catch (error) {
      if (error instanceof StoreError) throw error;
      const code = nativeCode(error);
      if (code === "busy" || code === "already_exists" || code === "compare_mismatch" || code === "conflict") continue;
      return fail(code === "too_large" ? "store_invalid" : "store_unavailable");
    }
  }
  return fail("store_busy");
}

export function setChatGPTProjectEnrolled(projectId: string, enrolled: boolean, testSuffix?: string) {
  if (!id(projectId) || typeof enrolled !== "boolean") return fail("invalid_input");
  return access(testSuffix, state => {
    const i = state.projects.findIndex(p => p.id === projectId);
    const result = { projectId, enrolled };
    if ((i !== -1) === enrolled) return { result };
    if (enrolled) {
      if (state.projects.some(p => p.alias === projectId.toLowerCase())) return fail("alias_conflict");
      if (state.projects.length >= maxProjects) return fail("store_full");
      state.projects.push({ id: projectId, generation: randomUUID(), rows: [] });
    } else state.projects.splice(i, 1);
    return { result, changed: true };
  });
}

/** Enrollment and naming are operator actions, never fields accepted from ingestion. */
export function pinChatGPTProjectAlias(projectId: string, alias: string, testSuffix?: string) {
  const name = normalizedAlias(alias);
  if (!id(projectId) || !name) return fail("invalid_input");
  let generation: string | undefined;
  return access(testSuffix, state => {
    const project = state.projects.find(p => p.id === projectId);
    if (!project || (generation !== undefined && project.generation !== generation)) return fail("not_enrolled");
    generation = project.generation;
    const result = { projectId, alias: name };
    if (project.alias === name) return { result };
    if (project.alias || state.projects.some(p => p.alias === name || p.id.toLowerCase() === name)) return fail("alias_conflict");
    project.alias = name;
    return { result, changed: true };
  });
}

function publish(input: unknown, testSuffix: string | undefined, mode: "source-note"): NoteReceipt;
function publish(input: unknown, testSuffix: string | undefined, mode: "ingest" | "reconsider"): Receipt;
function publish(input: unknown, testSuffix: string | undefined, mode: Mode): Receipt | NoteReceipt {
  const { projectId, conversationId, messageId, revision, role: author, text, turnCompletedAt } = parseEvent(input);
  const digest = bodyDigest(author, text);
  const reconsider = mode === "reconsider";
  const classify = (): { evidence: Evidence | null; reason?: SkipReason } => {
    if (mode !== "source-note") return { evidence: extractChatGPTEvidence(author, text) };
    const { note, reason } = assessChatGPTSourceNote(text);
    if (reason !== "eligible" && note === null) return { evidence: null, reason };
    if (reason === "eligible" && note === text) return { evidence: { kind: "source-note", text: note } };
    return fail("invalid_input");
  };
  let generation: string | undefined;
  // Return this sentinel from the CAS visitor so publication completes BEFORE reporting ambiguity.
  const result = access<Receipt | "ambiguous_edit">(testSuffix, state => {
    const project = state.projects.find(p => p.id === projectId);
    if (!project || (generation !== undefined && project.generation !== generation)) return fail("not_enrolled");
    generation = project.generation;
    const prior = project.rows.find(r => r.conversationId === conversationId && r.messageId === messageId);
    const receipt = (status: Status, row: Row, reason?: SkipReason): Receipt | NoteReceipt => ({
      projectId, conversationId, messageId, revision, currentRevision: row.revision, retained: row.evidence !== null, status,
      ...(row.turnCompletedAt ? { turnCompletedAt: row.turnCompletedAt } : {}),
      ...(mode === "source-note" ? { kind: row.evidence?.kind ?? null, ...(reason ? { reason } : {}) } : {}),
    });
    const replay = (row: Row) => {
      if (reconsider || (mode === "source-note" && !row.evidence)) {
        if (row.evidence) return { result: receipt("unchanged", row) };
        const { evidence, reason } = classify();
        if (!evidence) {
          // Preserve the historical reconsider contract. A note submission may enrich the same
          // observation's source date even when the body itself must remain unretained.
          const changed = mode === "source-note" && !row.turnCompletedAt && !!turnCompletedAt;
          if (changed) row.turnCompletedAt = turnCompletedAt;
          return { result: receipt("ignored", row, reason), changed };
        }
        if (!validEvidence(evidence, author, digest)) return fail("invalid_input");
        row.evidence = evidence;
        if (turnCompletedAt) row.turnCompletedAt = turnCompletedAt;
        return { result: receipt("stored", row), changed: true };
      }
      // Only enrich a matching observation. Completion time is source metadata, not an edit clock.
      if (!row.turnCompletedAt && turnCompletedAt) {
        row.turnCompletedAt = turnCompletedAt;
        return { result: receipt("unchanged", row), changed: true };
      }
      return { result: receipt("unchanged", row) };
    };
    if (prior) {
      if (prior.role !== author) return fail("author_conflict");
      const conflictingDate = prior.turnCompletedAt && turnCompletedAt && prior.turnCompletedAt !== turnCompletedAt;
      if (revision === null || prior.revision === null) {
        // No handoff may retrofit a clock or revision counter onto an unversioned message.
        if (revision !== prior.revision) return fail("revision_mode_conflict");
        if (prior.ambiguous) return fail("ambiguous_edit");
        if (prior.digest === digest) return conflictingDate ? fail("turn_date_conflict") : replay(prior);
        if (reconsider) return fail("not_reconsiderable");
        prior.evidence = null;
        prior.digest = null;
        prior.ambiguous = true;
        return { result: "ambiguous_edit", changed: true };
      }
      if (conflictingDate) return fail("turn_date_conflict");
      if (reconsider && (revision !== prior.revision || digest !== prior.digest)) return fail("not_reconsiderable");
      if (revision < prior.revision) return { result: receipt("stale", prior) };
      if (revision === prior.revision) {
        if (prior.digest !== digest) return fail("revision_conflict");
        return replay(prior);
      }
    } else {
      if (reconsider) return fail("not_reconsiderable");
      if (state.projects.reduce((sum, p) => sum + p.rows.length, 0) >= maxRows) return fail("store_full");
    }
    // The same actual body can arrive at a higher authoritative source revision. Preserve an
    // existing explicit note or typed evidence for that body; a changed body inherits neither.
    const preserve = prior?.digest === digest && prior.evidence &&
      (mode === "source-note" || prior.evidence.kind === "source-note");
    const { evidence, reason } = preserve && prior ? { evidence: prior.evidence, reason: undefined } : classify();
    if (evidence !== null && !validEvidence(evidence, author, digest)) return fail("invalid_input");
    const date = turnCompletedAt ?? prior?.turnCompletedAt;
    const next = { conversationId, messageId, revision, role: author, digest, evidence, ...(date ? { turnCompletedAt: date } : {}) };
    if (prior) Object.assign(prior, next);
    else project.rows.push(next);
    return { result: receipt(!evidence ? "ignored" : prior ? "superseded" : "stored", next, reason), changed: true };
  });
  return result === "ambiguous_edit" ? fail(result) : result;
}

export function saveChatGPTProjectEvidence(input: unknown, testSuffix?: string): Receipt {
  return publish(input, testSuffix, "ingest");
}

/** Re-run the current extractor only on an explicitly resubmitted, previously observed exact message. */
export function reconsiderChatGPTProjectEvidence(input: unknown, testSuffix?: string): Receipt {
  return publish(input, testSuffix, "reconsider");
}

/** Explicitly retain a bounded, unverified source description, never an inferred decision or outcome. */
export function saveChatGPTSourceNote(input: unknown, testSuffix?: string): NoteReceipt {
  return publish(input, testSuffix, "source-note");
}

function evidenceRows(project?: Project) {
  if (!project) return [];
  return project.rows.flatMap(({ conversationId, messageId, revision, role, evidence, turnCompletedAt }) =>
    evidence ? [{ projectId: project.id, conversationId, messageId, revision, role, kind: evidence.kind, text: evidence.text,
      ...(turnCompletedAt ? { turnCompletedAt } : {}) }] : []);
}

/** Read one explicitly selected project. Never enumerate enrollment to callers. */
export function readChatGPTProjectEvidence(projectId: string, testSuffix?: string) {
  if (!id(projectId)) return fail("invalid_input");
  return access(testSuffix, state => ({ result: evidenceRows(state.projects.find(p => p.id === projectId)) }));
}

export function readChatGPTProjectEvidenceBySelector(selector: string, testSuffix?: string) {
  const name = normalizedAlias(selector);
  if (!id(selector) && !name) return fail("invalid_input");
  // One snapshot for resolution AND evidence. IDs retain their original case-sensitive semantics.
  return access(testSuffix, state => ({
    result: evidenceRows(state.projects.find(p => p.id === selector || (!!name && p.alias === name))),
  }));
}
