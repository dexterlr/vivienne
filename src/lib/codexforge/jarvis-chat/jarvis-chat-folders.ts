import { plainHistoryPreview } from "./jarvis-chat-history-presentation";
import type { JarvisChatConversationSummary } from "./jarvis-chat-types";

const folders = [
  { id: "trading", label: "Trading" },
  { id: "coding", label: "Code & files" },
  { id: "memory", label: "Memory & checks" },
  { id: "work", label: "Email & work" },
  { id: "creative", label: "Creative projects" },
  { id: "everyday", label: "Everyday" },
  { id: "general", label: "General" },
] as const;

export type JarvisChatFolderId = (typeof folders)[number]["id"];
export type JarvisChatFolder = Readonly<{
  id: JarvisChatFolderId;
  label: string;
  chats: readonly JarvisChatConversationSummary[];
}>;

type Topic = Exclude<JarvisChatFolderId, "general">;
type Rule = readonly [Topic, RegExp];

// A requested deliverable is stronger evidence than the subject it mentions.
const purposes: readonly Rule[] = [
  ["work", /\b(?:draft|write|compose|send|summari[sz]e|rewrite)\s+(?:(?:me|an?|the|this|that|my|our|short|brief|client|follow-up)\s+){0,4}(?:e-?mail|reply|meeting (?:agenda|minutes))\b|\breply to (?:the |my |our |this |that )?(?:client|customer|e-?mail|sender|colleague)\b/],
  ["coding", /\b(?:fix|debug|implement|refactor|patch|edit|change|update|rename)\b[^.!?]{0,40}\b(?:bug|parser|component|function|source file|stylesheet|sidebar|api route)\b|\b(?:patch review|(?:propose|apply|approve) (?:an? |the )?(?:exact |reviewed |approved )?(?:file change|patch))\b/],
  ["memory", /\b(?:recall|look up|reopen|find|show|review)\b[^.!?]{0,40}\b(?:saved (?:check|result)|validation result|past decision|report id|project memory)\b|\b(?:what did (?:we|i|you) decide|we (?:previously |already )?decided to use)\b/],
  ["creative", /\b(?:film|shoot|animate|render|edit|design|create|plan)\b[^.!?]{0,32}\b(?:portrait|video|animation|character|poster|photoshoot|photo shoot|social post)\b/],
];

const subjects: readonly Rule[] = [
  ["trading", /\b(?:trading|trader|trades?|cash[- ]only|virtual (?:cash|position|portfolio|balance)|paper (?:trade|portfolio)|portfolio|investing|stock market|stock price|share price|buy limit|stop[- ]loss|forex|crypto)\b/],
  ["coding", /\b(?:coding|codebase|source code|source files?|project files?|patch|refactor|typescript|javascript|css|unit tests?|pull request|repository|file (?:edit|change|diff)s?)\b|\b[\w-]+\.(?:tsx?|jsx?|css|py|cjs|mjs|ps1)\b/],
  ["memory", /\b(?:project memory|brain (?:memory|recall|evidence)|saved (?:checks?|results?)|validation (?:checks?|results?|reports?)|decision history|report ids?|recall|(?:parcel manifest|column reader) fixture|(?:csv|jsonl|tsv) (?:checks?|fixtures?|outcomes?))\b/],
  ["work", /\b(?:e-?mails?|gmail|inbox|meeting(?:s| notes| minutes| agenda)?|work assistant|client follow-up|team update)\b/],
  ["creative", /\b(?:portrait|photoshoot|photo shoot|photoreal(?:ism|istic)?|animations?|storyboard|character design|video(?:s| brief)?|saved clips?|clips?|social (?:studio|media|post)|filming)\b/],
  ["everyday", /\b(?:weather|rain(?:coat|fall|ing)?|umbrella|grocer(?:y|ies)|shopping list|dinner|recipe|gardening|bus timetable)\b/],
];

function matchTopic(text: string, rules: readonly Rule[]): JarvisChatFolderId | undefined {
  const matches = rules.filter(([, pattern]) => pattern.test(text));
  if (matches.length > 1) return "general";
  return matches[0]?.[0];
}

function topicFor(text: string) {
  const words = plainHistoryPreview(text).toLowerCase().replace(/[‐‑‒–—]/gu, "-");
  const [mainRequest] = words.split(/\s+(?:about|regarding|concerning)\s+/u, 1);
  if (mainRequest !== words) {
    const mainTopic = matchTopic(mainRequest, purposes) ?? matchTopic(mainRequest, subjects);
    if (mainTopic) return mainTopic;
  }
  return matchTopic(words, purposes) ?? matchTopic(words, subjects);
}

function compareText(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function groupJarvisChatFolders(summaries: readonly JarvisChatConversationSummary[]): readonly JarvisChatFolder[] {
  // The store supplies UTC ISO timestamps. Work on a copy, retaining the original records.
  const newest = [...summaries].sort((a, b) =>
    compareText(b.updatedAt, a.updatedAt) || compareText(a.conversationId, b.conversationId) || b.revision - a.revision);
  const seen = new Set<string>();
  const buckets = new Map<JarvisChatFolderId, JarvisChatConversationSummary[]>();
  for (const chat of newest) {
    if (seen.has(chat.conversationId)) continue;
    seen.add(chat.conversationId);
    const id = topicFor(chat.title) ?? topicFor(chat.lastMessagePreview) ?? "general";
    const bucket = buckets.get(id);
    if (bucket) bucket.push(chat);
    else buckets.set(id, [chat]);
  }
  return folders.flatMap(folder => {
    const chats = buckets.get(folder.id);
    return chats ? [{ ...folder, chats }] : [];
  });
}
