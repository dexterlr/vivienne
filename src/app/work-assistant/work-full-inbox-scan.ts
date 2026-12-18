import type { WorkEmailInboxPage, WorkEmailMailbox, WorkEmailMessage } from "@/lib/codexforge/work-email/work-email-types";
import { triageWorkEmailBody, type FullMailPlan } from "@/lib/codexforge/work-assistant/work-email-triage";
import { isVerifiedGmail, restoreCheckedPage, type CheckpointMessage, type GmailCheckpointPage } from "./gmail-scan-checkpoint";

type ScanPlan = FullMailPlan & { scanTruncated?: boolean };
export type ScanMessage = CheckpointMessage;
export type ScanPage = GmailCheckpointPage;
export type BodyUpdate = Partial<ScanPlan> & { id: string; scanFailed: boolean; scanUnavailable: boolean };
type Step = "reading" | "listing" | "waiting" | "paused" | "expired" | "stopped" | "finished";
export type ScanProgress = { phase: Step; loaded: number; checked: number; skipped: number; shortened: number; retryAt?: number; note?: string };
export type ScanChanges = {
  onPage: (mailbox: WorkEmailMailbox, page: WorkEmailInboxPage, requestedCursor?: string) => void;
  onBodies: (mailbox: WorkEmailMailbox, updates: BodyUpdate[]) => void;
  onExpire: (mailbox: WorkEmailMailbox) => void;
};
export class MailScanReadError extends Error {
  constructor(readonly status: number, readonly retryMs = 0, readonly dailyQuota = false) { super("Mailbox read failed"); }
}

export function retryDelayFromHeader(header: string | null, now = Date.now()): number {
  if (!header) return 0;
  const time = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isNaN(time) ? 0 : Math.max(0, Math.min(time, 8.64e15) - now);
}

/** Only the local planning result leaves the read callback, never the original body. */
export function fullInboxReader(path: (params?: Record<string, string>) => string, signal: AbortSignal) {
  async function read<T>(params?: Record<string, string>): Promise<T> {
    const response = await fetch(path(params), { cache: "no-store", signal, redirect: "error" });
    if (!response.ok) {
      const detail = response.status === 429 ? await response.json().catch(() => null) : null;
      throw new MailScanReadError(response.status, retryDelayFromHeader(response.headers.get("Retry-After")), detail?.dailyQuota === true);
    }
    return response.json();
  }
  return {
    async readPage(cursor?: string) {
      const page = await read<WorkEmailInboxPage>(cursor ? { pageToken: cursor } : undefined);
      if (!Array.isArray(page?.messages) || page.messages.some(message =>
        !message?.id || typeof message.id !== "string" || message.id.length > 1024 ||
        typeof message.subject !== "string" || typeof message.from !== "string" || typeof message.date !== "string" ||
        (message.snippet !== undefined && typeof message.snippet !== "string")) ||
        (page.nextPageToken !== undefined && (!page.nextPageToken || typeof page.nextPageToken !== "string" || page.nextPageToken.length > 2048))) {
        throw Error("Unreadable Gmail page.");
      }
      return page;
    },
    async readBody(summary: ScanMessage): Promise<ScanPlan> {
      const { message } = await read<{ message: WorkEmailMessage }>({ id: summary.id });
      signal.throwIfAborted();
      if (message?.id !== summary.id || typeof message.body !== "string") throw Error("Unexpected Gmail message.");
      if (!message.body.trim()) throw new MailScanReadError(422);
      return { ...triageWorkEmailBody(summary, message.body), scanTruncated: message.truncated === true };
    },
  };
}

// A previous scan can finish as another tab disconnects or as the user refreshes.
// Callers also check their session signal before applying these immutable changes.
export function applyFullScanPage<T extends ScanPage>(page: T, mailbox: WorkEmailMailbox, fetched: WorkEmailInboxPage, cursor?: string): T {
  if (page.mailbox.accountId !== mailbox.accountId || page.nextPageToken !== cursor) return page;
  const messages = new Map(page.messages.map(message => [message.id, message]));
  for (const fresh of fetched.messages) {
    // Gmail message IDs identify immutable messages, even when successive pages overlap.
    if (!messages.has(fresh.id)) messages.set(fresh.id, fresh);
  }
  return { ...page, messages: [...messages.values()], nextPageToken: fetched.nextPageToken,
    priorMessages: fetched.nextPageToken ? page.priorMessages : undefined,
    freshTraversalComplete: !fetched.nextPageToken, error: undefined, loading: false };
}

export function applyFullScanBodies<T extends ScanPage>(page: T, mailbox: WorkEmailMailbox, updates: BodyUpdate[]): T {
  if (page.mailbox.accountId !== mailbox.accountId) return page;
  const byId = new Map(updates.map(update => [update.id, update]));
  return { ...page, messages: page.messages.map(message => {
    const update = byId.get(message.id);
    return update ? { ...message, ...update } : message;
  }) };
}

type ScanIO = ScanChanges & {
  readPage: (cursor?: string) => Promise<WorkEmailInboxPage>;
  readBody: (message: ScanMessage) => Promise<ScanPlan>;
  onProgress: (progress: ScanProgress) => void;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
};

/** One outstanding read. Alternate a batch of bodies with one older page. */
export async function runFullInboxScan(initial: ScanPage, io: ScanIO, signal: AbortSignal, initialRetryAt = 0) {
  const { mailbox } = initial;
  if (!isVerifiedGmail(mailbox)) throw Error("Choose a connected Gmail mailbox.");
  const now = io.now ?? Date.now;
  const known = new Set<string>();
  const queue: ScanMessage[] = [];
  let checked = 0, skipped = 0, shortened = 0, position = 0;
  function enqueue(messages: ScanMessage[]) {
    for (const message of messages) {
      if (known.has(message.id)) continue;
      known.add(message.id);
      if (message.localPlan) {
        checked++;
        if (message.scanTruncated) shortened++;
      } else if (message.scanUnavailable) skipped++;
      else queue.push(message);
    }
  }
  enqueue(initial.messages);
  let cursor = initial.nextPageToken, needPage = Boolean(cursor || initial.error || !known.size);
  let note: string | undefined, retryAt = initialRetryAt;
  const seenCursors = new Set<string>();
  let updates: BodyUpdate[] = [];
  function report(phase: Step) {
    io.onProgress({ phase, loaded: known.size, checked, skipped, shortened, retryAt: retryAt || undefined, note });
  }
  function flush() {
    if (updates.length) io.onBodies(mailbox, updates);
    updates = [];
  }
  async function read<T>(step: Step, request: () => Promise<T>): Promise<T> {
    for (let failures = 0; ; failures++) {
      while (retryAt > now()) {
        signal.throwIfAborted();
        flush();
        report("waiting");
        await io.sleep(Math.min(retryAt - now(), 2_000_000_000), signal);
      }
      retryAt = 0;
      signal.throwIfAborted();
      report(step);
      try { return await request(); }
      catch (error) {
        signal.throwIfAborted();
        const failure = error instanceof MailScanReadError ? error : undefined;
        if (step === "listing" && cursor && failure?.status === 400) {
          note = "This Gmail page expired. Refresh the inbox to check older mail.";
        }
        const retryable = failure && (failure.status === 429 || failure.status === 408 || failure.status >= 500);
        if (!retryable) throw error;
        retryAt = now() + Math.max(failure.retryMs, 2000 * 2 ** failures);
        if (failure.dailyQuota || failures >= 4) throw error;
      }
    }
  }
  try {
    while (position < queue.length || needPage) {
      signal.throwIfAborted();
      const end = Math.min(position + 12, queue.length);
      while (position < end) {
        const message = queue[position++];
        try {
          const plan = await read("reading", () => io.readBody(message));
          signal.throwIfAborted();
          updates.push({ id: message.id, ...plan, scanFailed: false, scanUnavailable: false });
          checked++;
          if (plan.scanTruncated) shortened++;
        } catch (error) {
          if (!(error instanceof MailScanReadError) || ![404, 410, 413, 422].includes(error.status)) throw error;
          updates.push({ id: message.id, scanFailed: true, scanUnavailable: true });
          skipped++;
        }
      }
      flush();
      if (needPage) {
        const result = await read("listing", () => io.readPage(cursor));
        signal.throwIfAborted();
        const fetched = restoreCheckedPage(initial, result);
        if (cursor) seenCursors.add(cursor);
        if (fetched.nextPageToken && seenCursors.has(fetched.nextPageToken)) {
          note = "Gmail repeated a page. Refresh this mailbox to check for older mail.";
          report("stopped");
          return;
        }
        io.onPage(mailbox, fetched, cursor);
        enqueue(fetched.messages);
        cursor = fetched.nextPageToken;
        needPage = Boolean(cursor);
      }
    }
    report("finished");
  } catch (error) {
    if (signal.aborted) report("paused");
    else if (error instanceof MailScanReadError && (error.status === 401 || error.status === 409)) {
      updates = [];
      report("expired");
      io.onExpire(mailbox);
    } else {
      note ??= error instanceof MailScanReadError && error.dailyQuota ? "Gmail reached its daily quota. Resume after it resets."
        : "The mailbox read stopped. Resume to try the remaining mail.";
      report("stopped");
    }
  } finally { flush(); }
}
