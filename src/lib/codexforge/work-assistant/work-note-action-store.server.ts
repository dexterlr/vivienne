import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { assertCreatorJsonHasUniqueObjectKeys } from "../creator/creator-contract.server";
import { sanitizeJarvisChatTestSuffix } from "../jarvis-chat/jarvis-chat-policy";
import {
  privateAlphaNativeRootExists,
  withPrivateAlphaExistingNativeRoot,
  withPrivateAlphaNativeRoot,
  type CreatorNativeRoot,
} from "../private-alpha/private-alpha-native-filesystem.server";
import {
  PRIVATE_ALPHA_DATA_ROOT_LABEL,
  PRIVATE_ALPHA_TEST_DATA_ROOT_PREFIX,
} from "../private-alpha/private-alpha-validation";
import {
  WORK_NOTE_ACTION_MAX_OWNER_LENGTH,
  WORK_NOTE_ACTION_MAX_TEXT_LENGTH,
  WORK_NOTE_ACTION_RECORD_VERSION,
  isWorkNoteAction,
  isWorkNoteActionDate,
  isWorkNoteActionId,
  type WorkNoteAction,
  type WorkNoteActionCreateInput,
  type WorkNoteActionMutationResult,
  type WorkNoteActionSource,
  type WorkNoteActionUpdateInput,
} from "./work-note-actions";

const DATABASE_VERSION = 1 as const;
const STORE_ROOT = ["work-assistant-actions"] as const;
const DATABASE_PATH = [...STORE_ROOT, "database.json"] as const;
const MAX_DATABASE_BYTES = 524_288;
const MAX_ACTIONS = 500;
const MAX_ACTIONS_PER_CONVERSATION = 50;
const MAX_RECEIPTS = 1_000;
const NATIVE_ATTEMPTS = 4;
const ID24 = /^[a-f0-9]{24}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{16,200}$/u;

type StoredAction = Readonly<{
  sourceKey: string;
  createDigest: string;
  action: WorkNoteAction;
}>;

type StoredReceipt = Readonly<{
  keyHash: string;
  requestDigest: string;
  result: WorkNoteActionMutationResult;
  createdAt: string;
}>;

type DatabasePayload = Readonly<{
  version: typeof DATABASE_VERSION;
  actions: readonly StoredAction[];
  receipts: readonly StoredReceipt[];
}>;

type StoredDatabase = DatabasePayload & Readonly<{ recordDigest: string }>;

export class WorkNoteActionStoreError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "WorkNoteActionStoreError";
  }
}

export function workNoteActionDataRootLabel(): string {
  const deterministic = process.env.CODEXFORGE_JARVIS_CHAT_DETERMINISTIC_TEST_MODE === "1";
  const requested = process.env.CODEXFORGE_JARVIS_CHAT_DETERMINISTIC_TEST_SUFFIX?.trim() ?? "";
  if (deterministic || requested) {
    if (process.env.NODE_ENV === "production" || !deterministic || !requested) {
      throw new WorkNoteActionStoreError(503, "test_isolation_invalid", "Work Assistant test storage is unavailable in this runtime.");
    }
    return `${PRIVATE_ALPHA_TEST_DATA_ROOT_PREFIX}/${sanitizeJarvisChatTestSuffix(requested)}`;
  }
  return PRIVATE_ALPHA_DATA_ROOT_LABEL;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function canonical(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new WorkNoteActionStoreError(400, "invalid_request", "The action contains an invalid number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const item = value as Record<string, unknown>;
    return `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${canonical(item[key])}`).join(",")}}`;
  }
  throw new WorkNoteActionStoreError(400, "invalid_request", "The action contains an unsupported value.");
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeText(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > WORK_NOTE_ACTION_MAX_TEXT_LENGTH) {
    throw new WorkNoteActionStoreError(400, "invalid_action_text", `Enter an action of 1 to ${WORK_NOTE_ACTION_MAX_TEXT_LENGTH} characters.`);
  }
  return text;
}

function normalizeOwner(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const owner = typeof value === "string" ? value.trim() : "";
  if (!owner || owner.length > WORK_NOTE_ACTION_MAX_OWNER_LENGTH) {
    throw new WorkNoteActionStoreError(400, "invalid_owner", `Owner must be empty or no more than ${WORK_NOTE_ACTION_MAX_OWNER_LENGTH} characters.`);
  }
  return owner;
}

function normalizeDueDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isWorkNoteActionDate(value)) {
    throw new WorkNoteActionStoreError(400, "invalid_due_date", "Due date must be a real calendar date in YYYY-MM-DD format.");
  }
  return value;
}

function sentenceId(source: Pick<WorkNoteActionSource, "sentenceOrdinal" | "sentenceStart" | "sentenceEnd">): string {
  return `sentence-${source.sentenceOrdinal + 1}-${source.sentenceStart}-${source.sentenceEnd}`;
}

function validateSource(source: WorkNoteActionSource): WorkNoteActionSource {
  if (!source || typeof source !== "object" || !ID24.test(source.conversationId) || !ID24.test(source.turnId) ||
      !ID24.test(source.messageId) || !DIGEST.test(source.messageTextDigest) || !DIGEST.test(source.sentenceDigest) ||
      typeof source.sentenceId !== "string" || !Number.isSafeInteger(source.sentenceOrdinal) || source.sentenceOrdinal < 0 ||
      !Number.isSafeInteger(source.sentenceStart) || source.sentenceStart < 0 ||
      !Number.isSafeInteger(source.sentenceEnd) || source.sentenceEnd <= source.sentenceStart ||
      typeof source.sentenceText !== "string" || !source.sentenceText.trim() || source.sentenceText.length > 8_000 ||
      source.sentenceText.length !== source.sentenceEnd - source.sentenceStart || source.sentenceId !== sentenceId(source) ||
      source.sentenceDigest !== sha256(source.sentenceText)) {
    throw new WorkNoteActionStoreError(400, "invalid_source", "Choose a sentence from a saved Work Assistant note.");
  }
  return { ...source };
}

function validateKey(value: string | null): string {
  if (!value || !IDEMPOTENCY_KEY.test(value)) {
    throw new WorkNoteActionStoreError(400, "invalid_idempotency_key", "A valid retry key is required to save this action.");
  }
  return value;
}

function unsignedAction(action: WorkNoteAction): Omit<WorkNoteAction, "recordDigest"> {
  const { recordDigest, ...unsigned } = action;
  void recordDigest;
  return unsigned;
}

function sealAction(action: Omit<WorkNoteAction, "recordDigest">): WorkNoteAction {
  return { ...action, recordDigest: sha256(canonical(action)) };
}

function assertSealedAction(value: unknown): WorkNoteAction {
  if (!isWorkNoteAction(value)) {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action data failed validation.");
  }
  let source: WorkNoteActionSource;
  try {
    source = validateSource(value.source);
  } catch {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action provenance failed validation.");
  }
  if (value.recordDigest !== sha256(canonical({ ...unsignedAction(value), source }))) {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action integrity could not be confirmed.");
  }
  return value;
}

function sourceKey(source: WorkNoteActionSource): string {
  return sha256(canonical({
    conversationId: source.conversationId,
    turnId: source.turnId,
    messageId: source.messageId,
    messageTextDigest: source.messageTextDigest,
    sentenceId: source.sentenceId,
    sentenceDigest: source.sentenceDigest,
  }));
}

function requestKeyHash(key: string): string {
  return sha256(`codexforge.work-note-action.idempotency.v1\0${key}`);
}

function sealDatabase(payload: DatabasePayload): StoredDatabase {
  return { ...payload, recordDigest: sha256(canonical(payload)) };
}

function emptyDatabase(): StoredDatabase {
  return sealDatabase({ version: DATABASE_VERSION, actions: [], receipts: [] });
}

function assertMutationResult(value: unknown): WorkNoteActionMutationResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved action retry data failed validation.");
  }
  const result = value as Record<string, unknown>;
  if (!exactKeys(result, ["action", "replayed"]) || result.replayed !== false) {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved action retry data failed validation.");
  }
  return { action: assertSealedAction(result.action), replayed: false };
}

function decodeDatabase(bytes: Buffer): StoredDatabase {
  let source: string;
  let parsed: unknown;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    assertCreatorJsonHasUniqueObjectKeys(source);
    parsed = JSON.parse(source) as unknown;
  } catch {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action data is unreadable.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action data failed validation.");
  }
  const item = parsed as Record<string, unknown>;
  if (!exactKeys(item, ["version", "actions", "receipts", "recordDigest"]) || item.version !== DATABASE_VERSION ||
      !Array.isArray(item.actions) || item.actions.length > MAX_ACTIONS ||
      !Array.isArray(item.receipts) || item.receipts.length > MAX_RECEIPTS || !DIGEST.test(String(item.recordDigest))) {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action data failed validation.");
  }

  const actions = item.actions.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action data failed validation.");
    }
    const entry = value as Record<string, unknown>;
    if (!exactKeys(entry, ["sourceKey", "createDigest", "action"]) || !DIGEST.test(String(entry.sourceKey)) ||
        !DIGEST.test(String(entry.createDigest))) {
      throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action data failed validation.");
    }
    const action = assertSealedAction(entry.action);
    if (entry.sourceKey !== sourceKey(action.source)) {
      throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action provenance failed validation.");
    }
    return { sourceKey: entry.sourceKey as string, createDigest: entry.createDigest as string, action };
  });

  const receipts = item.receipts.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved action retry data failed validation.");
    }
    const entry = value as Record<string, unknown>;
    if (!exactKeys(entry, ["keyHash", "requestDigest", "result", "createdAt"]) ||
        !DIGEST.test(String(entry.keyHash)) || !DIGEST.test(String(entry.requestDigest)) ||
        typeof entry.createdAt !== "string" || !Number.isFinite(Date.parse(entry.createdAt))) {
      throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved action retry data failed validation.");
    }
    return {
      keyHash: entry.keyHash as string,
      requestDigest: entry.requestDigest as string,
      result: assertMutationResult(entry.result),
      createdAt: entry.createdAt,
    };
  });

  if (new Set(actions.map((entry) => entry.action.actionId)).size !== actions.length ||
      new Set(actions.map((entry) => entry.sourceKey)).size !== actions.length ||
      new Set(receipts.map((entry) => entry.keyHash)).size !== receipts.length) {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action uniqueness failed validation.");
  }
  const payload = { version: DATABASE_VERSION, actions, receipts } satisfies DatabasePayload;
  if (item.recordDigest !== sha256(canonical(payload))) {
    throw new WorkNoteActionStoreError(500, "local_store_invalid", "Saved local action database integrity could not be confirmed.");
  }
  return { ...payload, recordDigest: item.recordDigest as string };
}

function encodeDatabase(database: StoredDatabase): Buffer {
  const bytes = Buffer.from(JSON.stringify(database), "utf8");
  if (bytes.byteLength > MAX_DATABASE_BYTES) {
    throw new WorkNoteActionStoreError(507, "local_store_capacity", "Local action storage reached its bounded capacity.");
  }
  return bytes;
}

function nativeCode(error: unknown): string | null {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : null;
}

function contention(error: unknown): boolean {
  return ["already_exists", "compare_mismatch", "conflict", "busy"].includes(nativeCode(error) ?? "");
}

function readOptional(root: CreatorNativeRoot): Buffer | null {
  try {
    return root.readFile(DATABASE_PATH, MAX_DATABASE_BYTES);
  } catch (error) {
    if (nativeCode(error) === "not_found") return null;
    throw error;
  }
}

function ensureLayout(root: CreatorNativeRoot): void {
  for (let attempt = 0; attempt < NATIVE_ATTEMPTS; attempt += 1) {
    try {
      root.ensureDirectory(STORE_ROOT);
      return;
    } catch (error) {
      if (!contention(error) || attempt + 1 === NATIVE_ATTEMPTS) throw error;
    }
  }
}

type Mutation<T> = Readonly<{ database: StoredDatabase; result: T; changed: boolean }>;

function mutateDatabase<T>(dataRootLabel: string, mutate: (database: StoredDatabase) => Mutation<T>): T {
  return withPrivateAlphaNativeRoot(dataRootLabel, (root) => {
    ensureLayout(root);
    for (let attempt = 0; attempt < NATIVE_ATTEMPTS; attempt += 1) {
      const beforeBytes = readOptional(root);
      const before = beforeBytes ? decodeDatabase(beforeBytes) : emptyDatabase();
      const mutation = mutate(before);
      if (!mutation.changed) return mutation.result;
      const nextBytes = encodeDatabase(mutation.database);
      const temporaryName = `.work-actions-${process.pid}-${randomBytes(6).toString("hex")}.tmp`;
      try {
        if (beforeBytes) {
          root.writeAtomicReplace(DATABASE_PATH, temporaryName, nextBytes, beforeBytes, null, null);
        } else {
          root.writeAtomicExclusive(DATABASE_PATH, temporaryName, nextBytes);
        }
      } catch (error) {
        if (contention(error) && attempt + 1 < NATIVE_ATTEMPTS) continue;
        if (contention(error)) {
          throw new WorkNoteActionStoreError(409, "revision_conflict", "Local actions changed repeatedly. Reopen the note and try again.");
        }
        throw error;
      }
      const readback = readOptional(root);
      if (!readback?.equals(nextBytes)) {
        throw new WorkNoteActionStoreError(500, "local_store_invalid", "The local action save could not be confirmed.");
      }
      return mutation.result;
    }
    throw new WorkNoteActionStoreError(409, "revision_conflict", "Local actions changed repeatedly. Reopen the note and try again.");
  });
}

function addReceipt(
  database: StoredDatabase,
  keyHash: string,
  requestDigest: string,
  result: WorkNoteActionMutationResult,
  createdAt: string
): readonly StoredReceipt[] {
  return [...database.receipts, { keyHash, requestDigest, result, createdAt }].slice(-MAX_RECEIPTS);
}

function replay(database: StoredDatabase, keyHash: string, requestDigest: string): WorkNoteActionMutationResult | null {
  const receipt = database.receipts.find((entry) => entry.keyHash === keyHash);
  if (!receipt) return null;
  if (receipt.requestDigest !== requestDigest) {
    throw new WorkNoteActionStoreError(409, "idempotency_conflict", "This retry key was already used for a different action change.");
  }
  return { action: receipt.result.action, replayed: true };
}

export function listWorkNoteActions(
  conversationId: string,
  dataRootLabel = workNoteActionDataRootLabel()
): readonly WorkNoteAction[] {
  if (!ID24.test(conversationId)) {
    throw new WorkNoteActionStoreError(400, "invalid_conversation", "Choose a valid saved Work Assistant note.");
  }
  if (!privateAlphaNativeRootExists(dataRootLabel)) return [];
  return withPrivateAlphaExistingNativeRoot(dataRootLabel, (root) => {
    const bytes = readOptional(root);
    if (!bytes) return [];
    return decodeDatabase(bytes).actions
      .map((entry) => entry.action)
      .filter((action) => action.source.conversationId === conversationId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, MAX_ACTIONS_PER_CONVERSATION);
  }) ?? [];
}

export function createWorkNoteAction(
  input: WorkNoteActionCreateInput,
  idempotencyKey: string | null,
  dataRootLabel = workNoteActionDataRootLabel(),
  now: () => Date = () => new Date()
): WorkNoteActionMutationResult {
  const source = validateSource(input.source);
  const normalized = {
    source,
    text: normalizeText(input.text),
    owner: normalizeOwner(input.owner),
    dueDate: normalizeDueDate(input.dueDate),
  };
  const keyHash = requestKeyHash(validateKey(idempotencyKey));
  const requestDigest = sha256(canonical({ operation: "create", ...normalized }));
  const uniqueSource = sourceKey(source);

  return mutateDatabase(dataRootLabel, (database) => {
    const exactReplay = replay(database, keyHash, requestDigest);
    if (exactReplay) return { database, result: exactReplay, changed: false };
    const existing = database.actions.find((entry) => entry.sourceKey === uniqueSource);
    const timestamp = now().toISOString();
    if (existing) {
      if (existing.createDigest !== requestDigest) {
        throw new WorkNoteActionStoreError(409, "source_action_exists", "This sentence already has an action. Open that action to edit it.");
      }
      const storedResult = { action: existing.action, replayed: false } satisfies WorkNoteActionMutationResult;
      const next = sealDatabase({
        version: DATABASE_VERSION,
        actions: database.actions,
        receipts: addReceipt(database, keyHash, requestDigest, storedResult, timestamp),
      });
      return { database: next, result: { ...storedResult, replayed: true }, changed: true };
    }
    if (database.actions.length >= MAX_ACTIONS ||
        database.actions.filter((entry) => entry.action.source.conversationId === source.conversationId).length >= MAX_ACTIONS_PER_CONVERSATION) {
      throw new WorkNoteActionStoreError(409, "action_limit_reached", "This local action list reached its bounded limit.");
    }
    const action = sealAction({
      recordVersion: WORK_NOTE_ACTION_RECORD_VERSION,
      actionId: randomBytes(12).toString("hex"),
      revision: 1,
      text: normalized.text,
      owner: normalized.owner,
      dueDate: normalized.dueDate,
      status: "open",
      source,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    const storedResult = { action, replayed: false } satisfies WorkNoteActionMutationResult;
    const next = sealDatabase({
      version: DATABASE_VERSION,
      actions: [...database.actions, { sourceKey: uniqueSource, createDigest: requestDigest, action }],
      receipts: addReceipt(database, keyHash, requestDigest, storedResult, timestamp),
    });
    return { database: next, result: storedResult, changed: true };
  });
}

export function updateWorkNoteAction(
  actionId: string,
  input: WorkNoteActionUpdateInput,
  idempotencyKey: string | null,
  dataRootLabel = workNoteActionDataRootLabel(),
  now: () => Date = () => new Date()
): WorkNoteActionMutationResult {
  if (!isWorkNoteActionId(actionId)) {
    throw new WorkNoteActionStoreError(400, "invalid_action", "Choose a valid local action.");
  }
  const normalized = {
    text: normalizeText(input.text),
    owner: normalizeOwner(input.owner),
    dueDate: normalizeDueDate(input.dueDate),
    status: input.status,
    expectedRevision: input.expectedRevision,
  };
  if ((normalized.status !== "open" && normalized.status !== "done") ||
      !Number.isSafeInteger(normalized.expectedRevision) || normalized.expectedRevision < 1) {
    throw new WorkNoteActionStoreError(400, "invalid_update", "The action update is invalid.");
  }
  const keyHash = requestKeyHash(validateKey(idempotencyKey));
  const requestDigest = sha256(canonical({ operation: "update", actionId, ...normalized }));

  return mutateDatabase(dataRootLabel, (database) => {
    const exactReplay = replay(database, keyHash, requestDigest);
    if (exactReplay) return { database, result: exactReplay, changed: false };
    const index = database.actions.findIndex((entry) => entry.action.actionId === actionId);
    if (index < 0) throw new WorkNoteActionStoreError(404, "action_not_found", "This local action was not found.");
    const current = database.actions[index];
    if (current.action.revision !== normalized.expectedRevision) {
      throw new WorkNoteActionStoreError(409, "revision_conflict", "This action changed after you opened it. Reopen it and try again.");
    }
    const timestamp = now().toISOString();
    const action = sealAction({
      ...unsignedAction(current.action),
      revision: current.action.revision + 1,
      text: normalized.text,
      owner: normalized.owner,
      dueDate: normalized.dueDate,
      status: normalized.status,
      updatedAt: timestamp,
    });
    const storedResult = { action, replayed: false } satisfies WorkNoteActionMutationResult;
    const actions = [...database.actions];
    actions[index] = { ...current, action };
    const next = sealDatabase({
      version: DATABASE_VERSION,
      actions,
      receipts: addReceipt(database, keyHash, requestDigest, storedResult, timestamp),
    });
    return { database: next, result: storedResult, changed: true };
  });
}
