"use client";

import { useMemo, useState, type ReactNode } from "react";
import { groupJarvisChatFolders, type JarvisChatFolderId } from "../jarvis-chat-folders";
import type { JarvisChatConversationSummary } from "../jarvis-chat-types";
import styles from "./JarvisChatHistory.module.css";

type Props = {
  summaries: readonly JarvisChatConversationSummary[];
  selectedId: string | null;
  results: readonly JarvisChatConversationSummary[] | null;
  emptyMessage: string;
  children: (chats: readonly JarvisChatConversationSummary[]) => ReactNode;
};

export function JarvisChatFolders({ summaries, selectedId, results, emptyMessage, children }: Props) {
  const folders = useMemo(() => groupJarvisChatFolders(summaries), [summaries]);
  const [choice, setChoice] = useState<{ folderId: JarvisChatFolderId | null; conversationId: string | null } | null>(null);

  if (results) {
    return results.length ? children(results) : <p className={styles.empty}>{emptyMessage}</p>;
  }
  if (!folders.length) return null;

  const selectedFolder = folders.find(folder => folder.chats.some(chat => chat.conversationId === selectedId));
  const newestFolder = folders.reduce((newest, folder) =>
    Date.parse(folder.chats[0].updatedAt) > Date.parse(newest.chats[0].updatedAt) ? folder : newest);
  const defaultFolderId = (selectedFolder ?? newestFolder).id;
  // A link to a different conversation should reveal its folder. Filtering the same view preserves browsing.
  const chosenId = choice?.conversationId === selectedId ? choice.folderId : defaultFolderId;
  const openId = chosenId === null || folders.some(folder => folder.id === chosenId) ? chosenId : defaultFolderId;

  return (
    <div className={styles.folderBrowser}>
      <h3 id="jarvis-folder-heading" className={styles.folderHeading}>Topic folders</h3>
      <div className={styles.folderDirectory} role="group" aria-labelledby="jarvis-folder-heading">
        {folders.map(folder => {
          const open = folder.id === openId;
          return (
            <button
              key={folder.id}
              type="button"
              id={`jarvis-folder-${folder.id}`}
              className={styles.folderButton}
              aria-expanded={open}
              aria-controls={`jarvis-folder-chats-${folder.id}`}
              aria-label={`${folder.label}, ${folder.chats.length} ${folder.chats.length === 1 ? "chat" : "chats"}`}
              onClick={() => setChoice({ folderId: open ? null : folder.id, conversationId: selectedId })}
            >
              <span className={styles.folderIcon} aria-hidden="true" />
              <span>{folder.label}</span>
              <span className={styles.folderCount} aria-hidden="true">{folder.chats.length}</span>
            </button>
          );
        })}
      </div>
      {folders.map(folder => (
        <section
          key={folder.id}
          id={`jarvis-folder-chats-${folder.id}`}
          aria-labelledby={`jarvis-folder-${folder.id}`}
          className={styles.folderContents}
          hidden={folder.id !== openId}
        >
          {folder.id === openId && children(folder.chats)}
        </section>
      ))}
    </div>
  );
}
