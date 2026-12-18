import type { ProjectMemoryEntry } from "./project-learning";
import { profileIdPattern, reviewIdPattern } from "../../chatgpt/expert-review";
import type { ProjectMemoryFeed } from "./development-chat.server";
import { entryCountedRun } from "./counted-run-history";
import { isExitReportSubject } from "./chat-outcome-run";
import type { RepeatedOutcome } from "./outcome-identity";

function isMemoryEntry(value: unknown): value is ProjectMemoryEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<ProjectMemoryEntry>;
  return typeof entry.id === "string" && typeof entry.text === "string" &&
    typeof entry.at === "string" && Number.isFinite(Date.parse(entry.at)) &&
    typeof entry.sourceId === "string" && typeof entry.sourceLabel === "string" &&
    (entry.sourceType === "jarvis" || entry.sourceType === "creator" || entry.sourceType === "project-note" || entry.sourceType === "codex-chat" || entry.sourceType === "brain-review") &&
    (entry.kind === "decision" || entry.kind === "worked" || entry.kind === "did-not-work") &&
    (entry.relatedDecisionId === null || typeof entry.relatedDecisionId === "string") &&
    (entry.verifiedReview === undefined || (entry.sourceType === "brain-review" && entry.verifiedReview !== null &&
      typeof entry.verifiedReview.profileId === "string" && profileIdPattern.test(entry.verifiedReview.profileId) &&
      typeof entry.verifiedReview.reviewId === "string" && reviewIdPattern.test(entry.verifiedReview.reviewId) &&
      entry.sourceId === `chatgpt-review:${entry.verifiedReview.profileId}:${entry.verifiedReview.reviewId}` &&
      typeof entry.verifiedReview.evidence === "string" && entry.verifiedReview.evidence.length > 0 && entry.verifiedReview.evidence.length <= 480)) &&
    (entry.countedRuns === undefined || entryCountedRun(entry) !== undefined) &&
    (entry.outcomeRunSubject === undefined || (!!entry.outcomeRunId && entry.sourceType === "codex-chat" &&
      entry.sourceLabel === "Assistant report" && isExitReportSubject(entry.outcomeRunSubject, entry.text, entry.kind === "worked"))) &&
    (entry.originalFailureId === undefined || (entry.kind === "did-not-work" && typeof entry.originalFailureId === "string")) &&
    (entry.outcomeRunId === undefined || (entry.kind !== "decision" && typeof entry.outcomeRunId === "string" &&
      /^[A-Za-z0-9._-]{1,160}$/u.test(entry.outcomeRunId))) &&
    (entry.repair === undefined || (entry.kind === "did-not-work" && entry.repair !== null &&
      typeof entry.repair === "object" && typeof entry.repair.fixId === "string" && typeof entry.repair.rerunId === "string")) &&
    (entry.supersedesDecisionId === undefined || typeof entry.supersedesDecisionId === "string") &&
    (entry.supersededByDecisionId === undefined || typeof entry.supersededByDecisionId === "string") &&
    (entry.unresolvedDecisionChange === undefined || entry.unresolvedDecisionChange === true);
}

export class DecisionReviewError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

function isRepeatedOutcome(value: unknown): value is RepeatedOutcome {
  return typeof value === "object" && value !== null && "original" in value && "repeat" in value &&
    isMemoryEntry(value.original) && isMemoryEntry(value.repeat) &&
    value.original.kind !== "decision" && value.repeat.kind === value.original.kind;
}

export async function supersedeDecision(decisionId: string, replacementText: string): Promise<ProjectMemoryEntry> {
  const response = await fetch("/api/codexforge/brain/learning/supersede", {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ decisionId, replacementText }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof body?.error?.message === "string" ? body.error.message : "The replacement could not be saved.";
    throw new DecisionReviewError(message, response.status, body?.error?.code);
  }
  if (!body?.ok || !isMemoryEntry(body.result) || body.result.kind !== "decision" ||
      body.result.sourceType !== "brain-review" || body.result.supersedesDecisionId !== decisionId) {
    throw new Error("The Brain could not confirm the saved replacement. Try again to check.");
  }
  return body.result;
}

export async function fetchProjectMemoryFeed(signal?: AbortSignal, chatOnly = false): Promise<ProjectMemoryFeed> {
  const url = "/api/codexforge/brain/learning" + (chatOnly ? "?source=codex-chat" : "");
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) throw new Error("The local Brain could not read workspace history.");
  const body = await response.json();
  const status = body?.developmentChatStatus ?? "unconfigured";
  if (body?.ok !== true || !Array.isArray(body.result) || !body.result.every(isMemoryEntry) ||
      (body.projectCaptureEnabled !== undefined && typeof body.projectCaptureEnabled !== "boolean") ||
      (body.repeats !== undefined && (!Array.isArray(body.repeats) || !body.repeats.every((pair: unknown) =>
        isRepeatedOutcome(pair) &&
        (!chatOnly || (pair.original.sourceType === "codex-chat" && pair.repeat.sourceType === "codex-chat"))))) ||
      (chatOnly && body.result.some((entry: ProjectMemoryEntry) => entry.sourceType !== "codex-chat")) ||
      (status !== "connected" && status !== "watching" && status !== "unavailable" && status !== "unconfigured" &&
       status !== "retained" && status !== "storage-error")) {
    throw new Error("The local Brain returned an unreadable memory record.");
  }
  return {
    result: body.result, developmentChatStatus: status, ...(body.repeats && { repeats: body.repeats }),
    ...(body.projectCaptureEnabled === true && { projectCaptureEnabled: true }),
  };
}

export async function fetchProjectMemory(signal?: AbortSignal): Promise<ProjectMemoryEntry[]> {
  return (await fetchProjectMemoryFeed(signal)).result;
}
