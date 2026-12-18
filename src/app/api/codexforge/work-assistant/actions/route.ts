import { createHash } from "node:crypto";
import { getJarvisChatRuntimeService } from "@/lib/codexforge/jarvis-chat/jarvis-chat-runtime.server";
import {
  PrivateAlphaHttpError,
  assertPrivateAlphaLoopbackRequest,
  readPrivateAlphaJsonBody,
} from "@/lib/codexforge/private-alpha/private-alpha-http.server";
import {
  extractSavedWorkNote,
  splitSavedWorkNoteSentences,
  type WorkNoteActionSource,
  type WorkNoteActionSourceSelector,
} from "@/lib/codexforge/work-assistant/work-note-actions";
import {
  WorkNoteActionStoreError,
  createWorkNoteAction,
  listWorkNoteActions,
} from "@/lib/codexforge/work-assistant/work-note-action-store.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID24 = /^[a-f0-9]{24}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
  });
}

function errorResponse(error: unknown): Response {
  if (error instanceof WorkNoteActionStoreError) {
    return response({ ok: false, error: { code: error.code, message: error.message } }, error.status);
  }
  if (error instanceof PrivateAlphaHttpError) {
    return response({ ok: false, error: { code: "local_request_denied", message: error.message } }, error.status);
  }
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  if (Number.isInteger(candidate?.status) && typeof candidate.code === "string" && typeof candidate.message === "string") {
    return response({ ok: false, error: { code: candidate.code, message: candidate.message.slice(0, 240) } }, candidate.status as number);
  }
  return response({ ok: false, error: { code: "local_action_failed", message: "The local action could not be saved." } }, 500);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function readSelector(value: unknown): WorkNoteActionSourceSelector {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WorkNoteActionStoreError(400, "invalid_source", "Choose a sentence from a saved Work Assistant note.");
  }
  const source = value as Record<string, unknown>;
  if (!exactKeys(source, ["conversationId", "turnId", "messageId", "messageTextDigest", "sentenceOrdinal"]) ||
      typeof source.conversationId !== "string" || !ID24.test(source.conversationId) ||
      typeof source.turnId !== "string" || !ID24.test(source.turnId) ||
      typeof source.messageId !== "string" || !ID24.test(source.messageId) ||
      typeof source.messageTextDigest !== "string" || !DIGEST.test(source.messageTextDigest) ||
      !Number.isSafeInteger(source.sentenceOrdinal) || (source.sentenceOrdinal as number) < 0) {
    throw new WorkNoteActionStoreError(400, "invalid_source", "Choose a sentence from a saved Work Assistant note.");
  }
  return source as WorkNoteActionSourceSelector;
}

async function verifiedSource(selector: WorkNoteActionSourceSelector): Promise<WorkNoteActionSource> {
  const conversation = await getJarvisChatRuntimeService().getConversation(selector.conversationId);
  const turn = conversation.turns.find((entry) => entry.turnId === selector.turnId);
  if (!turn || turn.userMessage.messageId !== selector.messageId || turn.userMessage.textDigest !== selector.messageTextDigest) {
    throw new WorkNoteActionStoreError(409, "source_changed", "The saved note no longer matches the selected sentence. Reopen the note and select it again.");
  }
  const note = extractSavedWorkNote(turn.userMessage.text);
  const sentence = note ? splitSavedWorkNoteSentences(note)[selector.sentenceOrdinal] : undefined;
  if (!sentence) {
    throw new WorkNoteActionStoreError(400, "not_a_saved_note", "Choose a sentence from a saved Work Assistant note.");
  }
  return {
    ...selector,
    sentenceId: sentence.sentenceId,
    sentenceStart: sentence.start,
    sentenceEnd: sentence.end,
    sentenceText: sentence.text,
    sentenceDigest: createHash("sha256").update(sentence.text, "utf8").digest("hex"),
  };
}

export async function GET(request: Request) {
  try {
    assertPrivateAlphaLoopbackRequest(request);
    const conversationId = new URL(request.url).searchParams.get("conversation") ?? "";
    return response({ ok: true, result: listWorkNoteActions(conversationId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertPrivateAlphaLoopbackRequest(request, true);
    const body = await readPrivateAlphaJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new WorkNoteActionStoreError(400, "invalid_request", "Enter a valid local action.");
    }
    const item = body as Record<string, unknown>;
    if (!exactKeys(item, ["source", "text", "owner", "dueDate"]) || typeof item.text !== "string" ||
        (item.owner !== null && typeof item.owner !== "string") ||
        (item.dueDate !== null && typeof item.dueDate !== "string")) {
      throw new WorkNoteActionStoreError(400, "invalid_request", "Enter a valid local action.");
    }
    const source = await verifiedSource(readSelector(item.source));
    const result = createWorkNoteAction(
      { source, text: item.text, owner: item.owner, dueDate: item.dueDate },
      request.headers.get("Idempotency-Key")
    );
    return response({ ok: true, result }, result.replayed ? 200 : 201);
  } catch (error) {
    return errorResponse(error);
  }
}
