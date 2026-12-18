import { isGmailThreadId, type WorkEmailInboxPage, type WorkEmailMailbox, type WorkEmailSummary } from "@/lib/codexforge/work-email/work-email-types";
import type { FullMailPlan, WorkEmailTriage } from "@/lib/codexforge/work-assistant/work-email-triage";

export type CheckpointMessage = WorkEmailSummary & Partial<FullMailPlan> & {
  scanTruncated?: boolean; scanUnavailable?: boolean; scanFailed?: boolean;
};
export type GmailCheckpointPage = {
  mailbox: WorkEmailMailbox; messages: CheckpointMessage[]; loading: boolean; error?: string; nextPageToken?: string;
  checkpointReady?: boolean; freshTraversalComplete?: boolean; checkpointError?: boolean; checkpointUnchanged?: boolean;
  checkpointInfo?: CheckpointInfo | null; headIds?: string[];
  priorMessages?: ReadonlyMap<string, CheckpointMessage>;
};
export type CheckpointInfo = {
  accountId: string; epoch: string; revision: number; updatedAt: number; count: number; scanned: number;
  headIds: string[]; nextPageToken?: string; complete: boolean; traversal?: number;
};
export type GmailCheckpoint = { info: CheckpointInfo; messages: CheckpointMessage[]; older?: CheckpointMessage[] };
type StoredRow = { accountId: string; message: CheckpointMessage; position: number; traversal?: number };
const boxes = "mailboxes", rows = "messages";
const validBuckets = new Set(["reply", "task", "waiting", "updates", "low"]);

export function isVerifiedGmail(mailbox: WorkEmailMailbox) {
  return mailbox.provider === "gmail" && /^[a-f0-9]{64}$/.test(mailbox.accountId);
}

function safePlan(input?: WorkEmailTriage): WorkEmailTriage | undefined {
  if (!input || !validBuckets.has(input.bucket) || typeof input.summary !== "string" || typeof input.reason !== "string") return;
  return { bucket: input.bucket, summary: input.summary.slice(0, 520), reason: input.reason.slice(0, 220),
    calendarDate: typeof input.calendarDate === "string" && /^\d{4}-\d\d-\d\d$/.test(input.calendarDate) ? input.calendarDate : null,
    calendarTime: typeof input.calendarTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.calendarTime) ? input.calendarTime : null,
    dateEvidence: typeof input.dateEvidence === "string" ? input.dateEvidence.slice(0, 100) : null };
}

function safeMessage(input: CheckpointMessage): CheckpointMessage {
  if (!input || typeof input.id !== "string" || !/^[a-zA-Z0-9+_=/\-]{1,1024}$/.test(input.id) ||
    typeof input.date !== "string" || typeof input.from !== "string" || typeof input.subject !== "string") throw Error("Invalid mail summary.");
  const localPlan = safePlan(input.localPlan);
  const items = localPlan && Array.isArray(input.localPlanItems) ? input.localPlanItems.map(safePlan).filter(item => item !== undefined) : [];
  return { id: input.id, subject: input.subject.slice(0, 500), from: input.from.slice(0, 500), date: input.date.slice(0, 100),
    ...(isGmailThreadId(input.threadId) && { threadId: input.threadId }),
    ...(typeof input.snippet === "string" && { snippet: input.snippet.slice(0, 600) }), ...(localPlan && { localPlan }),
    ...(localPlan && input.scanTruncated === true && { scanTruncated: true }),
    ...(!localPlan && input.scanUnavailable === true && { scanUnavailable: true, scanFailed: true }),
    ...(items.length > 1 && { localPlanItems: items }) };
}

export function mergeCheckedMail(fresh: CheckpointMessage, previous?: CheckpointMessage): CheckpointMessage {
  if (fresh.localPlan || !previous || fresh.id !== previous.id || fresh.subject !== previous.subject ||
    fresh.from !== previous.from || fresh.date !== previous.date || fresh.snippet !== previous.snippet) return fresh;
  // The plan belongs to the matching message. Older previews may lack thread metadata.
  if (fresh.threadId === undefined && isGmailThreadId(previous.threadId)) fresh = { ...fresh, threadId: previous.threadId };
  if (previous.scanUnavailable) return { ...fresh, scanUnavailable: true, scanFailed: true };
  if (!previous.localPlan) return fresh;
  return { ...fresh, localPlan: previous.localPlan, ...(previous.localPlanItems && { localPlanItems: previous.localPlanItems }),
    ...(previous.scanTruncated && { scanTruncated: true }) };
}

function sameHead(a: string[], b: string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function restoreCheckedPage(initial: GmailCheckpointPage, fetched: WorkEmailInboxPage): WorkEmailInboxPage {
  const prior = initial.priorMessages;
  if (!prior || !isVerifiedGmail(initial.mailbox) || initial.mailbox.accountId !== initial.checkpointInfo?.accountId) return fetched;
  return { ...fetched, messages: fetched.messages.map(message => mergeCheckedMail(message, prior.get(message.id))) };
}

/** Called only after a successful live read. Never resume an old cursor across an inbox change. */
export function restoreGmailHead(mailbox: WorkEmailMailbox, fresh: WorkEmailInboxPage,
  saved: GmailCheckpoint | null, restart = false): GmailCheckpointPage {
  if (!isVerifiedGmail(mailbox) || (saved && saved.info.accountId !== mailbox.accountId)) throw Error("The Gmail account changed.");
  const headIds = fresh.messages.map(message => message.id);
  const page: GmailCheckpointPage = { ...fresh, mailbox, loading: false, headIds,
    freshTraversalComplete: !fresh.nextPageToken, checkpointReady: true, checkpointInfo: saved?.info ?? null };
  if (!saved) return page;
  const { info, messages, older = [] } = saved;
  const same = sameHead(info.headIds, headIds) && messages.length === info.count &&
    headIds.every((id, index) => messages[index]?.id === id);
  const resume = !restart && fresh.nextPageToken && headIds.length && same &&
    ((info.complete && info.count > headIds.length) || info.nextPageToken);
  const previous = new Map([...older, ...messages].map(message => [message.id, message]));
  page.messages = fresh.messages.map(message => mergeCheckedMail(message, previous.get(message.id)));
  if (resume) {
    page.messages = page.messages.concat(messages.slice(headIds.length));
    page.nextPageToken = info.nextPageToken;
    page.freshTraversalComplete = info.complete;
  }
  if (!page.freshTraversalComplete && (!resume || older.length)) page.priorMessages = previous;
  page.checkpointUnchanged = same && page.messages.length === info.count && page.nextPageToken === info.nextPageToken &&
    page.freshTraversalComplete === info.complete && fresh.messages.every((item, index) => {
      const previous = messages[index];
      return item.from === previous.from && item.subject === previous.subject && item.date === previous.date &&
        item.snippet === previous.snippet && page.messages[index].threadId === previous.threadId;
    });
  return page;
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
async function transaction<T>(mailbox: WorkEmailMailbox, mode: IDBTransactionMode, action: (tx: IDBTransaction) => Promise<T>) {
  if (!isVerifiedGmail(mailbox)) throw Error("Choose a connected Gmail mailbox first.");
  const request = indexedDB.open("jarvis.work.inbox-checkpoints", 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore(boxes, { keyPath: "accountId" });
    db.createObjectStore(rows, { keyPath: ["accountId", "message.id"] }).createIndex("byMailbox", "accountId");
  };
  const db = await result(request);
  try {
    const tx = db.transaction([boxes, rows], mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? Error("Local save interrupted."));
    });
    try {
      const value = await action(tx);
      await done;
      return value;
    } catch (error) {
      try { tx.abort(); } catch { /* Already finished. */ }
      await done.catch(() => {});
      throw error;
    }
  } finally { db.close(); }
}

export async function gmailCheckpointInfo(mailbox: WorkEmailMailbox): Promise<CheckpointInfo | null> {
  return transaction(mailbox, "readonly", async tx => (await result(tx.objectStore(boxes).get(mailbox.accountId))) ?? null);
}

export async function readGmailCheckpoint(mailbox: WorkEmailMailbox): Promise<GmailCheckpoint | null> {
  return transaction(mailbox, "readonly", async tx => {
    const info = await result<CheckpointInfo | undefined>(tx.objectStore(boxes).get(mailbox.accountId));
    if (!info) return null;
    const saved = await result<StoredRow[]>(tx.objectStore(rows).index("byMailbox").getAll(mailbox.accountId));
    const messages: CheckpointMessage[] = [], older: CheckpointMessage[] = [];
    for (const row of saved.sort((a, b) => a.position - b.position)) {
      // Rows from a previous traversal are a cache only. Their membership in the current inbox is unknown.
      const active = (row.traversal ?? 0) === (info.traversal ?? 0);
      (active ? messages : older).push(safeMessage(row.message));
    }
    return { info, messages, ...(older.length && { older }) };
  });
}

/** Initial explicit save or compare-and-swap update. Removing an opt-in invalidates old writers. */
export async function saveGmailCheckpoint(page: GmailCheckpointPage, previous: CheckpointInfo | null,
  changed?: ReadonlySet<string>): Promise<CheckpointInfo> {
  const accountId = page.mailbox.accountId;
  return transaction(page.mailbox, "readwrite", async tx => {
    const store = tx.objectStore(boxes), messages = tx.objectStore(rows);
    const current = await result<CheckpointInfo | undefined>(store.get(accountId));
    if ((previous && previous.accountId !== accountId) || (current?.epoch ?? null) !== (previous?.epoch ?? null) ||
        current?.revision !== previous?.revision) {
      throw Error("The saved copy changed in another tab. Refresh the inbox to load it.");
    }
    const headIds = page.headIds ?? page.messages.slice(0, 10).map(message => message.id);
    const restarted = current && (!sameHead(current.headIds, headIds) || page.messages.length < current.count);
    const traversal = (current?.traversal ?? 0) + (restarted ? 1 : 0);
    const ids = new Set<string>();
    let scanned = 0;
    page.messages.forEach((input, position) => {
      if (ids.has(input.id)) return;
      ids.add(input.id);
      if (input.localPlan) scanned++;
      if (restarted || !changed || changed.has(input.id)) messages.put({ accountId, message: safeMessage(input), position, traversal });
    });
    if (page.freshTraversalComplete) {
      const keys = await result(messages.index("byMailbox").getAllKeys(accountId));
      for (const key of keys) if (Array.isArray(key) && !ids.has(String(key[1]))) messages.delete(key);
    }
    const nextPageToken = page.nextPageToken && page.nextPageToken.length <= 2048 ? page.nextPageToken : undefined;
    const info: CheckpointInfo = { accountId, epoch: current?.epoch ?? crypto.randomUUID(), revision: (current?.revision ?? 0) + 1,
      updatedAt: Date.now(), count: ids.size, scanned, headIds, traversal,
      nextPageToken, complete: !nextPageToken && !page.error && !page.loading && Boolean(page.freshTraversalComplete) };
    store.put(info);
    return info;
  });
}

export async function removeGmailCheckpoint(mailbox: WorkEmailMailbox, expected: CheckpointInfo) {
  return transaction(mailbox, "readwrite", async tx => {
    const prefs = tx.objectStore(boxes), messages = tx.objectStore(rows);
    const current = await result<CheckpointInfo | undefined>(prefs.get(mailbox.accountId));
    if (!current) return;
    if (current.epoch !== expected.epoch) throw Error("The saved copy changed. Refresh before removing it.");
    const keys = await result(messages.index("byMailbox").getAllKeys(mailbox.accountId));
    for (const key of keys) messages.delete(key);
    prefs.delete(mailbox.accountId);
  });
}
