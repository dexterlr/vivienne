import "server-only";
import { createHash } from "node:crypto";
import { containsPrivateAlphaSecretLikeContent } from "../private-alpha/private-alpha-validation";
import { ExpertReviewError, parseExpertReviewRequest, REVIEW_INSTRUCTIONS, type ExpertReviewRequest, type ExpertReviewResult } from "./expert-review";

const defaultModel = "claude-haiku-5-5";
const maxOutputTokens = 768;
const maxResponseBytes = 96 * 1024;

function registration(key: string | undefined, model = defaultModel) {
  if (!key || !/^sk-ant-api[0-9]{2}-[A-Za-z0-9_-]{16,512}$/.test(key) ||
    !/^claude-[a-z0-9][a-z0-9-]{0,119}$/.test(model) || containsPrivateAlphaSecretLikeContent(model)) return null;
  const fingerprint = createHash("sha256").update("Jarvis Anthropic teacher\0").update(key).digest("hex").slice(0, 32);
  return { profileId: "anthropic-" + fingerprint, model };
}

/** Local configuration only. No paid ping or model discovery. */
export function getAnthropicTeacherRegistration(): { profileId: string; model: string } | null {
  return registration(process.env.ANTHROPIC_API_KEY, process.env.ANTHROPIC_MODEL);
}

export { isAnthropicTeacherProfile } from "./teacher-source";

const incomplete = () => new ExpertReviewError(502, "incomplete_review", "Claude did not return a complete text review.");

async function readMessage(response: Response): Promise<unknown> {
  if (!response.body || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    await response.body?.cancel();
    throw incomplete();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxResponseBytes) throw incomplete();
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes)));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function tokenCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw incomplete();
  return value;
}

function reviewResult(message: unknown, request: ExpertReviewRequest): ExpertReviewResult {
  if (!record(message) || message.type !== "message" || message.role !== "assistant" ||
    typeof message.id !== "string" || !/^msg_[A-Za-z0-9_-]{1,180}$/.test(message.id) ||
    message.model !== request.model || message.stop_reason !== "end_turn" ||
    !Array.isArray(message.content) || !record(message.usage)) throw incomplete();

  const blocks: string[] = [];
  for (const block of message.content) {
    if (!record(block)) throw incomplete();
    // Current Claude models may think before answering. Only public text belongs in the receipt.
    if (block.type === "thinking" || block.type === "redacted_thinking") continue;
    if (block.type !== "text" || typeof block.text !== "string") throw incomplete();
    blocks.push(block.text);
  }
  const text = blocks.join("\n").trim();
  if (!text || text.length > 16_000 || containsPrivateAlphaSecretLikeContent(text)) throw incomplete();
  const usage = message.usage;
  const inputTokens = tokenCount(usage.input_tokens) + tokenCount(usage.cache_read_input_tokens ?? 0)
    + tokenCount(usage.cache_creation_input_tokens ?? 0);
  const outputTokens = tokenCount(usage.output_tokens);
  if (!Number.isSafeInteger(inputTokens) || outputTokens === 0 || outputTokens > maxOutputTokens) throw incomplete();
  return { id: request.requestId, model: request.model, text, inputTokens, outputTokens };
}

function httpError(status: number): ExpertReviewError {
  if (status === 401 || status === 403) return new ExpertReviewError(status, "review_permission", "Check the Anthropic API key and its model permissions.");
  if (status === 429) return new ExpertReviewError(429, "review_limit", "Anthropic reported a usage or rate limit.");
  return new ExpertReviewError(502, "review_provider_error", "Anthropic could not complete the review. Check the model, API credits and service availability.");
}

export async function requestAnthropicExpertReview(request: ExpertReviewRequest, fetcher = fetch): Promise<ExpertReviewResult> {
  const checked = parseExpertReviewRequest(request);
  if (checked.action !== "review" || containsPrivateAlphaSecretLikeContent(checked.question + "\n" + checked.evidence)) {
    throw new ExpertReviewError(400, "invalid_review", "The teacher request contains unsupported or private content.");
  }
  const key = process.env.ANTHROPIC_API_KEY;
  const current = registration(key, process.env.ANTHROPIC_MODEL);
  if (!key || !current || checked.profileId !== current.profileId || checked.model !== current.model) {
    throw new ExpertReviewError(409, "account_changed", "The configured Claude teacher has changed. Review the current setting.");
  }
  const timeout = AbortSignal.timeout(90_000);
  try {
    const response = await fetcher("https://api.anthropic.com/v1/messages", {
      method: "POST", cache: "no-store", redirect: "error", signal: timeout,
      headers: { "x-api-key": key, "anthropic-version": "2026-10-21", "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        model: current.model, max_tokens: maxOutputTokens, system: REVIEW_INSTRUCTIONS,
        ...(current.model === defaultModel ? { output_config: { effort: "low" } } : {}),
        messages: [{ role: "user", content: JSON.stringify({ question: checked.question, evidence: checked.evidence }) }],
      }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw httpError(response.status);
    }
    return reviewResult(await readMessage(response), checked);
  } catch (error) {
    if (error instanceof ExpertReviewError) throw error;
    if (timeout.aborted) throw new ExpertReviewError(504, "review_timeout", "The Claude review timed out. Its usage is unknown.");
    throw new ExpertReviewError(502, "review_provider_error", "The Claude review could not be confirmed.");
  }
}
