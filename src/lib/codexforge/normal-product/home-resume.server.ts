import "server-only";

import { readCodingTrialResumeRecords } from "../coding-trial/coding-trial.server";
import { createJarvisChatPersistence } from "../jarvis-chat/jarvis-chat-persistence.server";
import { findSavedWorkNote } from "../work-assistant/work-note-actions";
import { listWorkNoteActions } from "../work-assistant/work-note-action-store.server";
import { codingTrialLinks } from "@/lib/codexforge/jarvis-chat/jarvis-coding-trial";
import { homeNoteTasks, type HomeNoteTasks, type HomeToday } from "./home-today";
import { selectHomeAttentionItems, type HomeResumeWork } from "./home-resume";

const itemLimit = 3;
const unavailable = { attentionItems: null, pendingReviews: null, savedChecks: null } as const;

export async function loadHomeResumeWork(
  view: "home" | "review" | "validation" = "home",
): Promise<HomeResumeWork & { noteTasks?: HomeNoteTasks; approvals?: HomeToday["approvals"] }> {
  const conversations = await createJarvisChatPersistence().projectLiveConversations(conversation => {
    const note = view === "home" ? findSavedWorkNote(conversation) : null;
    return [{
      note: note && { turnId: note.turnId, messageId: note.messageId, messageTextDigest: note.messageTextDigest },
      chat: { conversationId: conversation.conversationId, title: conversation.title, updatedAt: conversation.updatedAt },
      proposals: conversation.turns.flatMap(turn => turn.codingProposalId === turn.turnId ? [{
        conversationId: conversation.conversationId,
        proposalId: turn.turnId,
        updatedAt: turn.updatedAt,
      }] : []),
    }];
  }).catch(() => null);
  if (!conversations) return { recentChats: null, ...unavailable };

  const noteTasks: HomeNoteTasks = { items: [], partial: false };
  for (const { note, chat } of conversations) {
    if (!note) continue;
    try {
      noteTasks.items.push(...homeNoteTasks(listWorkNoteActions(chat.conversationId), note, chat.conversationId));
    } catch {
      noteTasks.partial = true;
    }
  }
  const homeNotes = view === "home" ? { noteTasks } : {};
  const recentChats = conversations.map(({ chat }) => chat)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, itemLimit);

  try {
    const owners = conversations.flatMap(item => item.proposals);
    const proposals = readCodingTrialResumeRecords(owners);
    const conversationTitles = new Map(conversations.map(({ chat }) => [chat.conversationId, chat.title]));
    const attentionItems = view === "home" ? selectHomeAttentionItems(proposals, conversationTitles) : [];
    const limit = view === "home" ? itemLimit : proposals.length;
    const titleFor = (id: string) => conversationTitles.get(id) ?? "Vivienne chat";
    const openProposals = proposals.filter(item => item.stage !== "checked");
    const pendingReviews = openProposals
      .filter(item => view === "home" || (view === "validation" ? item.stage === "applied" : item.stage !== "applied"))
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
      .slice(0, limit)
      .map(({ conversationId, proposalId, filePath, stage }) =>
        ({ conversationId, proposalId, filePath, stage, conversationTitle: titleFor(conversationId) }));
    const savedChecks = proposals.filter(item => item.stage === "checked")
      .sort((left, right) => Date.parse(right.checkedAt) - Date.parse(left.checkedAt))
      .slice(0, view === "review" ? 0 : limit)
      .map(({ conversationId, proposalId, filePath, checkedAt, passed, ran }) =>
        ({ conversationId, proposalId, filePath, checkedAt, passed, ran, conversationTitle: titleFor(conversationId) }));

    const resume = { attentionItems, recentChats, pendingReviews, savedChecks, ...homeNotes };
    if (view !== "home") return resume;
    const awaiting = openProposals.filter(item => item.stage === "proposed")
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
    const partial = proposals.length < owners.length; // The resume reader omits references whose saved trial is missing.
    return { ...resume, approvals: { count: awaiting.length, partial, links: awaiting.slice(0, itemLimit).map(item => ({
      title: titleFor(item.conversationId), detail: item.filePath,
      href: codingTrialLinks({ conversationId: item.conversationId, turnId: item.proposalId }).review,
    })) } };
  } catch {
    return { recentChats, ...unavailable, ...homeNotes };
  }
}
