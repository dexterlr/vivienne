import {
  isWorkNoteAction,
  type WorkNoteAction,
  type WorkNoteActionMutationResult,
  type WorkNoteActionSourceSelector,
  type WorkNoteActionStatus,
} from "./work-note-actions";

const API_BASE = "/api/codexforge/work-assistant/actions";

export class WorkNoteActionApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message.slice(0, 240));
    this.name = "WorkNoteActionApiError";
  }
}

export function buildWorkNoteActionIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function readResponse(response: Response): Promise<unknown> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new WorkNoteActionApiError(response.status || 502, "invalid_response", "Local action storage returned an unreadable response.");
  }
  if (!response.ok) {
    const error = body && typeof body === "object" && !Array.isArray(body)
      ? (body as { error?: { code?: unknown; message?: unknown } }).error
      : undefined;
    throw new WorkNoteActionApiError(
      response.status,
      typeof error?.code === "string" ? error.code : "request_failed",
      typeof error?.message === "string" ? error.message : "The local action could not be saved."
    );
  }
  return body;
}

function readActions(body: unknown): readonly WorkNoteAction[] {
  const result = body && typeof body === "object" && !Array.isArray(body)
    ? (body as { result?: unknown }).result
    : undefined;
  if (!Array.isArray(result) || !result.every(isWorkNoteAction)) {
    throw new WorkNoteActionApiError(502, "invalid_response", "Local action storage returned invalid action data.");
  }
  return result;
}

function readMutation(body: unknown): WorkNoteActionMutationResult {
  const result = body && typeof body === "object" && !Array.isArray(body)
    ? (body as { result?: unknown }).result
    : undefined;
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new WorkNoteActionApiError(502, "invalid_response", "Local action storage returned invalid save data.");
  }
  const mutation = result as Partial<WorkNoteActionMutationResult>;
  if (!isWorkNoteAction(mutation.action) || typeof mutation.replayed !== "boolean") {
    throw new WorkNoteActionApiError(502, "invalid_response", "Local action storage returned invalid save data.");
  }
  return { action: mutation.action, replayed: mutation.replayed };
}

export async function listSavedWorkNoteActions(conversationId: string): Promise<readonly WorkNoteAction[]> {
  const response = await fetch(`${API_BASE}?conversation=${encodeURIComponent(conversationId)}`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  return readActions(await readResponse(response));
}

export async function createSavedWorkNoteAction(
  input: Readonly<{
    source: WorkNoteActionSourceSelector;
    text: string;
    owner: string | null;
    dueDate: string | null;
  }>,
  idempotencyKey: string
): Promise<WorkNoteActionMutationResult> {
  const response = await fetch(API_BASE, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(input),
  });
  return readMutation(await readResponse(response));
}

export async function updateSavedWorkNoteAction(
  actionId: string,
  input: Readonly<{
    text: string;
    owner: string | null;
    dueDate: string | null;
    status: WorkNoteActionStatus;
    expectedRevision: number;
  }>,
  idempotencyKey: string
): Promise<WorkNoteActionMutationResult> {
  const response = await fetch(`${API_BASE}/${encodeURIComponent(actionId)}`, {
    method: "PATCH",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(input),
  });
  return readMutation(await readResponse(response));
}
