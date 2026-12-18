import { localDay, localTime, type MailFilter, type TrackedMessage } from "./work-inbox-tracking";
import { isResolvedSuggestion } from "@/lib/codexforge/work-assistant/work-email-triage";

const groupNames = ["Today", "Upcoming", "Overdue", "Unscheduled actions", "Past dates", "Updates", "Done", "Low priority"] as const;
export type GroupName = typeof groupNames[number];
const actionStatuses = new Set<TrackedMessage["status"]>(["reply", "task", "waiting"]);

export function pastAgendaDate(item: TrackedMessage, today: string, time: string) {
  return Boolean(item.followUp && (item.followUp < today || (item.followUp === today && item.time && item.time < time)));
}

// A dated meeting can share an email with an unrelated request. Only call the
// request overdue when the sender ties a deadline to that date.
function hasDeadlineEvidence(item: TrackedMessage) {
  if (!item.dateEvidence) return false;
  const date = item.dateEvidence.toLowerCase();
  const passages = item.actionTitle ? [item.actionTitle] : [item.message.subject, item.message.snippet ?? "", item.summary];
  const deadlineCue = /\b(?:by|before|deadline|due)(?:\s+(?:date|is|on|the|at|by))*\s*[:–—-]?\s*(?:(?:\d{1,2}(?::\d\d)?\s*(?:am|pm)?)\s+on\s+)?$/iu;
  return passages.some(passage => {
    const parts = passage.toLowerCase().split(date);
    return parts.slice(0, -1).some(prefix => deadlineCue.test(prefix));
  });
}

export function agendaGroups(items: TrackedMessage[], now: Date, filter: MailFilter) {
  const today = localDay(now);
  const time = localTime(now);
  const groups = new Map<GroupName, TrackedMessage[]>(groupNames.map(name => [name, []]));
  for (const item of items) {
    if (item.status === "done" || item.status === "low") {
      if (filter === item.status || filter === "all") groups.get(item.status === "done" ? "Done" : "Low priority")!.push(item);
      continue;
    }
    const action = actionStatuses.has(item.status);
    let group: GroupName;
    if (!item.followUp) {
      if (!action && filter !== "updates" && filter !== "all") continue;
      group = action ? "Unscheduled actions" : "Updates";
    } else if (pastAgendaDate(item, today, time)) {
      group = item.saved || (action && hasDeadlineEvidence(item)) ? "Overdue" : "Past dates";
    } else {
      group = item.followUp === today ? "Today" : "Upcoming";
    }
    groups.get(group)!.push(item);
  }
  for (const [name, rows] of groups) {
    if (name === "Unscheduled actions" || name === "Updates" || name === "Done" || name === "Low priority") continue;
    rows.sort((a, b) => {
      const byDay = a.followUp!.localeCompare(b.followUp!);
      const byTime = (a.time ?? "24:00").localeCompare(b.time ?? "24:00");
      return (name === "Past dates" || name === "Overdue" ? -byDay : byDay) || byTime || a.message.subject.localeCompare(b.message.subject) || a.key.localeCompare(b.key);
    });
  }
  return groups;
}

const priorityLimit = 5;

export function dailyPriorities(groups: ReturnType<typeof agendaGroups>, now: Date) {
  const horizon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3, 12);
  const lastDay = localDay(horizon);
  const openRequest = [...groups.get("Unscheduled actions")!, ...groups.get("Past dates")!];
  const stillOpen = (item: TrackedMessage) => item.saved || item.status !== "updates" ||
    !isResolvedSuggestion({ bucket: item.status, reason: item.reason });
  const candidates = [
    { label: "Overdue", rows: groups.get("Overdue")! },
    { label: "Today", rows: groups.get("Today")!.filter(stillOpen) },
    { label: "Coming up", rows: groups.get("Upcoming")!.filter(item => item.followUp! <= lastDay && stillOpen(item)) },
    { label: "Reply needed", rows: openRequest.filter(item => item.status === "reply") },
    { label: "To do", rows: openRequest.filter(item => item.status === "task") },
  ].filter(group => group.rows.length);
  // Reserve a place for each kind of work before filling spare places in priority order.
  let spare = priorityLimit - candidates.length;
  const rows = candidates.flatMap(({ label, rows }) => {
    const count = Math.min(rows.length, 1 + spare);
    spare -= count - 1;
    return rows.slice(0, count).map(item => ({ label, item }));
  });
  return { rows, total: candidates.reduce((count, group) => count + group.rows.length, 0) };
}
