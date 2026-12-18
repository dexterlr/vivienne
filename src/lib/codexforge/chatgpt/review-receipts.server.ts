import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { creatorNativeRootExists, openCreatorNativeRoot, type CreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { ExpertReviewError, profileIdPattern, reviewIdPattern, reviewModelPattern, type ExpertReviewRequest, type ExpertReviewResult } from "./expert-review";
import { isAnthropicTeacherProfile } from "./teacher-source";

function receiptDirectory(profileId: string) {
  return [".codexforge", isAnthropicTeacherProfile(profileId) ? "anthropic-review-receipts" : "chatgpt-review-receipts"];
}
const maxReceiptBytes = 128 * 1024;

function keyFor(profileId: string, id: string) {
  if (!profileIdPattern.test(profileId) || !reviewIdPattern.test(id)) throw new Error("Invalid review receipt identifier.");
  return [createHash("sha256").update(profileId).digest("hex"), id + ".json"];
}

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? error.code : null;
}

function read(root: CreatorNativeRoot, file: string[]) {
  try {
    return root.readFile(file, maxReceiptBytes);
  } catch (error) {
    if (errorCode(error) === "not_found") return null;
    throw error;
  }
}

function parseReceipt(bytes: Buffer, id: string) {
  const value = JSON.parse(bytes.toString("utf8"));
  if (!value || typeof value.digest !== "string" || !/^[0-9a-f]{64}$/.test(value.digest)) throw new Error("Unreadable review receipt.");
  const result: ExpertReviewResult | undefined = value.review;
  if (result !== undefined && (!result || result.id !== id || typeof result.model !== "string" || !reviewModelPattern.test(result.model) ||
    typeof result.text !== "string" || !result.text.trim() || result.text.length > 16000 ||
    ![result.inputTokens, result.outputTokens].every(n => n === null || (Number.isSafeInteger(n) && n >= 0)))) {
    throw new Error("Unreadable review result.");
  }
  const failure = value.failure as { status: number; code: string; message: string } | undefined;
  if (failure !== undefined && (result || !failure || !Number.isInteger(failure.status) || failure.status < 400 ||
    failure.status > 599 || !/^[a-z_]{1,64}$/.test(failure.code) || typeof failure.message !== "string" || failure.message.length > 200)) {
    throw new Error("Unreadable review failure.");
  }
  return { digest: value.digest as string, review: result, failure };
}

/** Server-side only. A completed review establishes authorship, not correctness. */
export function readCompletedTeacherReview(profileId: string, reviewId: string): ExpertReviewResult | null {
  const directory = receiptDirectory(profileId);
  if (!profileIdPattern.test(profileId) || !reviewIdPattern.test(reviewId) || !creatorNativeRootExists(directory)) return null;
  const root = openCreatorNativeRoot(directory, "existing");
  try {
    const bytes = read(root, keyFor(profileId, reviewId));
    return bytes ? parseReceipt(bytes, reviewId).review ?? null : null;
  } finally { root.close(); }
}

export function readCompletedChatGPTReview(profileId: string, reviewId: string): ExpertReviewResult | null {
  return isAnthropicTeacherProfile(profileId) ? null : readCompletedTeacherReview(profileId, reviewId);
}

export function isCompletedChatGPTReview(profileId: string, reviewId: string): boolean {
  return readCompletedChatGPTReview(profileId, reviewId) !== null;
}

// Publish a claim before starting inference. An interrupted request with an unknown
// provider outcome must never silently spend the same approval a second time.
export async function runExpertReviewOnce(request: ExpertReviewRequest, generate: () => Promise<ExpertReviewResult>): Promise<ExpertReviewResult> {
  const file = keyFor(request.profileId, request.requestId);
  const digest = createHash("sha256").update(JSON.stringify([request.profileId, request.model, request.question, request.evidence])).digest("hex");
  const claim = Buffer.from(JSON.stringify({ digest }));
  const root = openCreatorNativeRoot(receiptDirectory(request.profileId));
  try {
    root.ensureDirectory([file[0]]);
    try {
      root.writeAtomicExclusive(file, randomUUID() + ".tmp", claim);
    } catch (error) {
      if (errorCode(error) !== "already_exists" && errorCode(error) !== "conflict") throw error;
      const stored = read(root, file);
      if (!stored) throw error;
      const saved = parseReceipt(stored, request.requestId);
      if (saved.digest !== digest) throw new ExpertReviewError(409, "review_changed", "This approval belongs to a different review.");
      if (saved.review) return saved.review;
      if (saved.failure) throw new ExpertReviewError(saved.failure.status, saved.failure.code, saved.failure.message);
      throw new ExpertReviewError(409, "review_pending", "This review was already submitted. Its result is pending or unavailable.");
    }
    let result: ExpertReviewResult;
    try {
      result = await generate();
    } catch (error) {
      if (error instanceof ExpertReviewError) {
        const failure = { status: error.status, code: error.code, message: error.message };
        root.writeAtomicReplace(file, randomUUID() + ".tmp", Buffer.from(JSON.stringify({ digest, failure })), claim, null, null);
      }
      throw error;
    }
    const completed = Buffer.from(JSON.stringify({ digest, review: result }));
    parseReceipt(completed, request.requestId);
    root.writeAtomicReplace(file, randomUUID() + ".tmp", completed, claim, null, null);
    return result;
  } finally { root.close(); }
}
