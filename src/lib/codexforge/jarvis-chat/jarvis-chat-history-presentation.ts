import type { JarvisChatConversationState, JarvisChatConversationSummary } from "./jarvis-chat-types";

export function historyNeedsAction(state: JarvisChatConversationState) {
  return state === "awaiting_approval" || state === "approved" || state === "deleting";
}

/** Local excerpts can end inside a Markdown link or emphasis span. Render a plain-text label only. */
export function plainHistoryPreview(text: string) {
  return text
    .replace(/^\s*`{3}[^\s`]*[ \t]*\n?/gmu, "")
    .replace(/^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/gmu, "")
    .replace(/^[ \t]*\|([^\n]+)\|[ \t]*$/gmu, (_, cells: string) => cells.split("|").map(cell => cell.trim()).filter(Boolean).join(" · "))
    .replace(/^\s*(?:#{1,6}|>|[-+*]|\d+[.)])[ \t]+/gmu, "")
    .replace(/!?\[([^\]\n]+)\]\((?:[^)\n]*\)|[^)\n]*$)/gu, "$1")
    .replace(/<br\s*\/?>/giu, " ")
    .replace(/(^|[\s([{])(?:\*{1,3}|_{1,3}|~~|`{1,3})(?=\S)/gu, "$1")
    .replace(/(\S)(?:\*{1,3}|_{1,3}|~~|`{1,3})(?=$|[\s.,:;!?)}\]])/gu, "$1")
    .replace(/\s+/gu, " ").trim();
}

type RowText = { context: string; title: string; preview: string; titleIsPreview?: boolean; detail?: string };

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

function distinguishDuplicateExcerpts(group: JarvisChatConversationSummary[], rows: Map<string, RowText>) {
  // Titles, excerpts and calendar dates may all coincide. Add only as much detail as distinguishes them.
  const buckets = new Map<string, { id: string; time: string; turns: number }[]>();
  for (const summary of group) {
    const date = new Date(summary.updatedAt);
    const key = JSON.stringify([date.toDateString(), rows.get(summary.conversationId)!.preview]);
    const item = { id: summary.conversationId, time: Number.isFinite(date.getTime()) ? clock.format(date) : "Time unavailable", turns: summary.turnCount };
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }
  for (const items of buckets.values()) {
    if (items.length < 2) continue;
    for (const item of items) {
      const sameTime = items.filter(other => other.id !== item.id && other.time === item.time);
      let detail = item.time;
      if (sameTime.length) {
        detail += ` · ${item.turns} ${item.turns === 1 ? "turn" : "turns"}`;
        const collisions = sameTime.filter(other => other.turns === item.turns);
        if (collisions.length) {
          let length = 4;
          while (length < item.id.length && collisions.some(other => other.id.endsWith(item.id.slice(-length)))) length++;
          detail += " · #" + item.id.slice(-length);
        }
      }
      rows.get(item.id)!.detail = detail;
    }
  }
}

function commonPrefix(a: string, b: string) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

function distinguishingTitle(title: string, shared: number) {
  // Use a word boundary so a differentiating number or final place name stays intact.
  const before = title.slice(0, shared);
  let start = before.search(/[^\s—–:/]*$/u);
  if (title.slice(start).trim().length < 5) start = before.slice(0, start).trimEnd().search(/[^\s—–:/]*$/u);
  if (start < 16) return null;
  const context = title.slice(0, start).replace(/[\s—–:/]+$/u, "");
  const tail = title.slice(start).replace(/^[\s—–:/]+/u, "");
  return tail && context ? { context, title: tail } : null;
}

export function presentHistoryRows(summaries: readonly JarvisChatConversationSummary[]) {
  const result = new Map<string, RowText>();
  const titles = new Map<string, JarvisChatConversationSummary[]>();
  for (const summary of summaries) {
    const title = summary.title.trim().replace(/\s+/gu, " ");
    const preview = plainHistoryPreview(summary.lastMessagePreview);
    result.set(summary.conversationId, { context: "", title, preview: preview === title ? "" : preview });
    const group = titles.get(title);
    if (group) group.push(summary);
    else titles.set(title, [summary]);
  }
  const sorted = [...titles.keys()].sort();
  for (const [index, title] of sorted.entries()) {
    const group = titles.get(title)!;
    if (group.length > 1) distinguishDuplicateExcerpts(group, result);
    const shared = Math.max(commonPrefix(title, sorted[index - 1] ?? ""), commonPrefix(title, sorted[index + 1] ?? ""));
    const split = title.length >= 34 && shared >= 20 ? distinguishingTitle(title, shared) : null;
    for (const summary of group) {
      const row = result.get(summary.conversationId)!;
      if (group.length > 1 && row.preview) {
        // The saved names really are identical. Lead with the actual latest message.
        result.set(summary.conversationId, { ...row, context: title, title: row.preview, preview: "", titleIsPreview: true });
      } else if (split) result.set(summary.conversationId, { ...row, ...split });
    }
  }
  return result;
}
