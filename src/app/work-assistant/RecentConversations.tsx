"use client";

import Link from "@/LocalLink";
import { useEffect, useRef, useState } from "react";
import { listJarvisChatConversations } from "@/lib/codexforge/jarvis-chat/jarvis-chat-api-client";
import { filterJarvisChatConversationSummaries } from "@/lib/codexforge/jarvis-chat/jarvis-chat-history";
import { plainWorkText } from "@/lib/codexforge/jarvis-chat/components/WorkReplyText";
import type { JarvisChatConversationSummary } from "@/lib/codexforge/jarvis-chat/jarvis-chat-types";
import styles from "./WorkAssistant.module.css";

const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function historyExcerpt(chat: JarvisChatConversationSummary) {
  const preview = chat.lastMessagePreview.trim();
  if (preview === chat.title) return "";
  const excerpt = preview.startsWith(chat.title + "\n") ? preview.slice(chat.title.length).trim() : preview;
  return plainWorkText(excerpt);
}

export function RecentConversations({ disabled, refreshRevision }: { disabled: boolean; refreshRevision: number }) {
  const [chats, setChats] = useState<readonly JarvisChatConversationSummary[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [attempt, setAttempt] = useState(0);
  const visibleChats = expanded ? filterJarvisChatConversationSummaries(chats, query) : chats.slice(0, 3);

  useEffect(() => {
    if (expanded) searchInput.current?.focus();
  }, [expanded]);

  useEffect(() => {
    let active = true;
    listJarvisChatConversations().then((result) => {
      if (!active) return;
      setChats(result.filter((chat) => chat.state !== "deleting").map(chat => ({
        ...chat, lastMessagePreview: historyExcerpt(chat),
      })));
      setStatus("ready");
    }).catch(() => {
      if (active) setStatus("error");
    });
    return () => { active = false; };
  }, [attempt, refreshRevision]);

  function refresh() {
    setStatus("loading");
    setAttempt((current) => current + 1);
  }

  return (
    <aside className={styles.history} aria-labelledby="work-history-title" inert={disabled}>
      <h2 id="work-history-title">{expanded ? "All conversations" : "Recent conversations"}</h2>
      {expanded && (
        <label className={styles.historySearch}>
          Search conversations
          <input ref={searchInput} type="search" value={query} onChange={event => setQuery(event.target.value)}
            placeholder="Search titles and previews" aria-controls="work-history-list" />
        </label>
      )}
      {chats.length > 0 ? (
        <ul className={styles.historyList} id="work-history-list">
          {visibleChats.map((chat) => (
            <li key={chat.conversationId}>
              <Link href={`/work-assistant?conversation=${encodeURIComponent(chat.conversationId)}`} prefetch={false}>
                <span className={styles.historyTitle}>{chat.title}</span>
                {chat.lastMessagePreview && <span className={styles.historyPreview}>{chat.lastMessagePreview}</span>}
                <time dateTime={chat.updatedAt}>{dateFormat.format(new Date(chat.updatedAt))}</time>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.historyNotice} role="status">
          {status === "loading" && "Loading your local chats…"}
          {status === "error" && "Your conversation history couldn’t load."}
          {status === "ready" && "Your conversations will appear here after you start a chat."}
        </p>
      )}
      {expanded && visibleChats.length === 0 && chats.length > 0 && (
        <p className={styles.historyNotice} role="status">No matching conversations. Try another word.</p>
      )}
      {status === "error" && (
        <button type="button" className={styles.historyLink} onClick={refresh}>Try again</button>
      )}
      {chats.length > 3 && (
        <button type="button" className={styles.historyLink} aria-controls="work-history-list"
          aria-expanded={expanded} onClick={() => { setExpanded(!expanded); setQuery(""); }}>
          {expanded ? "Show recent conversations" : "View all conversations"}
        </button>
      )}
    </aside>
  );
}
