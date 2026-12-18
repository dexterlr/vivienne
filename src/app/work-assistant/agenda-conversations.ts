import type { TrackedMessage } from "./work-inbox-tracking";
import { isGmailThreadId } from "@/lib/codexforge/work-email/work-email-types";
import { isResolvedSuggestion } from "@/lib/codexforge/work-assistant/work-email-triage";

const actionKinds = new Set(["reply", "task", "waiting"]);
const closed = /^(?:all sorted[,.! ]+|this (?:is|has been) (?:resolved|completed)[,.! ]+)?no (?:further )?action (?:is )?(?:needed|required|necessary)[.! ]*$/i;
const replyPrefix = /^(?:re\s*:\s*)+/i;
const maxAge = 30 * 86_400_000;

function conversation(item: TrackedMessage) {
  const { mailbox, message } = item;
  if (mailbox.provider !== "gmail") return;
  const at = Date.parse(message.date);
  if (!Number.isFinite(at)) return;
  if (isGmailThreadId(message.threadId)) {
    return { key: JSON.stringify([mailbox.accountId, message.threadId]), verified: true, at, reply: false };
  }
  // Old checkpoints didn't record Gmail thread IDs. Only fold likely replies,
  // never use a subject match as evidence that anyone has completed the work.
  const sender = /(?:^|<)([^<>\s@]+@[^<>\s@]+)>?$/.exec(message.from.trim())?.[1]?.toLowerCase();
  const subject = message.subject.trim().toLowerCase().replace(/\s+/g, " ");
  const base = subject.replace(replyPrefix, "");
  if (!sender || base.length < 10 || /^(?:fw|fwd)\s*:/.test(base) || !base.includes(" ")) return;
  return { key: JSON.stringify([mailbox.accountId, sender, base]), verified: false, at, reply: base !== subject };
}

// Planner messages arrive newest first. The projection only changes Agenda.
// Keep the source records intact so searches, individual tracking and undo work.
export function agendaConversations(items: TrackedMessage[]) {
  const rows: TrackedMessage[] = [];
  const earlier = new Map<string, number>();
  const heads = new Map<string, { key: string; at: number; reply: boolean }>();
  const resolutions = new Map<string, number>();
  let settled = 0;
  for (const item of items) {
    const thread = conversation(item);
    if (!thread || item.actionTitle !== undefined) {
      rows.push(item);
      continue;
    }
    if (thread.verified && ((item.saved && item.status === "done") ||
      (!item.saved && item.status === "updates" && (closed.test(item.summary.trim()) ||
        isResolvedSuggestion({ bucket: item.status, reason: item.reason }))))) {
      if (!resolutions.has(thread.key)) resolutions.set(thread.key, thread.at);
    }
    if (item.saved || item.followUp || !actionKinds.has(item.status)) {
      rows.push(item);
      continue;
    }
    const resolution = resolutions.get(thread.key);
    if (resolution !== undefined && resolution > thread.at) {
      settled++;
      continue;
    }
    const key = thread.key + item.status;
    const head = heads.get(key);
    if (head && (thread.verified || ((head.reply || thread.reply) && head.at - thread.at <= maxAge))) {
      earlier.set(head.key, (earlier.get(head.key) ?? 0) + 1);
      continue;
    }
    heads.set(key, { key: item.key, at: thread.at, reply: thread.reply });
    rows.push(item);
  }
  return { rows, earlier, settled };
}
