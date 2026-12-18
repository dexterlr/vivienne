import type { JarvisChatConversationSummary } from "./jarvis-chat-types";

export function filterJarvisChatConversationSummaries(
  summaries: readonly JarvisChatConversationSummary[],
  query: string
): readonly JarvisChatConversationSummary[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  if (terms.length === 0) return summaries;

  return summaries.filter((summary) => {
    const searchable = `${summary.title}\n${summary.lastMessagePreview}`.toLocaleLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
}
