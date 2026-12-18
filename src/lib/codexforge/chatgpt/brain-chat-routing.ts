export type { JarvisChatBrainDecision as BrainChatDecision } from "../jarvis-chat/jarvis-chat-types";

// This reason is persisted with the turn. Older local fallbacks lack method evidence.
export const checkedMethodReason = "The local model has a checked project method for this question.";

export type BrainChatTurn = Readonly<{
  question: string;
  referenceInput?: true;
  turnKey: string;
  hasConversationContext: boolean;
  localOnly?: boolean;
  recovering?: boolean;
  planProfileId?: string;
  planRegistrationId?: string;
  recentMessages?: readonly Readonly<{ role: "user" | "assistant"; text: string }>[];
  localSensitiveContext?: boolean;
}>;
