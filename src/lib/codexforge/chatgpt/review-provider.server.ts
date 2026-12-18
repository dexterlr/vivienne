import "server-only";
import { ExpertReviewError, REVIEW_INSTRUCTIONS, reviewModelPattern, type ExpertReviewRequest, type ExpertReviewResult } from "./expert-review";

const origin = "https://api.openai.com/v1";
type ProtocolStage = "model catalog" | "content type" | "body read" | "body size" | "JSON decoding" | "stream frame" |
  "completion status" | "assistant output" | "output conflict" | "output size";
const protocolError = (stage: ProtocolStage) => new ExpertReviewError(502, "incomplete_review", `OpenAI did not return a complete review (${stage}).`);
const maxBody = 2 * 1024 * 1024;
const maxText = 16_000;

async function* readBody(response: Response, limit: number) {
  if (!response.body || response.body.locked) throw protocolError("body read");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let count = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > limit) throw protocolError("body size");
      yield decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
  } catch (error) {
    if (error instanceof ExpertReviewError) throw error;
    throw protocolError("body read");
  } finally {
    await reader.cancel().catch(() => { });
    reader.releaseLock();
  }
}

function parseJson(data: string) {
  try { return JSON.parse(data); } catch { throw protocolError("JSON decoding"); }
}

async function readJson(response: Response, limit: number) {
  let data = "";
  for await (const chunk of readBody(response, limit)) data += chunk;
  return parseJson(data);
}

function planError(code: unknown): ExpertReviewError | undefined {
  switch (code) {
    case "subscription_sharing_usage_limit_exceeded":
      return new ExpertReviewError(429, "review_limit", "This account reached a usage limit. Check ChatGPT Settings → Usage.");
    case "subscription_sharing_usage_unavailable":
      return new ExpertReviewError(503, "review_usage_unavailable", "OpenAI could not check this account’s available plan usage.");
    case "subscription_sharing_user_not_eligible":
      return new ExpertReviewError(403, "review_permission", "This account or workspace is ineligible for ChatGPT plan usage.");
  }
}

async function checkResponse(response: Response) {
  if (response.ok) return;
  const body = await readJson(response, 16_384).catch(() => null);
  const known = planError(body?.error?.code);
  if (known) throw known;
  if (response.status === 429) throw new ExpertReviewError(429, "review_limit", "This account reached a usage limit. Check ChatGPT Settings → Usage.");
  if (response.status === 401 || response.status === 403) throw new ExpertReviewError(response.status, "review_permission",
    "Check this account’s sign-in and ChatGPT plan permissions.");
  throw new ExpertReviewError(502, "review_provider_error", "OpenAI could not complete this request.");
}

export async function listReviewModels(token: string, fetcher = fetch): Promise<{ id: string; label: string }[]> {
  const response = await fetcher(origin + "/models", {
    headers: { Authorization: "Bearer " + token },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000)
  });
  await checkResponse(response);
  const body = await readJson(response, 1024 * 1024);
  if (!Array.isArray(body?.models)) throw protocolError("model catalog");
  const models: { id: string; label: string }[] = [];
  for (const item of body.models) {
    if (item?.visibility === "list" && typeof item.slug === "string" && reviewModelPattern.test(item.slug) &&
      typeof item.display_name === "string" && item.display_name.length <= 160 && item.display_name.trim() &&
      !models.some(model => model.id === item.slug)) models.push({ id: item.slug, label: item.display_name });
  }
  return models;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function measuredUsage(raw: unknown) {
  const usage = record(raw) ? raw : {};
  const inputTokens = count(usage.input_tokens);
  const outputTokens = count(usage.output_tokens);
  const knownSum = (inputTokens ?? 0) + (outputTokens ?? 0);
  if (!Number.isSafeInteger(knownSum)) return { inputTokens: null, outputTokens: null };
  if (usage.total_tokens !== undefined) {
    const total = count(usage.total_tokens);
    // A partial count is a lower bound. Never derive the missing counter by subtraction.
    if (total === null || knownSum > total || (inputTokens !== null && outputTokens !== null && knownSum !== total)) {
      return { inputTokens: null, outputTokens: null };
    }
  }
  return { inputTokens, outputTokens };
}

export async function requestExpertReview(request: ExpertReviewRequest, token: string, fetcher = fetch): Promise<ExpertReviewResult> {
  const { text, inputTokens, outputTokens } = await requestPlanResponse(
    request.model, REVIEW_INSTRUCTIONS,
    [{ role: "user", content: JSON.stringify({ question: request.question, evidence: request.evidence }) }], token, fetcher,
  );
  return { id: request.requestId, model: request.model, text, inputTokens, outputTokens };
}

type JsonObject = Record<string, unknown>;
const record = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const index = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw protocolError("stream frame");
  return value;
};

function outputText(part: unknown): string {
  if (!record(part) || part.type !== "output_text" || typeof part.text !== "string") throw protocolError("assistant output");
  if (part.text.length > maxText) throw protocolError("output size");
  return part.text;
}

function validateAnnotation(value: unknown) {
  if (value === null) return;
  if (!record(value)) throw protocolError("stream frame");
  switch (value.type) {
    case "file_citation": case "file_path":
      index(value.index);
      if (typeof value.file_id !== "string" || !value.file_id ||
          (value.type === "file_citation" && typeof value.filename !== "string")) throw protocolError("stream frame");
      break;
    case "container_file_citation": case "url_citation":
      if (index(value.start_index) > index(value.end_index)) throw protocolError("stream frame");
      if (value.type === "url_citation") {
        if (typeof value.title !== "string" || typeof value.url !== "string" || !URL.canParse(value.url)) throw protocolError("stream frame");
      } else if (typeof value.container_id !== "string" || !value.container_id ||
          typeof value.file_id !== "string" || !value.file_id || typeof value.filename !== "string") throw protocolError("stream frame");
      break;
    default:
      throw protocolError("stream frame");
  }
}

type PartEvidence = { delta?: string; done?: string; initial?: string; annotationIndices?: Set<number> };
type ItemEvidence = {
  id?: string; kind?: "message" | "reasoning"; phase?: "commentary" | "final_answer";
  parts: Map<number, PartEvidence>; completedParts?: string[]; complete?: boolean;
};

function notePrefix(part: PartEvidence, value: string) {
  if (part.initial !== undefined && !value.startsWith(part.initial)) throw protocolError("output conflict");
  part.initial = value;
}

// Indices bind every observation to its output item and content part. Done events
// corroborate the response. Only a completed response can release an answer.
function responseEvidence() {
  const items = new Map<number, ItemEvidence>();
  let observedLength = 0;
  let unindexedDelta: string | undefined;
  function itemAt(position: number, id: unknown) {
    const item: ItemEvidence = items.get(position) ?? { parts: new Map() };
    if (id !== undefined) {
      if (typeof id !== "string" || !id) throw protocolError("assistant output");
      if (item.id !== undefined && item.id !== id) throw protocolError("output conflict");
      item.id = id;
    }
    items.set(position, item);
    return item;
  }
  function observeItem(position: number, raw: unknown, completed: boolean) {
    if (!record(raw) || (raw.type !== "message" && raw.type !== "reasoning")) throw protocolError("assistant output");
    const item = itemAt(position, raw.id);
    if (item.kind && item.kind !== raw.type) throw protocolError("output conflict");
    item.kind = raw.type;
    const finalItem = completed || raw.status === "completed";
    const statusOptional = raw.type === "reasoning" && raw.status === undefined;
    if (!statusOptional && raw.status !== "completed" && (finalItem || raw.status !== "in_progress")) throw protocolError("assistant output");
    if (item.complete && !finalItem) throw protocolError("output conflict");
    if (raw.type === "reasoning") {
      if (item.parts.size) throw protocolError("output conflict");
      for (const [field, type] of [["summary", "summary_text"], ["content", "reasoning_text"]]) {
        const parts = raw[field];
        if (parts !== undefined && (!Array.isArray(parts) || parts.some(p => !record(p) || p.type !== type || typeof p.text !== "string"))) {
          throw protocolError("assistant output");
        }
      }
    } else {
      if (raw.role !== "assistant" || !Array.isArray(raw.content)) throw protocolError("assistant output");
      if (raw.phase != null) {
        if (raw.phase !== "commentary" && raw.phase !== "final_answer") throw protocolError("assistant output");
        if (item.phase && item.phase !== raw.phase) throw protocolError("output conflict");
        item.phase = raw.phase;
      }
      const parts = raw.content.map(outputText);
      if (finalItem) {
        if (!parts.length) throw protocolError("assistant output");
        const earlier = item.completedParts;
        if (earlier && (parts.length !== earlier.length || parts.some((p, i) => p !== earlier[i]))) {
          throw protocolError("output conflict");
        }
        item.completedParts = parts;
      } else {
        parts.forEach((initial, i) => {
          const part = item.parts.get(i) ?? {};
          notePrefix(part, initial);
          item.parts.set(i, part);
        });
      }
    }
    if (finalItem) item.complete = true;
  }
  function partAt(event: JsonObject) {
    const item = itemAt(index(event.output_index), event.item_id);
    if (item.kind === "reasoning") throw protocolError("output conflict");
    const at = index(event.content_index);
    const part = item.parts.get(at) ?? {};
    item.parts.set(at, part);
    return { item, part };
  }
  function observeAnnotation(event: JsonObject) {
    if (event.item_id === undefined || event.sequence_number === undefined) throw protocolError("stream frame");
    validateAnnotation(event.annotation);
    const at = index(event.annotation_index);
    const { part } = partAt(event);
    // Keep only the position so an annotation cannot supply text or complete its part.
    const seen = part.annotationIndices ??= new Set<number>();
    if (seen.has(at)) throw protocolError("output conflict");
    seen.add(at);
  }
  function observePart(event: JsonObject, kind: "delta" | "done" | "initial", text: unknown) {
    if (typeof text !== "string") throw protocolError("stream frame");
    if (kind === "delta") {
      observedLength += text.length;
      if (observedLength > maxText) throw protocolError("output size");
      // Older streams supply unindexed deltas and a compact completion receipt.
      if (event.item_id === undefined && event.output_index === undefined && event.content_index === undefined) {
        unindexedDelta = (unindexedDelta ?? "") + text;
        return;
      }
    }
    const { item, part } = partAt(event);
    if (kind === "delta") {
      if (part.done !== undefined || item.complete) throw protocolError("output conflict");
      part.delta = (part.delta ?? "") + text;
    } else if (kind === "initial") {
      notePrefix(part, text);
    } else {
      if (part[kind] !== undefined && part[kind] !== text) throw protocolError("output conflict");
      part[kind] = text;
    }
  }

  function finish(raw: unknown, json: boolean) {
    if (!record(raw) || raw.status !== "completed" || raw.error != null || raw.incomplete_details != null ||
        ((json || raw.object !== undefined) && raw.object !== "response")) throw protocolError("completion status");
    if (raw.output !== undefined || json) {
      if (!Array.isArray(raw.output) || !raw.output.length) throw protocolError("assistant output");
      raw.output.forEach((value, i) => observeItem(i, value, true));
      if (items.size !== raw.output.length) throw protocolError("output conflict");
    }
    const answers: string[] = [];
    let hasIndexedDeltas = false;
    let finalAnswer: string | undefined;
    const ids = new Set<string>();
    for (let position = 0; position < items.size; position++) {
      const item = items.get(position);
      if (!item) throw protocolError("output conflict");
      if (item.id && ids.has(item.id)) throw protocolError("output conflict");
      if (item.id) ids.add(item.id);
      if (item.kind === "reasoning") continue;
      // A compact SSE completion can confirm the existing text-delta stream.
      // Without a final item snapshot, require contiguous text deltas for one message.
      let parts = item.completedParts;
      if (!parts && !json && raw.output === undefined && items.size === 1 && position === 0 && !item.kind && item.parts.size) {
        parts = Array.from({ length: item.parts.size }, (_, i) => {
          const value = item.parts.get(i)?.delta;
          if (value === undefined) throw protocolError("assistant output");
          return value;
        });
      }
      if (!parts) throw protocolError("assistant output");
      for (const [i, part] of item.parts) {
        const final = parts[i];
        if (final === undefined || (part.delta !== undefined && part.delta !== final) ||
            (part.done !== undefined && part.done !== final) || (part.initial !== undefined && !final.startsWith(part.initial))) {
          throw protocolError("output conflict");
        }
        if (part.delta !== undefined) hasIndexedDeltas = true;
      }
      if (item.phase === "final_answer") {
        if (finalAnswer !== undefined) throw protocolError("output conflict");
        finalAnswer = parts.join("");
      } else if (item.phase !== "commentary") answers.push(parts.join(""));
    }
    const text = finalAnswer ?? (items.size ? answers.join("") : unindexedDelta);
    if (unindexedDelta !== undefined && (hasIndexedDeltas || unindexedDelta !== text)) throw protocolError("output conflict");
    if (typeof text !== "string" || !text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cs}]/u.test(text)) {
      throw protocolError("assistant output");
    }
    if (text.length > maxText) throw protocolError("output size");
    if (raw.output_text !== undefined && raw.output_text !== text) throw protocolError("output conflict");
    return {
      id: typeof raw.id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/u.test(raw.id) ? raw.id : null,
      model: typeof raw.model === "string" && reviewModelPattern.test(raw.model) ? raw.model : null,
      text: text.trim(), ...measuredUsage(raw.usage),
    };
  }
  return { observeItem, observePart, observeAnnotation, finish };
}

// Keep diagnostics independent of all header values, request IDs and response text.
function responseFormat(response: Response) {
  const header = response.headers.get("content-type");
  switch (header?.split(";")[0].trim().toLowerCase()) {
    case "application/json": return "json";
    case "text/event-stream": return "events";
    case "text/html": case "application/xhtml+xml": return "html";
    case "text/plain": return "plain";
    case "application/octet-stream": return "binary";
    default: return header === null ? "missing" : "other";
  }
}

/** Shared account-plan Responses transport. Metadata describes the completed provider response only. */
export async function requestPlanResponse(
  model: string, instructions: string, input: readonly { role: "user" | "assistant"; content: string }[], token: string, fetcher = fetch,
) {
  const response = await fetcher(origin + "/responses", {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(120_000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ model, store: false, stream: true, instructions, input }),
  });
  const format = responseFormat(response);
  try {
    await checkResponse(response);
    return await parsePlanResponse(response, format, model);
  } catch (error) {
    if (error instanceof ExpertReviewError) {
      Object.assign(error, { responseFormat: format, httpStatus: response.status });
    }
    throw error;
  }
}

async function parsePlanResponse(response: Response, format: ReturnType<typeof responseFormat>, model: string) {
  const evidence = responseEvidence();
  if (format === "html" || format === "other" || response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw protocolError("content type");
  }
  if (format === "json") return evidence.finish(await readJson(response, maxBody), true);
  // For a generic transport label, require stronger evidence than we need
  // for an explicitly labelled stream. Never treat raw text as a reply.
  const generic = format !== "events";
  function finish(raw: unknown) {
    const result = evidence.finish(raw, generic);
    if (generic && (!result.id || result.model !== model)) throw protocolError("completion status");
    return result;
  }
  let receipt: ReturnType<typeof evidence.finish> | undefined;
  let responseId: string | undefined;
  let observedModel: string | undefined;
  let sequence = -1;
  let missingSequence = false;
  let ended = false;
  const interrupted = () => new ExpertReviewError(502, "review_stream_interrupted", "The stream ended before OpenAI confirmed a complete review.");
  function handle(frame: string) {
    const lines = frame.split(/\r\n|\r|\n/).filter(line => {
      if (format !== "plain" || !line.startsWith("id:")) return true;
      // The SSE cursor may accompany data or stand alone. It is never a response ID.
      if (ended || line.includes("\0")) throw protocolError("stream frame");
      return false;
    });
    if (generic && lines.some(line => line && !/^(?:data:|event:|:)/u.test(line))) throw protocolError("stream frame");
    const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).replace(/^ /, "")).join("\n");
    if (generic && !data && lines.some(line => line && !line.startsWith(":"))) throw protocolError("stream frame");
    if (!data) return;
    if (ended) throw protocolError("stream frame");
    if (data === "[DONE]") {
      if (!receipt) throw interrupted();
      if (generic && lines.some(line => line.startsWith("event:"))) throw protocolError("stream frame");
      ended = true;
      return;
    }
    const event: unknown = parseJson(data);
    if (receipt || !record(event) || typeof event.type !== "string") throw protocolError("stream frame");
    const names = lines.filter(line => line.startsWith("event:")).map(line => line.slice(6).trim());
    if (names.some(name => name !== event.type)) throw protocolError("stream frame");
    if (event.sequence_number !== undefined) {
      const next = index(event.sequence_number);
      if (next <= sequence) throw protocolError("stream frame");
      if (sequence < 0 ? next > 1 : next !== sequence + 1) missingSequence = true;
      sequence = next;
    }
    const snapshot = record(event.response) ? event.response : undefined;
    for (const id of [event.response_id, snapshot?.id]) {
      if (typeof id === "string") {
        if (responseId !== undefined && responseId !== id) throw protocolError("output conflict");
        responseId = id;
      }
    }
    if (event.type === "error" || event.type === "response.failed") {
      const error = snapshot?.error ?? event.error;
      throw planError(record(error) ? error.code : event.code)
        ?? new ExpertReviewError(502, "review_stream_failed", "OpenAI reported a failure during the review.");
    }
    if (event.type === "response.incomplete") {
      throw new ExpertReviewError(502, "review_stream_incomplete", "OpenAI marked the review incomplete.");
    }
    if (typeof snapshot?.model === "string") {
      if (observedModel !== undefined && observedModel !== snapshot.model) throw protocolError("output conflict");
      observedModel = snapshot.model;
    }
    switch (event.type) {
      case "response.created": case "response.in_progress": case "response.queued":
        if (!snapshot || (snapshot.object !== undefined && snapshot.object !== "response") ||
            (snapshot.status !== "queued" && snapshot.status !== "in_progress") ||
            snapshot.error != null || snapshot.incomplete_details != null) throw protocolError("completion status");
        if (snapshot.output !== undefined) {
          if (!Array.isArray(snapshot.output)) throw protocolError("assistant output");
          snapshot.output.forEach((item, i) => evidence.observeItem(i, item, false));
        }
        break;
      case "response.output_item.added": case "response.output_item.done":
        evidence.observeItem(index(event.output_index), event.item, event.type === "response.output_item.done");
        break;
      case "response.content_part.added": case "response.content_part.done":
        evidence.observePart(event, event.type === "response.content_part.done" ? "done" : "initial", outputText(event.part));
        break;
      case "response.output_text.delta":
        evidence.observePart(event, "delta", event.delta);
        break;
      case "response.output_text.done":
        evidence.observePart(event, "done", event.text);
        break;
      case "response.output_text.annotation.added":
        evidence.observeAnnotation(event);
        break;
      case "response.reasoning_summary_part.added": case "response.reasoning_summary_part.done":
      case "response.reasoning_summary_text.delta": case "response.reasoning_summary_text.done":
      case "response.reasoning_text.delta": case "response.reasoning_text.done":
        evidence.observeItem(index(event.output_index), { id: event.item_id, type: "reasoning" }, false);
        break;
      case "response.completed":
        if (missingSequence && snapshot?.output === undefined) throw protocolError("stream frame");
        receipt = finish(event.response);
        break;
      default:
        throw protocolError("assistant output");
    }
  }
  // Parse only after the bounded HTTP body closes cleanly. No early return on
  // completion: a trailing error or conflicting event invalidates the receipt.
  let body = "";
  for await (const chunk of readBody(response, maxBody)) body += chunk;
  if (generic) {
    if (body.trimStart().startsWith("{")) return finish(parseJson(body));
    if (!/^(?:event:|data:|:)/mu.test(body)) throw protocolError("content type");
  }
  const frames = body.replace(/\r\n?/g, "\n").split("\n\n");
  const tail = frames.pop();
  for (const frame of frames) handle(frame);
  if (tail?.split("\n").some(line => line && !line.startsWith(":"))) throw protocolError("stream frame");
  if (!receipt) throw interrupted();
  return receipt;
}
