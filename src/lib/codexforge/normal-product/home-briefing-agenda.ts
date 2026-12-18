import { bucketLabels, localDay, localTime, messageKey, trackingPrefix } from "@/app/work-assistant/work-inbox-tracking";
import { isWorkNoteActionDate } from "../work-assistant/work-note-actions";
import { isWorkEmailProvider } from "../work-email/work-email-types";

type Slot = { day: string; time: string | null };
export type SavedAgenda = { slots: Slot[]; partial: boolean };

export function briefingMailboxIds(status: unknown): string[] {
  if (!status || typeof status !== "object" || !("mailboxes" in status) || !Array.isArray(status.mailboxes)) {
    throw new Error("Mailbox scope unavailable");
  }
  return status.mailboxes.map(box => {
    if (!box || !isWorkEmailProvider(box.provider) || typeof box.accountId !== "string" || !/^[a-f0-9]{64}$/.test(box.accountId)) {
      throw new Error("Invalid mailbox scope");
    }
    return box.accountId as string;
  });
}

// Keep only dates and times. Select the connected account before reading any value.
export function savedBriefingAgenda(storage: Storage, accountIds: string[]): SavedAgenda {
  const allowed = new Set(accountIds);
  const slots: Slot[] = [];
  let partial = false;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(trackingPrefix)) continue;
    const accountId = key.slice(trackingPrefix.length).split(":", 1)[0];
    if (!allowed.has(accountId)) continue;
    const value = storage.getItem(key);
    try {
      const item = JSON.parse(value ?? "null");
      if (item?.accountId !== accountId || typeof item.message?.id !== "string" ||
          !Object.hasOwn(bucketLabels, item.status)) throw new Error();
      let expectedKey = trackingPrefix + messageKey(accountId, item.message.id);
      if (item.actionTitle !== undefined || item.actionOccurrence !== undefined) {
        if (typeof item.actionTitle !== "string" || !item.actionTitle || item.actionTitle.length > 512 ||
            !Number.isSafeInteger(item.actionOccurrence) || item.actionOccurrence < 0) throw new Error();
        expectedKey += ":action:" + JSON.stringify([item.actionTitle, item.actionOccurrence]);
      }
      if (key !== expectedKey || (item.followUp !== null && !isWorkNoteActionDate(item.followUp)) ||
          (item.time != null && (typeof item.time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.time) || !item.followUp))) throw new Error();
      if (item.status !== "done" && item.followUp) slots.push({ day: item.followUp, time: item.time ?? null });
    } catch {
      partial = true;
    }
  }
  return { slots, partial };
}

export function agendaCounts(slots: Slot[], now: Date) {
  const today = localDay(now), clock = localTime(now);
  let overdue = 0, dueToday = 0;
  let next: Slot | undefined;
  for (const slot of slots) {
    if (slot.day < today || (slot.day === today && slot.time && slot.time < clock)) overdue++;
    else {
      if (slot.day === today) dueToday++;
      if (!next || slot.day < next.day || (slot.day === next.day && (slot.time ?? "24:00") < (next.time ?? "24:00"))) next = slot;
    }
  }
  return { overdue, dueToday, next };
}
