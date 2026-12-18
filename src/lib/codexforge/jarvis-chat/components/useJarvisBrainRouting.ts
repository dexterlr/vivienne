"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_TEACHER_DAILY_LIMIT,
  MIN_TEACHER_DAILY_LIMIT,
  type BrainTeacherPolicy,
  type BrainTeacherPolicyUpdate,
  type BrainTeacherProvider,
} from "../../chatgpt/brain-teacher-policy";
import { profileIdPattern } from "../../chatgpt/expert-review";
import type { PlanChatPolicy } from "../../chatgpt/plan-chat-policy";

const ACCOUNTS_PATH = "/api/codexforge/chatgpt/accounts";
const POLICY_PATH = "/api/codexforge/chatgpt/brain-policy";
const PLAN_PATH = "/api/codexforge/chatgpt/plan-chat-policy";
const LOAD_ERROR = "The Brain routing setting is unavailable. Reload it to try again.";
const SAVE_ERROR = "The Brain routing setting could not be saved. Your last confirmed setting is shown.";
const ACCOUNT_DETAILS_ERROR = "You can still send messages. Reload the routing setting to edit this account’s preferences.";
const ACCOUNT_BUSY_RETRY_MS = 150;

class RoutingRequestError extends Error {
  constructor(message: string, readonly accountStoreBusy = false) {
    super(message);
  }
}

type RoutingRead = {
  generation: number;
  accountLabel: string | null;
  policy: (BrainTeacherPolicy & { canSelectProvider: boolean }) | null;
  error: string | null;
};

function readPlanSetting(raw: unknown): PlanChatPolicy {
  const item = object(raw);
  if (!item || (item.profileId !== null && (typeof item.profileId !== "string" || !profileIdPattern.test(item.profileId))) ||
    typeof item.enabled !== "boolean" || typeof item.available !== "boolean" || !validDailyLimit(item.dailyLimit) ||
    !count(item.usedToday) || !count(item.remainingToday) || item.remainingToday > item.dailyLimit || (item.enabled && !item.profileId)) {
    throw new RoutingRequestError("Vivienne could not read the ChatGPT reply setting.");
  }
  return { profileId: item.profileId, enabled: item.enabled, available: item.available,
    dailyLimit: item.dailyLimit, usedToday: item.usedToday, remainingToday: item.remainingToday };
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validDailyLimit(value: unknown): value is number {
  return count(value) && value >= MIN_TEACHER_DAILY_LIMIT && value <= MAX_TEACHER_DAILY_LIMIT;
}

function readAttempt(value: unknown): BrainTeacherPolicy["latestAttempt"] {
  if (value === null) return null;
  const attempt = object(value);
  if (!attempt || typeof attempt.startedAt !== "string" || !Number.isFinite(Date.parse(attempt.startedAt)) ||
    (attempt.status !== "pending" && attempt.status !== "completed" && attempt.status !== "failed" && attempt.status !== "uncertain") ||
    (attempt.inputTokens !== null && !count(attempt.inputTokens)) ||
    (attempt.outputTokens !== null && !count(attempt.outputTokens))) {
    throw new RoutingRequestError(LOAD_ERROR);
  }
  return { startedAt: attempt.startedAt, status: attempt.status, inputTokens: attempt.inputTokens, outputTokens: attempt.outputTokens };
}

function connection(value: unknown) {
  const item = object(value);
  if (!item || (item.profileId !== null && (typeof item.profileId !== "string" || !profileIdPattern.test(item.profileId))) ||
    typeof item.available !== "boolean" || (item.available && item.profileId === null)) {
    throw new RoutingRequestError(LOAD_ERROR);
  }
  return { profileId: item.profileId, available: item.available };
}

function readPolicy(value: unknown): NonNullable<RoutingRead["policy"]> {
  const item = object(value);
  if (!item || (item.profileId !== null && (typeof item.profileId !== "string" || !profileIdPattern.test(item.profileId))) ||
    typeof item.available !== "boolean" || typeof item.enabled !== "boolean" ||
    (item.profileId === null && (item.available || item.enabled)) || !validDailyLimit(item.dailyLimit) ||
    !count(item.usedToday) ||
    item.remainingToday !== (item.profileId === null ? 0 : Math.max(0, item.dailyLimit - item.usedToday)) ||
    typeof item.dayUtc !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(item.dayUtc)) {
    throw new RoutingRequestError(LOAD_ERROR);
  }
  const canSelectProvider = item.teacherProvider !== undefined || item.providers !== undefined;
  const teacherProvider = canSelectProvider ? item.teacherProvider : "chatgpt";
  if (teacherProvider !== "chatgpt" && teacherProvider !== "anthropic") throw new RoutingRequestError(LOAD_ERROR);
  const raw = object(item.providers);
  const chatgpt = connection(canSelectProvider ? raw?.chatgpt : item);
  const claude = object(raw?.anthropic);
  const model = claude?.model ?? null;
  if (model !== null && (typeof model !== "string" || !model.trim() || model.length > 200)) {
    throw new RoutingRequestError(LOAD_ERROR);
  }
  const anthropic = canSelectProvider ? { ...connection(claude), model } : { profileId: null, available: false, model: null };
  const providers = { chatgpt, anthropic };
  if (providers[teacherProvider].profileId !== item.profileId || providers[teacherProvider].available !== item.available) {
    throw new RoutingRequestError(LOAD_ERROR);
  }
  return {
    teacherProvider, providers, canSelectProvider,
    profileId: item.profileId, available: item.available, enabled: item.enabled, dailyLimit: item.dailyLimit,
    dayUtc: item.dayUtc, usedToday: item.usedToday, remainingToday: item.remainingToday,
    latestAttempt: readAttempt(item.latestAttempt),
  };
}

function readActiveAccount(value: unknown) {
  const status = object(value);
  if (!status || !Array.isArray(status.profiles)) throw new RoutingRequestError(LOAD_ERROR);
  if (status.activeProfileId === null) return null;
  if (typeof status.activeProfileId !== "string" || !profileIdPattern.test(status.activeProfileId)) {
    throw new RoutingRequestError(LOAD_ERROR);
  }
  const profileId = status.activeProfileId;
  const active = status.profiles.map(object).find((profile) => profile?.profileId === profileId);
  if (typeof active?.displayLabel !== "string" || !active.displayLabel.trim()) throw new RoutingRequestError(LOAD_ERROR);
  return { profileId, label: active.displayLabel };
}

async function request(path: typeof POLICY_PATH | typeof ACCOUNTS_PATH | typeof PLAN_PATH, signal: AbortSignal, change?: BrainTeacherPolicyUpdate) {
  const url = path === POLICY_PATH && !change ? path + "?includePlan=1" : path;
  const response = await fetch(url, {
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    signal,
    ...(change && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(change),
    }),
  });
  const payload = object(await response.json().catch(() => null));
  if (!response.ok || payload?.ok !== true) {
    const problem = object(payload?.error);
    const message = problem?.message;
    throw new RoutingRequestError(
      typeof message === "string" && message.trim() && message.length <= 240
        ? message
        : change ? SAVE_ERROR : LOAD_ERROR,
      response.status === 409 && problem?.code === "account_store_busy"
    );
  }
  return payload;
}

async function loadAccountLabel(signal: AbortSignal) {
  let payload;
  try {
    payload = await request(ACCOUNTS_PATH, signal);
  } catch (error) {
    if (!(error instanceof RoutingRequestError) || !error.accountStoreBusy) throw error;
    await new Promise((resolve) => globalThis.setTimeout(resolve, ACCOUNT_BUSY_RETRY_MS));
    signal.throwIfAborted();
    payload = await request(ACCOUNTS_PATH, signal);
  }
  return readActiveAccount(payload.result);
}

async function loadRouting(signal: AbortSignal): Promise<Omit<RoutingRead, "generation"> & { planPolicy?: unknown }> {
  let policy;
  let planPolicy: unknown;
  try {
    const result = await request(POLICY_PATH, signal);
    policy = readPolicy(result.policy);
    planPolicy = result.planPolicy;
  } catch (error) {
    return { accountLabel: null, policy: null, error: error instanceof RoutingRequestError ? error.message : LOAD_ERROR };
  }
  if (policy.profileId === null || policy.teacherProvider === "anthropic") return { accountLabel: null, policy, planPolicy, error: null };

  let account;
  try {
    account = await loadAccountLabel(signal);
  } catch {
    return { accountLabel: null, policy, planPolicy, error: ACCOUNT_DETAILS_ERROR };
  }
  if (policy.profileId !== account?.profileId) {
    return {
      accountLabel: account?.label ?? null,
      policy: null,
      error: "The active ChatGPT account changed. Reload the setting before making changes.",
    };
  }
  return { accountLabel: account.label, policy, planPolicy, error: null };
}

export function useJarvisBrainRouting(_requested = true) {
  // The Windows package has no plan or account APIs.
  const active = false;
  const [generation, setGeneration] = useState(0);
  const [read, setRead] = useState<RoutingRead | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [plan, setPlan] = useState<PlanChatPolicy | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const saveRequest = useRef<AbortController | null>(null);
  const current = active ? read : null;
  const loading = active && current?.generation !== generation;
  const policy = current?.policy ?? null;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void loadRouting(controller.signal).then(async (result) => {
      if (controller.signal.aborted) return;
      try {
        const rawPlan = result.policy ? result.planPolicy : (await request(PLAN_PATH, controller.signal)).policy;
        const next = rawPlan === undefined ? null : readPlanSetting(rawPlan);
        if (controller.signal.aborted) return;
        setPlan(next);
        setPlanError(null);
      } catch {
        if (controller.signal.aborted) return;
        setPlan(null);
        setPlanError("ChatGPT reply settings are unavailable. Reload to try again.");
      }
      setRead({ ...result, generation });
      setSaveError(null);
      setSaving(false);
    });
    return () => {
      controller.abort();
      saveRequest.current?.abort();
      saveRequest.current = null;
    };
  }, [active, generation]);

  const reload = useCallback(() => {
    if (!active || saveRequest.current) return;
    setGeneration((previous) => previous + 1);
  }, [active]);

  async function updatePlan(enabled: boolean, dailyLimit?: number) {
    if (loading || saveRequest.current || !plan?.profileId || (enabled && !plan.available) ||
        (dailyLimit !== undefined && !validDailyLimit(dailyLimit))) return;
    const controller = new AbortController();
    saveRequest.current = controller;
    setSaving(true);
    setPlanError(null);
    try {
      const body = { profileId: plan.profileId, enabled, ...(dailyLimit === undefined ? {} : { dailyLimit }) };
      const next = readPlanSetting((await request(PLAN_PATH, controller.signal, body)).policy);
      if (controller.signal.aborted) return;
      if (next.profileId !== body.profileId || next.enabled !== enabled || (dailyLimit !== undefined && next.dailyLimit !== dailyLimit)) throw new RoutingRequestError(SAVE_ERROR);
      setPlan(next);
    } catch (error) {
      if (!controller.signal.aborted) setPlanError(error instanceof RoutingRequestError ? error.message : SAVE_ERROR);
    } finally {
      if (saveRequest.current === controller) saveRequest.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  async function update(enabled: boolean, dailyLimit?: number, selectProvider?: BrainTeacherProvider) {
    if (loading || !policy || saveRequest.current || (dailyLimit !== undefined && !validDailyLimit(dailyLimit))) return;
    const target = selectProvider ?? policy.teacherProvider;
    const switching = target !== policy.teacherProvider;
    if (switching && (!policy.canSelectProvider || enabled)) return;
    if (!switching && (!policy.profileId || (enabled && !policy.available) ||
      (target === "chatgpt" && !current?.accountLabel))) return;
    const controller = new AbortController();
    saveRequest.current = controller;
    const change: BrainTeacherPolicyUpdate = {
      profileId: policy.providers[target].profileId,
      enabled,
      ...(policy.canSelectProvider ? { teacherProvider: target } : {}),
      ...(dailyLimit === undefined ? {} : { dailyLimit }),
    };
    setSaving(true);
    setSaveError(null);
    try {
      const payload = await request(POLICY_PATH, controller.signal, change);
      if (controller.signal.aborted) return;
      const confirmed = readPolicy(payload.policy);
      if (confirmed.profileId !== change.profileId || confirmed.teacherProvider !== target || confirmed.enabled !== change.enabled ||
        (change.dailyLimit !== undefined && confirmed.dailyLimit !== change.dailyLimit)) {
        throw new RoutingRequestError(SAVE_ERROR);
      }
      setRead((previous) => previous?.generation === generation
        ? { ...previous, accountLabel: switching ? null : previous.accountLabel, policy: confirmed, error: null } : previous);
      if (switching) setGeneration((previous) => previous + 1);
    } catch (error) {
      if (!controller.signal.aborted) setSaveError(error instanceof RoutingRequestError ? error.message : SAVE_ERROR);
    } finally {
      if (saveRequest.current === controller) saveRequest.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return {
    policy,
    plan: active ? plan : null,
    planError: active ? planError : null,
    updatePlan,
    sendReady: policy !== null && saveError === null,
    accountLabel: current?.accountLabel ?? null,
    loading,
    saving: active && saving,
    error: active ? saveError ?? current?.error ?? null : null,
    update,
    reload,
  };
}
