import "server-only";
import { createHash } from "node:crypto";
import { openAccountLedger, type AccountLedger as Database } from "./account-ledger.server";
import { ChatGPTAccountsError, createChatGPTAccountDataProtector, getChatGPTAccountsService, type ChatGPTAccountsService } from "./accounts.server";
import type { ChatGPTAccountsStatus } from "./accounts.types";
import { getAnthropicTeacherRegistration } from "./anthropic-teacher.server";
import {
  DEFAULT_TEACHER_DAILY_LIMIT, MIN_TEACHER_DAILY_LIMIT, MAX_TEACHER_DAILY_LIMIT,
  type BrainTeacherPolicy, type BrainTeacherPolicyUpdate, type BrainTeacherProvider, type BrainTeacherReason,
} from "./brain-teacher-policy";
import { ExpertReviewError, profileIdPattern, reviewModelPattern, type ExpertReviewResult } from "./expert-review";
import { chooseAvailableTeacher, type ChooseTeacherModel, type TeacherModelChoice } from "./teacher-model-selection";

type Value = string | number | null;
export type Consultation = { result: ExpertReviewResult | null; reason: BrainTeacherReason; profileId?: string; choice?: TeacherModelChoice };
type Generate = (profileId: string, chooseModel: ChooseTeacherModel, teacherProvider: BrainTeacherProvider) => Promise<ExpertReviewResult>;
type Registration = { profileId: string; owner: string; available: boolean } | null;
type Selection = { provider: BrainTeacherProvider; dailyLimit: number; enabledOwner: string | null };
type Current = { selection: Selection | null; provider: BrainTeacherProvider; registration: Registration };
type Receipt = NonNullable<BrainTeacherPolicy["latestAttempt"]>;
type Outcome = { status: Exclude<Receipt["status"], "pending">; reason: BrainTeacherReason; result: ExpertReviewResult | null; incomplete?: boolean };
type PriorAttempt = { reason: BrainTeacherReason; choice?: TeacherModelChoice } | { replay: string; owner: string };
const PENDING_WINDOW_MS = 5 * 60_000;

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function turnDigest(key: string): string | null {
  return typeof key === "string" && key.trim() && key.length <= 512 ? hash(key) : null;
}

function chatGPTRegistration(status: ChatGPTAccountsStatus): Registration {
  const profile = status.profiles.find(entry => entry.active && entry.profileId === status.activeProfileId);
  if (!profile) return null;
  return {
    profileId: profile.profileId,
    owner: hash(JSON.stringify([status.hostId, profile.profileId])),
    available: profile.connected && profile.planUsageEnabled && !profile.reauthorizationRequired,
  };
}

function availableProviders(status: ChatGPTAccountsStatus, anthropic: ReturnType<typeof getAnthropicTeacherRegistration>) {
  const chatgpt = chatGPTRegistration(status);
  const claude = anthropic ? {
    profileId: anthropic.profileId, owner: hash(JSON.stringify(["anthropic", anthropic.profileId])), available: true,
  } : null;
  return {
    chatgpt, anthropic: claude,
    public: {
      chatgpt: { profileId: chatgpt?.profileId ?? null, available: chatgpt?.available ?? false },
      anthropic: { profileId: claude?.profileId ?? null, available: !!claude, model: anthropic?.model ?? null },
    },
  };
}

function readExisting<T>(root: string, read: (db: Database) => T): T | null {
  const db = openAccountLedger(root, "brain-teacher-policy.sqlite", true);
  if (!db) return null;
  try {
    db.exec("PRAGMA busy_timeout = 5000; BEGIN;");
    return read(db);
  } finally { db.close(); }
}

function transaction<T>(root: string, operate: (db: Database) => T): T {
  const db = openAccountLedger(root, "brain-teacher-policy.sqlite", false)!;
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS preferences (
        owner TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
        daily_limit INTEGER NOT NULL CHECK (daily_limit BETWEEN 1 AND 10)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS teacher_selection (
        id INTEGER PRIMARY KEY CHECK (id = 1), provider TEXT NOT NULL CHECK (provider IN ('chatgpt','anthropic')),
        daily_limit INTEGER NOT NULL CHECK (daily_limit BETWEEN 1 AND 10), enabled_owner TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS attempts (
        turn TEXT PRIMARY KEY, owner TEXT NOT NULL, day TEXT NOT NULL, started TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','completed','failed','uncertain')),
        reason TEXT NOT NULL, input_tokens INTEGER, output_tokens INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS attempts_owner_day ON attempts(owner, day);
      CREATE TABLE IF NOT EXISTS completed_results (turn TEXT PRIMARY KEY, protected_result TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS model_choices (
        turn TEXT PRIMARY KEY REFERENCES attempts(turn), family TEXT NOT NULL, model TEXT NOT NULL, reason TEXT NOT NULL,
        delivery TEXT CHECK (delivery IN ('completed', 'incomplete'))
      ) STRICT;
      CREATE INDEX IF NOT EXISTS model_choices_family ON model_choices(family, model);
    `);
    const value = operate(db);
    db.exec("COMMIT");
    return value;
  } finally {
    // SQLite rolls an uncommitted transaction back when the connection closes.
    db.close();
  }
}

function preferences(db: Database, owner: string) {
  const row = db.prepare("SELECT enabled, daily_limit FROM preferences WHERE owner = ?").get(owner);
  return { enabled: row?.enabled === 1, dailyLimit: Number(row?.daily_limit ?? DEFAULT_TEACHER_DAILY_LIMIT) };
}

function selectedTeacher(db: Database, providers: ReturnType<typeof availableProviders>): Current {
  // Recovery can open a read-only ledger last written by the single-provider version.
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='teacher_selection'").get();
  const row = exists ? db.prepare("SELECT provider, daily_limit, enabled_owner FROM teacher_selection WHERE id = 1").get() : null;
  if (!row) return { provider: "chatgpt", selection: null, registration: providers.chatgpt };
  if (row.provider !== "chatgpt" && row.provider !== "anthropic") throw new Error("Invalid saved teacher provider.");
  const selection: Selection = { provider: row.provider, dailyLimit: Number(row.daily_limit), enabledOwner: row.enabled_owner as string | null };
  return { provider: selection.provider, selection, registration: providers[selection.provider] };
}

function settingsFor(db: Database, current: Current) {
  if (current.selection) return {
    enabled: !!current.registration && current.selection.enabledOwner === current.registration.owner,
    dailyLimit: current.selection.dailyLimit,
  };
  return current.registration ? preferences(db, current.registration.owner) : { enabled: false, dailyLimit: DEFAULT_TEACHER_DAILY_LIMIT };
}

function usedToday(db: Database, current: Current, day: string) {
  // A shared provider budget includes earlier, failed and pending attempts in this local ledger.
  if (current.selection) return Number(db.prepare("SELECT COUNT(*) AS count FROM attempts WHERE day = ?").get(day)!.count);
  return current.registration
    ? Number(db.prepare("SELECT COUNT(*) AS count FROM attempts WHERE owner = ? AND day = ?").get(current.registration.owner, day)!.count)
    : 0;
}

function pendingStatus(started: Value, now: string): "pending" | "uncertain" {
  const elapsed = Date.parse(now) - Date.parse(String(started));
  return elapsed >= 0 && elapsed < PENDING_WINDOW_MS ? "pending" : "uncertain";
}

function policy(db: Database, providers: ReturnType<typeof availableProviders>, now: string): BrainTeacherPolicy {
  const current = selectedTeacher(db, providers);
  const registration = current.registration;
  const dayUtc = now.slice(0, 10);
  const settings = settingsFor(db, current);
  const used = usedToday(db, current, dayUtc);
  const row = registration ? db.prepare(`SELECT started, status, input_tokens, output_tokens FROM attempts
    WHERE owner = ? ORDER BY rowid DESC LIMIT 1`).get(registration.owner) : null;
  return {
    teacherProvider: current.provider, providers: providers.public,
    profileId: registration?.profileId ?? null, available: registration?.available ?? false, ...settings, dayUtc,
    usedToday: used, remainingToday: registration ? Math.max(0, settings.dailyLimit - used) : 0,
    latestAttempt: row ? {
      startedAt: String(row.started), status: row.status === "pending" ? pendingStatus(row.started, now) : row.status as Receipt["status"],
      inputTokens: row.input_tokens as number | null, outputTokens: row.output_tokens as number | null,
    } : null,
  };
}

function parseUpdate(raw: unknown): BrainTeacherPolicyUpdate {
  const item = raw as Partial<BrainTeacherPolicyUpdate> | null;
  const limit = item?.dailyLimit;
  if (!item || typeof item !== "object" || Array.isArray(item) ||
    Object.keys(item).some(key => !["teacherProvider", "profileId", "enabled", "dailyLimit"].includes(key)) ||
    (item.teacherProvider !== undefined && item.teacherProvider !== "chatgpt" && item.teacherProvider !== "anthropic") ||
    !(typeof item.profileId === "string" && profileIdPattern.test(item.profileId) ||
      item.profileId === null && item.enabled === false && item.teacherProvider !== undefined) || typeof item.enabled !== "boolean" ||
    (limit !== undefined && (!Number.isInteger(limit) || limit < MIN_TEACHER_DAILY_LIMIT || limit > MAX_TEACHER_DAILY_LIMIT))) {
    throw new ChatGPTAccountsError(400, "invalid_policy", "Choose an active account, consent setting and daily allowance from 1 to 10.");
  }
  return { teacherProvider: item.teacherProvider, profileId: item.profileId, enabled: item.enabled, dailyLimit: limit };
}

function savedChoice(db: Database, turn: string): { choice?: TeacherModelChoice } {
  // A recovery read can open a database created before model selection was recorded.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='model_choices'").get()) return {};
  const row = db.prepare("SELECT model, reason FROM model_choices WHERE turn = ?").get(turn);
  if (typeof row?.model !== "string" || !reviewModelPattern.test(row.model) ||
      typeof row.reason !== "string" || row.reason.length > 160) return {};
  return { choice: { model: row.model, reason: row.reason } };
}

function previousAttempt(db: Database, current: Current, turn: string, now: string): PriorAttempt | null {
  const prior = db.prepare("SELECT owner, reason, started FROM attempts WHERE turn = ?").get(turn);
  if (!prior) return null;
  if (!current.registration?.available) return { reason: "uncertain" };
  if (prior.owner !== current.registration.owner) return { reason: "account_changed" };
  if (!settingsFor(db, current).enabled) return { reason: "uncertain" };
  if (prior.reason === "pending") return { reason: pendingStatus(prior.started, now) };
  if (prior.reason !== "already_completed") {
    const reason = prior.reason;
    return { reason: reason === "failed" || reason === "provider_limit" ? reason : "uncertain", ...savedChoice(db, turn) };
  }
  const saved = db.prepare("SELECT protected_result FROM completed_results WHERE turn = ?").get(turn);
  return typeof saved?.protected_result === "string" ? { replay: saved.protected_result, owner: current.registration.owner } : { reason: "uncertain" };
}

function claim(db: Database, current: Current, turn: string, now: string): PriorAttempt | null {
  if (!current.registration?.available) return { reason: "disconnected" };
  const settings = settingsFor(db, current);
  if (!settings.enabled) return { reason: "disabled" };
  const prior = previousAttempt(db, current, turn, now);
  if (prior) return prior;
  const day = now.slice(0, 10);
  if (usedToday(db, current, day) >= settings.dailyLimit) return { reason: "daily_limit" };
  db.prepare(`INSERT INTO attempts (turn, owner, day, started, status, reason)
    VALUES (?, ?, ?, ?, 'pending', 'pending')`).run(turn, current.registration.owner, day, now);
  return null;
}

function tokens(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function checkedResult(result: ExpertReviewResult | undefined): ExpertReviewResult | null {
  if (!result || typeof result.id !== "string" || !result.id.trim() || result.id.length > 256 ||
    typeof result.model !== "string" || !reviewModelPattern.test(result.model) ||
    typeof result.text !== "string" || !result.text.trim() || result.text.length > 16000) return null;
  return { id: result.id, model: result.model, text: result.text, inputTokens: tokens(result.inputTokens), outputTokens: tokens(result.outputTokens) };
}

async function generateOnce(generate: Generate, profileId: string, chooseModel: ChooseTeacherModel, provider: BrainTeacherProvider): Promise<Outcome> {
  try {
    const result = checkedResult(await generate(profileId, chooseModel, provider));
    return result ? { result, status: "completed", reason: "completed" } : { result: null, status: "uncertain", reason: "uncertain" };
  } catch (error) {
    if (error instanceof ExpertReviewError || error instanceof ChatGPTAccountsError) {
      if (["review_stream_failed", "review_stream_incomplete", "review_stream_interrupted", "incomplete_review"].includes(error.code)) {
        return { result: null, status: "uncertain", reason: "uncertain", incomplete: true };
      }
      if (error.status === 429) return { result: null, status: "failed", reason: "provider_limit" };
      if (error.code === "review_pending" || error.status === 408) return { result: null, status: "uncertain", reason: "uncertain" };
      if (error.status < 500) return { result: null, status: "failed", reason: "failed" };
    }
    // An interrupted response can already have incurred usage.
    return { result: null, status: "uncertain", reason: "uncertain" };
  }
}

export function createBrainTeacherPolicy(
  withRegistration: ChatGPTAccountsService["withRegistrationSnapshot"],
  protector: ReturnType<typeof createChatGPTAccountDataProtector>,
  now: () => number = Date.now,
  anthropicRegistration = getAnthropicTeacherRegistration,
) {
  const stamp = () => new Date(now()).toISOString();
  const providersFor = (status: ChatGPTAccountsStatus) => availableProviders(status, anthropicRegistration());
  function getPolicy() {
    return withRegistration((status, root) => transaction(root, db => policy(db, providersFor(status), stamp())));
  }

  async function updatePolicy(raw: unknown) {
    const input = parseUpdate(raw);
    return withRegistration((status, root) => transaction(root, db => {
      const providers = providersFor(status);
      const current = selectedTeacher(db, providers);
      const requested = input.teacherProvider ?? current.provider;
      const target = providers[requested];
      if ((target?.profileId ?? null) !== input.profileId) {
        throw new ChatGPTAccountsError(409, "account_changed", "The teacher account changed. Reload the setting.");
      }
      const switching = requested !== current.provider;
      if (switching && input.enabled) {
        throw new ChatGPTAccountsError(409, "provider_consent_required", "Select the teacher first, then turn on automatic calls for that provider.");
      }
      if (input.enabled && !target?.available) {
        throw new ChatGPTAccountsError(409, "disconnected", "Connect the selected teacher before enabling automatic calls.");
      }
      let existingLimit = settingsFor(db, current).dailyLimit;
      if (switching && !current.selection && !current.registration) {
        // A disconnected legacy account can still have an operator-set allowance.
        const previous = db.prepare("SELECT MIN(daily_limit) AS daily_limit FROM preferences").get()?.daily_limit;
        if (typeof previous === "number") existingLimit = previous;
      }
      const limit = input.dailyLimit ?? existingLimit;
      if (switching || current.selection) {
        db.prepare(`INSERT INTO teacher_selection (id, provider, daily_limit, enabled_owner) VALUES (1, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, daily_limit = excluded.daily_limit, enabled_owner = excluded.enabled_owner`)
          .run(requested, limit, input.enabled && target ? target.owner : null);
      } else if (target) {
        db.prepare(`INSERT INTO preferences (owner, enabled, daily_limit) VALUES (?, ?, ?)
          ON CONFLICT(owner) DO UPDATE SET enabled = excluded.enabled, daily_limit = excluded.daily_limit`)
          .run(target.owner, Number(input.enabled), limit);
      }
      return policy(db, providers, stamp());
    }));
  }

  function releaseResult(turn: string, owner: string, result: ExpertReviewResult, reason: "completed" | "already_completed") {
    return withRegistration((status, root): Consultation => readExisting<Consultation>(root, db => {
      const current = selectedTeacher(db, providersFor(status));
      if (!current.registration?.available) return { result: null, reason: "uncertain" };
      if (current.registration.owner !== owner) return { result: null, reason: "account_changed" };
      if (!settingsFor(db, current).enabled) return { result: null, reason: "uncertain" };
      return { result, profileId: current.registration.profileId, reason, ...savedChoice(db, turn) };
    }) ?? { result: null, reason: "uncertain" });
  }

  async function reopen(turn: string, owner: string, replay: string): Promise<Consultation> {
    if (!replay || replay.length > 512_000) return { result: null, reason: "uncertain" };
    const plain = await protector.unprotect(Buffer.from(replay, "base64"));
    const saved = JSON.parse(Buffer.from(plain).toString("utf8"));
    const result = checkedResult(saved.result);
    if (saved.owner !== owner || saved.turn !== turn || !result) return { result: null, reason: "uncertain" };
    return releaseResult(turn, owner, result, "already_completed");
  }

  /** Recovery lookup only. A null means this turn has no claim in the local ledger. */
  async function readBrainTeacherConsultation(turnKey: string): Promise<Consultation | null> {
    const turn = turnDigest(turnKey);
    if (!turn) return { result: null, reason: "invalid_turn" };
    try {
      const prior = await withRegistration((status, root) =>
        readExisting(root, db => previousAttempt(db, selectedTeacher(db, providersFor(status)), turn, stamp())));
      if (!prior) return null;
      if ("reason" in prior) return { result: null, ...prior };
      return await reopen(turn, prior.owner, prior.replay);
    } catch {
      return { result: null, reason: "uncertain" };
    }
  }

  function chooseForClaim(turn: string, owner: string): ChooseTeacherModel {
    return (family, catalog, checked) => withRegistration((status, root) => {
      return transaction(root, db => {
        const current = selectedTeacher(db, providersFor(status));
        if (!current.registration?.available || current.registration.owner !== owner) {
          throw new ExpertReviewError(409, "account_changed", "The active review account changed.");
        }
        const pending = db.prepare("SELECT 1 FROM attempts WHERE turn = ? AND owner = ? AND status = 'pending'").get(turn, owner);
        if (!pending || !settingsFor(db, current).enabled) throw new ExpertReviewError(409, "disabled", "The consultation is no longer authorized.");
        const history = db.prepare(`SELECT c.model,
            SUM(c.delivery = 'completed') AS completed, SUM(c.delivery = 'incomplete') AS incomplete
          FROM model_choices c JOIN attempts a ON c.turn = a.turn
          WHERE a.owner = ? AND c.family = ? AND c.delivery IS NOT NULL GROUP BY c.model`).all(owner, family);
        const choice = chooseAvailableTeacher(catalog, checked, history.map(row => ({
          model: String(row.model), completed: Number(row.completed), incomplete: Number(row.incomplete),
        })));
        if (!choice) throw new ExpertReviewError(409, "model_unavailable", "This account has no available review model.");
        db.prepare("INSERT INTO model_choices (turn, family, model, reason) VALUES (?, ?, ?, ?)")
          .run(turn, family, choice.model, choice.reason);
        return choice;
      });
    });
  }

  // turnKey must identify the original user turn, including on transport/UI retries.
  // generate must use this exact provider and profile and issue at most one inference.
  async function runBrainTeacherConsultation(turnKey: string, generate: Generate): Promise<Consultation> {
    const turn = turnDigest(turnKey);
    if (!turn) return { result: null, reason: "invalid_turn" };
    let possibleSpend = false;
    try {
      const decision = await withRegistration((status, root) => {
        const { current, prior } = transaction(root, db => {
          const current = selectedTeacher(db, providersFor(status));
          return { current, prior: claim(db, current, turn, stamp()) };
        });
        if (prior && "reason" in prior) return prior;
        if (!current.registration) return { reason: "disconnected" } as const;
        possibleSpend = true;
        if (prior) return prior;
        // The claim is durable. Start transport before releasing the registration lock;
        // the wrapper allows the lock to release without waiting for the provider.
        const { profileId, owner } = current.registration;
        return { root, owner, outcome: generateOnce(generate, profileId, chooseForClaim(turn, owner), current.provider) };
      });
      if ("reason" in decision && decision.reason) return { result: null, ...decision };
      if ("replay" in decision) return await reopen(turn, decision.owner, decision.replay);
      const outcome = await decision.outcome;
      const result = outcome.result;
      const encrypted = result && Buffer.from(await protector.protect(
        Buffer.from(JSON.stringify({ turn, owner: decision.owner, result })),
      )).toString("base64");
      transaction(decision.root, db => {
        const saved = db.prepare(`UPDATE attempts SET status = ?, reason = ?, input_tokens = ?, output_tokens = ?
          WHERE turn = ? AND owner = ? AND status = 'pending'`).run(
          outcome.status, result ? "already_completed" : outcome.reason,
          result?.inputTokens ?? null, result?.outputTokens ?? null, turn, decision.owner,
        );
        if (Number(saved.changes) !== 1) throw new Error("Missing teacher attempt.");
        if (result) {
          db.prepare("UPDATE model_choices SET delivery = 'completed' WHERE turn = ? AND model = ?").run(turn, result.model);
        } else if (outcome.incomplete) {
          db.prepare("UPDATE model_choices SET delivery = 'incomplete' WHERE turn = ?").run(turn);
        }
        if (encrypted) db.prepare("INSERT INTO completed_results VALUES (?, ?)").run(turn, encrypted);
      });
      if (!result) return await readBrainTeacherConsultation(turnKey) ?? { result: null, reason: outcome.reason };
      return await releaseResult(turn, decision.owner, result, "completed");
    } catch {
      return { result: null, reason: possibleSpend ? "uncertain" : "unavailable" };
    }
  }
  return { getPolicy, updatePolicy, runBrainTeacherConsultation, readBrainTeacherConsultation };
}

const service = createBrainTeacherPolicy(read => getChatGPTAccountsService().withRegistrationSnapshot(read), createChatGPTAccountDataProtector());
export const { getPolicy: getBrainTeacherPolicy, updatePolicy: updateBrainTeacherPolicy, runBrainTeacherConsultation, readBrainTeacherConsultation } = service;
