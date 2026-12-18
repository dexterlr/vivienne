import { reviewModelPattern } from "../chatgpt/expert-review";
import type { JarvisChatBrainDecision } from "./jarvis-chat-types";

export type JarvisPlanBinding = Readonly<{ profileId: string; registrationId: string }>;

export function validPlanBinding(profile: unknown, registration: unknown): boolean {
  return typeof profile === "string" && /^[a-f0-9]{24}$/u.test(profile) &&
    typeof registration === "string" && /^[a-f0-9]{64}$/u.test(registration);
}

export function validSavedPlanBinding(routing: Record<string, unknown>): boolean {
  if (!("planProfileId" in routing) && !("planRegistrationId" in routing)) return true;
  return routing.mode === "on" && validPlanBinding(routing.planProfileId, routing.planRegistrationId);
}

type PlanDecision = Extract<JarvisChatBrainDecision, { route: "plan" }>;
const safeText = (value: unknown, max: number): value is string => typeof value === "string" &&
  value.length <= max && Boolean(value.trim()) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}\p{Cs}]/u.test(value);
const count = (value: unknown) => value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);

/** The router, durable reader and HTTP reader accept the same direct-answer receipt. */
export function readPlanDecision(value: Record<string, unknown>): PlanDecision | null {
  const fields = ["route", "reason", "answer", "guidance", "teacherModel", "inputTokens", "outputTokens", "requestedModel", "responseModel"];
  if ("responseId" in value) fields.push("responseId");
  if (Object.keys(value).length !== fields.length || !fields.every(key => Object.hasOwn(value, key)) ||
      value.route !== "plan" || !safeText(value.reason, 240) || !safeText(value.answer, 16_000) ||
      value.guidance !== "" || value.teacherModel !== null || !count(value.inputTokens) || !count(value.outputTokens) ||
      (value.requestedModel !== "gpt-6.2-sol" && value.requestedModel !== "gpt-6.2-astra") ||
      (value.responseModel !== null && (typeof value.responseModel !== "string" || !reviewModelPattern.test(value.responseModel))) ||
      ("responseId" in value && (typeof value.responseId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/u.test(value.responseId)))) return null;
  return value as PlanDecision;
}
