import type { TrialStage } from "../coding-trial/coding-trial";

type ProposalReference = Readonly<{
  conversationId: string;
  proposalId: string;
  filePath: string;
}>;

type PendingReview = ProposalReference & Readonly<{ stage: Exclude<TrialStage, "checked"> }>;
type SavedCheck = ProposalReference & Readonly<{ checkedAt: string; passed: boolean; ran: boolean }>;
type WithConversationTitle<T> = T & Readonly<{ conversationTitle: string }>;

export type HomeAttentionItem = ProposalReference & Readonly<{
  kind: PendingReview["stage"] | "failed" | "blocked";
  conversationTitle: string;
}>;

export type HomeResumeWork = Readonly<{
  attentionItems: readonly HomeAttentionItem[] | null;
  recentChats: readonly Readonly<{ conversationId: string; title: string; updatedAt: string }>[] | null;
  pendingReviews: readonly WithConversationTitle<PendingReview>[] | null;
  savedChecks: readonly WithConversationTitle<SavedCheck>[] | null;
}>;

type AttentionCandidate = (PendingReview & { updatedAt: string }) | (SavedCheck & { stage: "checked" });

function lastActivity(item: AttentionCandidate): number {
  return Date.parse(item.stage === "checked" ? item.checkedAt : item.updatedAt);
}

export function selectHomeAttentionItems(
  proposals: readonly AttentionCandidate[],
  conversationTitles: ReadonlyMap<string, string>,
): HomeAttentionItem[] {
  return proposals.filter(item => item.stage !== "checked" || !item.passed)
    .sort((left, right) => lastActivity(right) - lastActivity(left))
    .slice(0, 3)
    .map(item => {
      const { conversationId, proposalId, filePath } = item;
      const kind = item.stage === "checked" ? (item.ran ? "failed" : "blocked") : item.stage;
      return { conversationId, proposalId, filePath, kind, conversationTitle: conversationTitles.get(conversationId) ?? "Vivienne chat" };
    });
}
