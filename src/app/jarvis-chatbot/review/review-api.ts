import {
  CHATGPT_ACCOUNT_MAXIMUM_PROFILES,
  type ChatGPTAccountProfileStatus,
  type ChatGPTAccountsStatus,
} from "@/lib/codexforge/chatgpt/accounts.types";
import { profileIdPattern, REVIEW_EVIDENCE_LIMIT, REVIEW_QUESTION_LIMIT, type ExpertReviewResult } from "@/lib/codexforge/chatgpt/expert-review";

export { REVIEW_QUESTION_LIMIT, REVIEW_EVIDENCE_LIMIT } from "@/lib/codexforge/chatgpt/expert-review";

export type ReviewDraft = Readonly<{ question: string; evidence: string }>;
export type ReviewModel = Readonly<{ id: string; label: string }>;
export type ReviewSubmission = ReviewDraft & Readonly<{ profileId: string; model: string }>;
export type ReviewReceipt = ExpertReviewResult;

type ReviewRequest =
  | { action: "models"; profileId: string }
  | (ReviewSubmission & { action: "review"; confirmed: true; requestId: string });

export type AccountAction =
  | { action: "begin"; profileId?: string }
  | { action: "select" | "refresh"; profileId: string }
  | { action: "disconnect"; profileId: string; confirm: true };

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

async function request(path: string, signal: AbortSignal, body?: ReviewRequest | AccountAction) {
  const response = await fetch(path, {
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    signal,
  });
  const payload = object(await response.json().catch(() => null));
  if (!response.ok || payload?.ok !== true) {
    const error = object(payload?.error);
    throw new Error(typeof error?.message === "string" && error.message
      ? error.message
      : "The review service could not complete the request.");
  }
  return payload;
}

const accountsPath = "/api/codexforge/chatgpt/accounts";
const reviewPath = "/api/codexforge/chatgpt/review";

function accountProfile(value: unknown): ChatGPTAccountProfileStatus {
  const profile = object(value);
  if (!profile || typeof profile.profileId !== "string" || !profileIdPattern.test(profile.profileId) ||
    typeof profile.displayLabel !== "string" || !profile.displayLabel ||
    (profile.maskedEmail !== null && typeof profile.maskedEmail !== "string") ||
    (profile.accessTokenExpiresAt !== null && typeof profile.accessTokenExpiresAt !== "string") ||
    typeof profile.connected !== "boolean" || typeof profile.active !== "boolean" ||
    typeof profile.planUsageEnabled !== "boolean" || typeof profile.reauthorizationRequired !== "boolean") {
    throw new Error("The account service returned an unreadable profile.");
  }
  return {
    profileId: profile.profileId,
    displayLabel: profile.displayLabel,
    maskedEmail: profile.maskedEmail,
    accessTokenExpiresAt: profile.accessTokenExpiresAt,
    connected: profile.connected,
    active: profile.active,
    planUsageEnabled: profile.planUsageEnabled,
    reauthorizationRequired: profile.reauthorizationRequired,
  };
}

function accountStatus(value: unknown): ChatGPTAccountsStatus {
  const status = object(value);
  if (!status || typeof status.hostId !== "string" || status.maximumProfiles !== CHATGPT_ACCOUNT_MAXIMUM_PROFILES ||
    (status.activeProfileId !== null && typeof status.activeProfileId !== "string") ||
    !Array.isArray(status.profiles) || status.profiles.length > status.maximumProfiles) {
    throw new Error("The account service returned an unreadable account list.");
  }
  return {
    hostId: status.hostId,
    maximumProfiles: status.maximumProfiles,
    activeProfileId: status.activeProfileId,
    profiles: status.profiles.map(accountProfile),
  };
}

export async function loadReviewAccounts(signal: AbortSignal) {
  const payload = await request(accountsPath, signal);
  return accountStatus(payload.result);
}

export async function runAccountAction(action: AccountAction, signal: AbortSignal) {
  const payload = await request(accountsPath, signal, action);
  const result = object(payload.result);
  if (!result || result.action !== action.action) {
    throw new Error("The account service returned an unreadable action result.");
  }
  if (action.action === "begin") {
    if (typeof result.authorizationUrl !== "string") throw new Error("The sign-in link could not be opened.");
    const url = new URL(result.authorizationUrl);
    if (url.origin !== "https://auth.openai.com" || url.pathname !== "/api/accounts/authorize" || url.username || url.password) {
      throw new Error("The account service returned an unexpected sign-in link.");
    }
    return { kind: "authorization", url: url.href } as const;
  }
  if (action.action === "disconnect" && typeof result.revocationConfirmed !== "boolean") {
    throw new Error("The account service could not confirm the disconnect result.");
  }
  return {
    kind: "status",
    status: accountStatus(result.status),
    revocationConfirmed: typeof result.revocationConfirmed === "boolean" ? result.revocationConfirmed : undefined,
  } as const;
}

export async function loadReviewModels(profileId: string, signal: AbortSignal): Promise<ReviewModel[]> {
  const result = await request(reviewPath, signal, { action: "models", profileId });
  if (!Array.isArray(result.models)) throw new Error("The review service returned an unreadable model list.");
  return result.models.map((value: unknown) => {
    const model = object(value);
    if (!model || typeof model.id !== "string" || !model.id || typeof model.label !== "string" || !model.label) {
      throw new Error("The review service returned an unreadable model list.");
    }
    return { id: model.id, label: model.label };
  });
}

function isTokenCount(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

export async function submitReview(submission: ReviewSubmission, requestId: string, signal: AbortSignal): Promise<ReviewReceipt> {
  if (!submission.question.trim() || submission.question.length > REVIEW_QUESTION_LIMIT ||
    submission.evidence.length > REVIEW_EVIDENCE_LIMIT) {
    throw new Error("Check the question and evidence lengths before sending.");
  }
  const result = await request(reviewPath, signal, { action: "review", ...submission, confirmed: true, requestId });
  const review = object(result.review);
  if (!review || typeof review.text !== "string" || !review.text.trim() ||
    typeof review.id !== "string" || !review.id || typeof review.model !== "string" || !review.model ||
    !isTokenCount(review.inputTokens) || !isTokenCount(review.outputTokens)) {
    throw new Error("The review service returned an unreadable response.");
  }
  return {
    text: review.text,
    id: review.id,
    model: review.model,
    inputTokens: review.inputTokens,
    outputTokens: review.outputTokens,
  };
}
