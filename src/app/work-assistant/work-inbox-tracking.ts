import type { WorkEmailMailbox, WorkEmailSummary } from "@/lib/codexforge/work-email/work-email-types";
import { reviewSavedPlan, triageWorkEmail, type WorkEmailBucket, type WorkEmailTriage } from "@/lib/codexforge/work-assistant/work-email-triage";
import { isWorkNoteActionDate } from "@/lib/codexforge/work-assistant/work-note-actions";

export const bucketLabels = {
  reply: "Reply needed", waiting: "Waiting on others", task: "To do",
  updates: "Updates", low: "Low priority", done: "Done",
} satisfies Record<WorkEmailBucket | "done", string>;
export type TrackingStatus = keyof typeof bucketLabels;
export type MailFilter = TrackingStatus | "inbox" | "all";
export type TrackedMessage = {
  key: string;
  sourceKey: string;
  actionTitle?: string;
  actionOccurrence?: number;
  message: WorkEmailSummary;
  mailbox: WorkEmailMailbox;
  status: TrackingStatus;
  followUp: string | null;
  time: string | null;
  summary: string;
  reason: string;
  dateEvidence: string | null;
  saved: boolean;
};
type SavedTracking = {
  accountId: string; message: WorkEmailSummary; status: TrackingStatus; followUp: string | null;
  time?: string | null;
  actionTitle?: string; actionOccurrence?: number;
};
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const trackingPrefix = "jarvis.work-inbox.v1.";
export function messageKey(accountId: string, id: string) {
  return encodeURIComponent(accountId) + ":" + encodeURIComponent(id);
}

function actionKey(sourceKey: string, title: string, occurrence: number) {
  return sourceKey + ":action:" + JSON.stringify([title, occurrence]);
}

export function saveTracking(item: TrackedMessage, status: TrackingStatus, followUp: string | null, time: string | null) {
  if (followUp !== null && !isWorkNoteActionDate(followUp)) throw new Error("Choose a valid follow-up date.");
  if (time !== null && (!followUp || !clockTime.test(time))) throw new Error("Choose a date and a valid follow-up time.");
  const { id, subject, from, date } = item.message;
  const saved: SavedTracking = { accountId: item.mailbox.accountId, message: { id, subject, from, date }, status, followUp, time,
    ...(item.actionTitle !== undefined && { actionTitle: item.actionTitle, actionOccurrence: item.actionOccurrence }) };
  localStorage.setItem(trackingPrefix + item.key, JSON.stringify(saved));
}

export function readTracking(): SavedTracking[] {
  const saved: SavedTracking[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(trackingPrefix)) continue;
    try {
      const record = JSON.parse(localStorage.getItem(key) ?? "null") as SavedTracking | null;
      if (!record || typeof record.accountId !== "string" || !Object.hasOwn(bucketLabels, record.status)) continue;
      if (record.followUp !== null && !isWorkNoteActionDate(record.followUp)) continue;
      if (record.time != null && (typeof record.time !== "string" || !clockTime.test(record.time) || !record.followUp)) continue;
      const m = record.message;
      if (!m || [m.id, m.subject, m.from, m.date].some(field => typeof field !== "string")) continue;
      let expected = messageKey(record.accountId, m.id);
      if (record.actionTitle !== undefined || record.actionOccurrence !== undefined) {
        if (typeof record.actionTitle !== "string" || !record.actionTitle || record.actionTitle.length > 512 ||
            !Number.isSafeInteger(record.actionOccurrence) || record.actionOccurrence! < 0) continue;
        expected = actionKey(expected, record.actionTitle, record.actionOccurrence!);
      }
      if (key === trackingPrefix + expected) saved.push(record);
    } catch { /* A malformed local record does not prevent reading other follow-ups. */ }
  }
  return saved;
}

type PlannerSummary = WorkEmailSummary & { localPlan?: WorkEmailTriage; localPlanItems?: WorkEmailTriage[] };

// Re-evaluate saved suggestions without changing the checkpoint. Scans keep
// prior objects immutable, so only the changed rows need to be parsed again.
const reviewed = new WeakMap<PlannerSummary, Map<WorkEmailTriage, WorkEmailTriage>>();
function review(message: PlannerSummary, plan: WorkEmailTriage) {
  let plans = reviewed.get(message);
  if (!plans) { plans = new Map(); reviewed.set(message, plans); }
  const result = plans.get(plan) ?? reviewSavedPlan(message, plan);
  plans.set(plan, result);
  return result;
}

function followUpItems(mailbox: WorkEmailMailbox, message: PlannerSummary, records: SavedTracking[]): TrackedMessage[] {
  const sourceKey = messageKey(mailbox.accountId, message.id);
  const base = message.localPlan ?? triageWorkEmail(message);
  const manual = records.find(record => record.actionTitle === undefined);
  const savedActions = new Map<string, SavedTracking>();
  for (const record of records) {
    if (record.actionTitle !== undefined) savedActions.set(actionKey(sourceKey, record.actionTitle, record.actionOccurrence!), record);
  }
  const items: TrackedMessage[] = [];
  function append(key: string, suggestion: WorkEmailTriage, record?: SavedTracking, actionTitle?: string, actionOccurrence?: number) {
    if (!record && (message.localPlan || message.localPlanItems)) suggestion = review(message, suggestion);
    items.push({ key, sourceKey, actionTitle, actionOccurrence, mailbox, message,
      status: record?.status ?? suggestion.bucket, followUp: record ? record.followUp : suggestion.calendarDate,
      time: record ? record.time ?? null : suggestion.calendarTime ?? null,
      summary: actionTitle ?? suggestion.summary, reason: suggestion.reason,
      dateEvidence: suggestion.dateEvidence, saved: Boolean(record) });
  }

  if (!manual && message.localPlanItems && message.localPlanItems.length > 1) {
    const occurrences = new Map<string, number>();
    for (const suggestion of message.localPlanItems) {
      const title = suggestion.summary;
      const occurrence = occurrences.get(title) ?? 0;
      occurrences.set(title, occurrence + 1);
      const key = actionKey(sourceKey, title, occurrence);
      append(key, suggestion, savedActions.get(key), title, occurrence);
      savedActions.delete(key);
    }
  } else if (manual || savedActions.size === 0) {
    // A whole-message decision still owns its original date and status after a more detailed scan.
    append(sourceKey, base, manual);
  }
  // Explicitly tracked actions can reopen even when the body has not been read again.
  for (const [key, record] of savedActions) append(key, base, record, record.actionTitle, record.actionOccurrence);
  return items;
}

export function plannerMessages(pages: { mailbox: WorkEmailMailbox; messages: PlannerSummary[] }[], saved: SavedTracking[]) {
  const items: TrackedMessage[] = [];
  for (const { mailbox, messages } of pages) {
    const tracked = new Map<string, SavedTracking[]>();
    const combined = new Map<string, PlannerSummary>();
    for (const record of saved) {
      if (record.accountId !== mailbox.accountId) continue;
      const id = record.message.id;
      const existing = tracked.get(id);
      if (existing) existing.push(record);
      else tracked.set(id, [record]);
      combined.set(id, record.message);
    }
    for (const message of messages) combined.set(message.id, message);
    for (const message of combined.values()) {
      for (const item of followUpItems(mailbox, message, tracked.get(message.id) ?? [])) items.push(item);
    }
  }
  return items.sort((a, b) => (Date.parse(b.message.date) || 0) - (Date.parse(a.message.date) || 0) || a.sourceKey.localeCompare(b.sourceKey));
}

export function localDay(date: Date) {
  return [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function localTime(date: Date) {
  return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
}

export type MailEvent = { day: string; time: string | null; type: "Received" | "Follow-up" | "Date in email"; item: TrackedMessage };
export function mailEvents(items: TrackedMessage[]): MailEvent[] {
  const events: MailEvent[] = [];
  const receivedSources = new Set<string>();
  for (const item of items) {
    if (!receivedSources.has(item.sourceKey)) {
      receivedSources.add(item.sourceKey);
      const received = new Date(item.message.date);
      const dateOnly = isWorkNoteActionDate(item.message.date);
      const day = dateOnly ? item.message.date : Number.isFinite(received.getTime()) ? localDay(received) : "";
      events.push({ day, time: day && !dateOnly ? localTime(received) : null, type: "Received", item });
    }
    if (item.followUp && item.status !== "done") {
      events.push({ day: item.followUp, time: item.time, type: item.saved ? "Follow-up" : "Date in email", item });
    }
  }
  return events.sort((a, b) => b.day.localeCompare(a.day));
}
