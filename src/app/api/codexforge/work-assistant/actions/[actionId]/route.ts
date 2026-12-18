import {
  WorkNoteActionStoreError,
  updateWorkNoteAction,
} from "@/lib/codexforge/work-assistant/work-note-action-store.server";
import {
  PrivateAlphaHttpError,
  assertPrivateAlphaLoopbackRequest,
  readPrivateAlphaJsonBody,
} from "@/lib/codexforge/private-alpha/private-alpha-http.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = Readonly<{ params: Promise<{ actionId: string }> }>;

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
  return response({ ok: false, error: { code: "local_action_failed", message: "The local action could not be updated." } }, 500);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertPrivateAlphaLoopbackRequest(request, true);
    const body = await readPrivateAlphaJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new WorkNoteActionStoreError(400, "invalid_request", "Enter a valid local action update.");
    }
    const item = body as Record<string, unknown>;
    if (!exactKeys(item, ["text", "owner", "dueDate", "status", "expectedRevision"]) ||
        typeof item.text !== "string" || (item.owner !== null && typeof item.owner !== "string") ||
        (item.dueDate !== null && typeof item.dueDate !== "string") ||
        (item.status !== "open" && item.status !== "done") || !Number.isSafeInteger(item.expectedRevision)) {
      throw new WorkNoteActionStoreError(400, "invalid_request", "Enter a valid local action update.");
    }
    const { actionId } = await context.params;
    const result = updateWorkNoteAction(
      actionId,
      {
        text: item.text,
        owner: item.owner,
        dueDate: item.dueDate,
        status: item.status,
        expectedRevision: item.expectedRevision as number,
      },
      request.headers.get("Idempotency-Key")
    );
    return response({ ok: true, result });
  } catch (error) {
    return errorResponse(error);
  }
}
