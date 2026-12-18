import "server-only";
import { createHash } from "node:crypto";
import { comparisonKey, models, type PlanModel } from "../model-checks/samples";
import { containsPrivateAlphaSecretLikeContent } from "../private-alpha/private-alpha-validation";
import { openAccountLedger, type AccountLedger } from "./account-ledger.server";
import { ChatGPTAccountsError, createChatGPTAccountDataProtector, getChatGPTAccountsService, type ChatGPTAccountsService } from "./accounts.server";
import type { ChatGPTAccountsStatus } from "./accounts.types";
import { ExpertReviewError, reviewModelPattern } from "./expert-review";
import type { PlanChatPolicy, PlanChatPolicyUpdate, PlanChatResult } from "./plan-chat-policy";

type Registration = { profileId: string | null; registrationId: string | null; available: boolean };
export type ComparisonAttempts = {
  count: number;
  latest: "pending" | "unconfirmed" | "recorded" | "failed" | "limited";
  started: number;
  singleDay?: string;
};
type Reason = "completed" | "already_completed" | "pending" | "uncertain" | "disabled" | "disconnected" | "account_changed" | "account_changed_after_claim" | "daily_limit" | "provider_limit" | "failed" | "unavailable" | "invalid_turn";
export type PlanChatAnswer = { result: PlanChatResult | null; profileId: string | null; reason: Reason };
type Generate = (profileId: string, registrationId: string) => Promise<PlanChatResult>;
type Stored = { owner: string; payload: string } | PlanChatAnswer;
type Generation = { result: PlanChatResult | null; outcome: "completed" | "failed" | "provider_limit" | "uncertain" };
type Claim = { prior: Stored } | { root: string; owner: string; request: Promise<Generation> };
const profilePattern = /^[0-9a-f]{24}$/;
const registrationPattern = /^[0-9a-f]{64}$/;
const empty = (reason: Reason): PlanChatAnswer => ({ result: null, profileId: null, reason });

function digest(turnKey: string) {
  return typeof turnKey === "string" && turnKey.trim() && turnKey.length <= 512
    ? createHash("sha256").update(turnKey).digest("hex") : null;
}

function active(status: ChatGPTAccountsStatus, registrationId: string | null): Registration {
  const p = status.profiles.find(p => p.profileId === status.activeProfileId && p.active && p.connected);
  return {
    profileId: p?.profileId ?? null, registrationId,
    available: Boolean(p && registrationId && registrationPattern.test(registrationId) && p.planUsageEnabled && !p.reauthorizationRequired),
  };
}

function ledger<T>(root: string, write: boolean, operation: (db: AccountLedger | null) => T): T {
  const db = openAccountLedger(root, "plan-chat-policy.sqlite", !write);
  if (!db) return operation(null);
  try {
    db.exec("PRAGMA busy_timeout=5000");
    if (write) {
      db.exec(`PRAGMA synchronous=FULL; BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS consent (
          owner TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 10)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS turns (
          turn TEXT PRIMARY KEY, owner TEXT, profile TEXT, started INTEGER NOT NULL, day TEXT NOT NULL,
          spent INTEGER NOT NULL CHECK(spent IN (0,1)), outcome TEXT NOT NULL, protected_answer TEXT
        ) STRICT;
        CREATE INDEX IF NOT EXISTS plan_usage ON turns(profile, day, spent);`);
    } else {
      db.exec("BEGIN");
    }
    const value = operation(db);
    db.exec("COMMIT");
    return value;
  } finally { db.close(); }
}

function policy(db: AccountLedger | null, registration: Registration, day: string): PlanChatPolicy {
  const { profileId, available, registrationId } = registration;
  const row = db?.prepare("SELECT enabled, daily_limit FROM consent WHERE owner=?").get(registrationId);
  const dailyLimit = Number(row?.daily_limit ?? 3);
  // Re-signing in resets consent and keeps the day's attempted usage for that account profile.
  const usedToday = Number(db?.prepare("SELECT COUNT(*) AS n FROM turns WHERE profile=? AND day=? AND spent=1").get(profileId, day)?.n ?? 0);
  return { profileId, available, enabled: available && row?.enabled === 1, dailyLimit, usedToday,
    remainingToday: available ? Math.max(0, dailyLimit - usedToday) : 0 };
}

function parseUpdate(raw: unknown): PlanChatPolicyUpdate {
  const item = raw as Partial<PlanChatPolicyUpdate> | null;
  if (!item || typeof item !== "object" || Array.isArray(item) ||
      Object.keys(item).some(k => !["profileId", "enabled", "dailyLimit"].includes(k)) ||
      typeof item.profileId !== "string" || !profilePattern.test(item.profileId) || typeof item.enabled !== "boolean" ||
      (item.dailyLimit !== undefined && (!Number.isInteger(item.dailyLimit) || item.dailyLimit < 1 || item.dailyLimit > 10))) {
    throw new ChatGPTAccountsError(400, "invalid_policy", "Send the selected account, consent choice and a daily limit from 1 to 10.");
  }
  return item as PlanChatPolicyUpdate;
}

function checkedAnswer(value: unknown): value is PlanChatResult {
  const r = value as Partial<PlanChatResult> | null;
  return Boolean(r && typeof r === "object" && !Array.isArray(r) && Object.keys(r).length === 6 &&
    (r.requestedModel === "gpt-6.2-sol" || r.requestedModel === "gpt-6.2-astra") &&
    (r.id === null || typeof r.id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/u.test(r.id)) &&
    (r.model === null || typeof r.model === "string" && reviewModelPattern.test(r.model)) &&
    typeof r.text === "string" && r.text.trim() && r.text.length <= 16_000 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}\p{Cs}]/u.test(r.text) &&
    !containsPrivateAlphaSecretLikeContent(r.text.replace(/\r\n?/gu, "\n").normalize("NFC").trim()) &&
    [r.inputTokens, r.outputTokens].every(n => n === null || typeof n === "number" && Number.isSafeInteger(n) && n >= 0));
}

async function generateOnce(generate: Generate, profileId: string, owner: string): Promise<Generation> {
  try {
    const result = await generate(profileId, owner);
    return checkedAnswer(result) ? { result, outcome: "completed" } : { result: null, outcome: "uncertain" };
  } catch (error) {
    if (error instanceof ExpertReviewError || error instanceof ChatGPTAccountsError) {
      if (error.status === 429) return { result: null, outcome: "provider_limit" };
      if (error.status >= 400 && error.status < 500 && error.status !== 408) return { result: null, outcome: "failed" };
    }
    return { result: null, outcome: "uncertain" };
  }
}

function readTurn(db: AccountLedger | null, turn: string, reg: Registration, now: number): Stored | null {
  const row = db?.prepare("SELECT * FROM turns WHERE turn=?").get(turn);
  if (!row) return null;
  if (row.spent === 1) {
    if (reg.profileId && (row.owner !== reg.registrationId || row.profile !== reg.profileId)) return empty("account_changed_after_claim");
    if (!reg.available || !policy(db, reg, new Date(now).toISOString().slice(0, 10)).enabled) return empty("uncertain");
  }
  switch (row.outcome) {
    case "disabled": case "disconnected": case "account_changed": case "daily_limit":
    case "provider_limit": case "failed": case "uncertain":
      return empty(row.outcome);
    case "pending":
      return empty(now >= Number(row.started) && now - Number(row.started) < 300_000 ? "pending" : "uncertain");
    case "completed":
      if (row.spent !== 1) return empty("uncertain");
      return typeof row.owner === "string" && typeof row.protected_answer === "string" && row.protected_answer.length <= 512_000
        ? { owner: row.owner, payload: row.protected_answer } : empty("uncertain");
    default: return empty("uncertain");
  }
}

export function createPlanChatPolicy(
  withRegistration: ChatGPTAccountsService["withRegistrationSnapshot"],
  protector: ReturnType<typeof createChatGPTAccountDataProtector>, now = Date.now,
) {
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const snapshot = <T,>(read: (reg: Registration, root: string) => T) =>
    withRegistration((status, root, owner) => read(active(status, owner), root));
  const readPlanChatPolicy = () => snapshot((reg, root) => ledger(root, false, db => policy(db, reg, day())));
  // Use the same profile and UTC boundary as the budget. Never decrypt answers for the dashboard.
  const readPlanUsage = () => snapshot((reg, root) => ledger(root, false, db => {
    const today = day();
    const settings = policy(db, reg, today);
    if (!settings.available) return null;
    const confirmed = Number(db?.prepare(
      "SELECT COUNT(*) AS n FROM turns WHERE profile=? AND day=? AND spent=1 AND outcome='completed' AND protected_answer IS NOT NULL"
    ).get(reg.profileId, today)?.n ?? 0);
    return { day: today, enabled: settings.enabled, limit: settings.dailyLimit, remaining: settings.remainingToday,
      used: settings.usedToday, confirmed };
  }));
  // Only match the two known comparison keys for this report. Spending an
  // allowance slot is separate from receiving a response or grading an answer.
  const readComparisonUsage = (batch: string) => snapshot((reg, root) => ledger(root, false, db => {
    if (!db || !reg.profileId || !reg.registrationId || !reg.available || !/^[a-f0-9]{32}$/u.test(batch)) return null;
    const time = now();
    const current = policy(db, reg, new Date(time).toISOString().slice(0, 10));
    if (!current.enabled) return null;
    const attempts: Partial<Record<PlanModel, ComparisonAttempts>> = {};
    const keys = new Map<string, { model: PlanModel; singleDay?: string }>();
    const days = new Set<string>();
    const addKeys = (stamp?: string) => {
      for (const model of [models[1], models[2]] as const) {
        const key = digest(comparisonKey(batch, model, stamp));
        if (key) keys.set(key, { model, singleDay: stamp });
      }
    };
    addKeys();
    // Only metadata belongs in this query. A separate exact receipt read is
    // needed if an interrupted benchmark saved an answer without its score.
    const rows = db.prepare(`SELECT turn, started, outcome FROM turns
      WHERE owner=? AND profile=? AND spent=1 ORDER BY started ASC`).all(reg.registrationId, reg.profileId);
    for (const row of rows) {
      if (typeof row.turn !== "string" || typeof row.started !== "number" ||
          !Number.isSafeInteger(row.started) || row.started < 0 || row.started > time) continue;
      // A midnight rollover can happen between constructing a key and claiming it.
      for (const at of [row.started, row.started - 86_400_000]) {
        const stamp = new Date(at).toISOString().slice(0, 10);
        if (!days.has(stamp)) { days.add(stamp); addKeys(stamp); }
      }
      const match = keys.get(row.turn);
      if (!match) continue;
      const { model, singleDay } = match;
      const latest = row.outcome === "pending" && time - row.started < 300_000 ? "pending"
        : row.outcome === "completed" ? "recorded"
        : row.outcome === "provider_limit" ? "limited"
        : row.outcome === "failed" ? "failed" : "unconfirmed";
      attempts[model] = { count: (attempts[model]?.count ?? 0) + 1, latest, started: row.started,
        ...(singleDay && { singleDay }) };
    }
    return { limit: current.dailyLimit, remaining: current.remainingToday, attempts };
  }));
  const readPlanChatBinding = () => snapshot((reg, root) => ledger(root, false, db =>
    reg.profileId && reg.registrationId && policy(db, reg, day()).enabled ? { profileId: reg.profileId, registrationId: reg.registrationId } : null));

  async function updatePlanChatPolicy(raw: unknown) {
    const input = parseUpdate(raw);
    return snapshot((reg, root) => {
      if (reg.profileId !== input.profileId || !reg.registrationId || !reg.available) {
        throw new ChatGPTAccountsError(409, "account_changed", "Select the connected ChatGPT plan account and reload the setting.");
      }
      return ledger(root, true, db => {
        const dailyLimit = input.dailyLimit ?? policy(db, reg, day()).dailyLimit;
        db!.prepare("INSERT INTO consent VALUES (?,?,?) ON CONFLICT(owner) DO UPDATE SET enabled=excluded.enabled, daily_limit=excluded.daily_limit")
          .run(reg.registrationId, Number(input.enabled), dailyLimit);
        return policy(db, reg, day());
      });
    });
  }

  async function lookup(turn: string, reason: "completed" | "already_completed"): Promise<PlanChatAnswer | null> {
    const prior = await snapshot((reg, root) => ledger(root, false, db => readTurn(db, turn, reg, now())));
    if (!prior || "reason" in prior) return prior;
    const plain = await protector.unprotect(Buffer.from(prior.payload, "base64"));
    const protectedValue = JSON.parse(Buffer.from(plain).toString("utf8"));
    if (protectedValue.owner !== prior.owner || protectedValue.turn !== turn || !checkedAnswer(protectedValue.result)) return empty("uncertain");
    const result: PlanChatResult = protectedValue.result;
    return snapshot((reg, root) => ledger(root, false, db => {
      const latest = readTurn(db, turn, reg, now());
      if (!latest || "reason" in latest) return latest ?? empty("uncertain");
      return latest.owner === prior.owner && latest.payload === prior.payload
        ? { result, profileId: reg.profileId, reason } : empty("uncertain");
    }));
  }

  async function readPlanChatAnswer(turnKey: string): Promise<PlanChatAnswer | null> {
    const turn = digest(turnKey);
    if (!turn) return empty("invalid_turn");
    try { return await lookup(turn, "already_completed"); } catch { return empty("uncertain"); }
  }

  async function runPlanChatAnswer(turnKey: string, expectedProfileId: string | null, generate: Generate,
    expectedRegistrationId?: string | null, reserve: 0 | 1 = 0): Promise<PlanChatAnswer> {
    const turn = digest(turnKey);
    if (!turn) return empty("invalid_turn");
    let dispatched = false;
    try {
      const decision = await snapshot<Claim>((reg, root) => {
        const claim = ledger(root, true, db => {
          const started = now();
          const claimDay = new Date(started).toISOString().slice(0, 10);
          const prior = readTurn(db, turn, reg, started);
          const changed = reg.profileId !== expectedProfileId || (expectedRegistrationId !== undefined && reg.registrationId !== expectedRegistrationId);
          if (prior) return { prior: changed && !("reason" in prior) ? empty("account_changed_after_claim") : prior };
          const settings = policy(db, reg, claimDay);
          const outcome = !reg.available || !reg.profileId || !reg.registrationId ? "disconnected"
            : changed ? "account_changed"
            : !settings.enabled ? "disabled" : settings.remainingToday <= reserve ? "daily_limit" : "pending";
          db!.prepare("INSERT INTO turns (turn,owner,profile,started,day,spent,outcome) VALUES (?,?,?,?,?,?,?)")
            .run(turn, reg.registrationId, reg.profileId, started, claimDay, Number(outcome === "pending"), outcome);
          return outcome === "pending" ? null : { prior: empty(outcome) };
        });
        if (claim) return claim;
        // Claim commit precedes dispatch; release the account lock without awaiting the network.
        dispatched = true;
        return { root, owner: reg.registrationId!, request: generateOnce(generate, reg.profileId!, reg.registrationId!) };
      });
      if ("prior" in decision) {
        if ("reason" in decision.prior) return decision.prior;
        dispatched = true;
        return await lookup(turn, "already_completed") ?? empty("uncertain");
      }
      const { outcome, result } = await decision.request;
      let payload: string | null = null;
      if (result) {
        const protectedBytes = await protector.protect(Buffer.from(JSON.stringify({ turn, owner: decision.owner, result })));
        payload = Buffer.from(protectedBytes).toString("base64");
      }
      ledger(decision.root, true, db => {
        const changed = db!.prepare("UPDATE turns SET outcome=?,protected_answer=? WHERE turn=? AND owner=? AND outcome='pending'")
          .run(outcome, payload, turn, decision.owner);
        if (Number(changed.changes) !== 1) throw new Error("Missing direct-answer claim.");
      });
      return await lookup(turn, "completed") ?? empty("uncertain");
    } catch { return empty(dispatched ? "uncertain" : "unavailable"); }
  }

  return { readPlanChatPolicy, readPlanUsage, readComparisonUsage, readPlanChatBinding, updatePlanChatPolicy, runPlanChatAnswer, readPlanChatAnswer };
}

export const { readPlanChatPolicy, readPlanUsage, readComparisonUsage, readPlanChatBinding, updatePlanChatPolicy, runPlanChatAnswer, readPlanChatAnswer } =
  createPlanChatPolicy(read => getChatGPTAccountsService().withRegistrationSnapshot(read), createChatGPTAccountDataProtector());
