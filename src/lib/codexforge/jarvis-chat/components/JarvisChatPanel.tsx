"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useRouter, useSearchParams } from "next/navigation";
import type { GmailMessageSource } from "../../work-email/work-email-types";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { REVIEW_QUESTION_LIMIT } from "@/lib/codexforge/chatgpt/expert-review";
import {
  expertReviewHref, rememberReviewComposer, restoreReviewComposer,
  storeExpertReviewQuestion, updateReviewComposer, type ReviewComposer,
} from "@/lib/codexforge/chatgpt/review-handoff";
import { readComposerDraft, writeComposerDraft } from "../jarvis-composer-draft";
import { homeDraftSlot, takeVolatileHomeDraft } from "../jarvis-home-draft";
import { BLENDER_CLIP_STARTER, isParisDogClipBrief } from "../jarvis-local-shot-brief";
import { WebsiteCreatorPanel } from "@/lib/codexforge/creator/components";
import { JarvisAnswerProvenance } from "./JarvisAnswerProvenance";
import { JarvisAnswerCheck } from "./JarvisAnswerCheck";
import { JarvisChatFolders } from "./JarvisChatFolders";
import { JarvisComparisonViewer } from "./JarvisComparisonViewer";
import { JarvisTurnReply } from "./JarvisTurnReply";
import { ChatSpecialistBrief } from "./ChatSpecialistBrief";
import { requestsSpecialists } from "@/lib/codexforge/agents/runtime/specialist-selection";
import { appendVoiceText, bindChatVoiceLifecycle, createChatVoice, quietVoice } from "./chat-voice";
import { ComposerVoiceButtons, ReadReplyButton } from "./JarvisVoiceControls";
import { CODING_TRIAL_STARTER, displayCodingMessage, requestsCodingTrial } from "../jarvis-coding-trial";
import { ChatRoutingSettings } from "./JarvisBrainRoutingSetting";
import { JarvisMemorySuggestions } from "./JarvisMemorySuggestions";
import { PastedPreference, usePasteAwareInput } from "./PastedPreference";
import { JarvisWorkReminder, remindersForJarvisTurns } from "./JarvisWorkReminder";
import { useProjectMemory } from "../../brain/learning/use-project-memory";
import { JarvisWorkConversation } from "./JarvisWorkConversation";
import { JARVIS_CHAT_MAX_TURNS as MAX_TURNS, normalizeJarvisChatUserMessage } from "../jarvis-chat-policy";
import {
  fetchCreatorProject,
  listCreatorProjectSummaries,
} from "@/lib/codexforge/creator/creator-api-client";
import type { CreatorProjectSummary } from "@/lib/codexforge/creator/creator-types";
import { CREATOR_MODEL_ENVELOPE } from "@/lib/codexforge/creator/creator-policy";
import {
  listJarvisCreatorHandoffs,
  prepareJarvisCreatorHandoff,
  reviewJarvisCreatorHandoff,
  resumeJarvisCreatorHandoff,
} from "@/lib/codexforge/jarvis-creator-handoff/jarvis-creator-handoff-api-client";
import type {
  JarvisCreatorHandoffOperation,
  JarvisCreatorHandoffPrepareInput,
  JarvisCreatorHandoffProjectProjection,
  JarvisCreatorHandoffResumeReview,
  JarvisCreatorHandoffSummary,
} from "@/lib/codexforge/jarvis-creator-handoff/jarvis-creator-handoff-types";
import {
  actOnJarvisChatConversation,
  buildJarvisChatMutationSignature,
  createJarvisChatConversation,
  fetchJarvisChatConversation,
  fetchJarvisChatRuntimeStatus,
  JarvisChatApiError,
  listJarvisChatConversations,
  reconcileJarvisChatRetainedMutations,
} from "../jarvis-chat-api-client";
import { filterJarvisChatConversationSummaries } from "../jarvis-chat-history";
import { historyNeedsAction, presentHistoryRows } from "../jarvis-chat-history-presentation";
import { runJarvisWorkReply } from "../jarvis-work-reply-client";
import type {
  JarvisChatActionResult,
  JarvisChatContextMode,
  JarvisChatConversation,
  JarvisChatConversationState,
  JarvisChatConversationSummary,
  JarvisChatRuntimeStatus,
  JarvisChatTurn,
  JarvisChatTurnState,
} from "../jarvis-chat-types";
import { useJarvisBrainRouting } from "./useJarvisBrainRouting";
import { WorkRoutingControls, workPlanProfile, workTurnMode } from "./WorkRoutingControls";
import { clockAnswer } from "../jarvis-clock-answer";
import { parseEmailDraftForDisplay } from "@/app/work-assistant/work-email-draft";
import historyStyles from "./JarvisChatHistory.module.css";
import styles from "./JarvisChatPanel.module.css";
import chat from "./JarvisChatWorkspace.module.css";

const MAX_MESSAGE_CHARACTERS = 2_000;
const MAX_TITLE_CHARACTERS = 80;
const DELETE_CONFIRMATION = "DELETE";
const DRAFT_STARTERS = [
  { label: "Plan my week", text: "Help me plan my week. Start by asking what I need to get done." },
  { label: "Draft an update", text: "Help me draft a short project update. Ask me for the details first." },
  { label: "Try a code change", text: CODING_TRIAL_STARTER },
] as const;

const GLOBAL_BUSY_REASON_ID = "jarvis-chat-global-busy-reason";
const COMPOSER_REASON_ID = "jarvis-chat-composer-disabled-reason";
const SEND_REASON_ID = "jarvis-chat-send-disabled-reason";
const LOCAL_CHOICE_HELP_ID = "jarvis-chat-local-choice-help";
const EXPERT_REVIEW_HELP_ID = "jarvis-chat-expert-review-help";
const EXECUTE_REASON_ID = "jarvis-chat-execute-disabled-reason";
const RECOVERY_REASON_ID = "jarvis-chat-recovery-disabled-reason";
const STOP_REASON_ID = "jarvis-chat-stop-disabled-reason";
const RENAME_REASON_ID = "jarvis-chat-rename-disabled-reason";
const DELETE_REASON_ID = "jarvis-chat-delete-disabled-reason";
const CREATOR_HANDOFF_BUSY_REASON_ID = "jarvis-creator-handoff-busy-reason";

const TERMINAL_STATES = new Set<JarvisChatConversationState>([
  "ready",
  "stopped",
  "rejected",
  "failed",
  "canceled",
]);

const STATE_LABELS: Readonly<Record<JarvisChatConversationState, string>> = {
  binding: "Preparing reply",
  awaiting_approval: "Awaiting approval",
  approved: "Approved",
  executing: "Writing reply",
  stopping: "Stop requested",
  ready: "Reply ready",
  stopped: "Stopped",
  rejected: "Rejected",
  failed: "Failed",
  canceled: "Canceled",
  deleting: "Deleting",
};

const TURN_STATE_LABELS: Readonly<Record<JarvisChatTurnState, string>> = {
  binding: "Queued and binding",
  awaiting_approval: "Awaiting approval",
  approved: "Approved - awaiting execution",
  executing: "Generating",
  stopping: "Stop requested",
  succeeded: "Completed",
  stopped: "Stopped",
  rejected: "Rejected",
  failed: "Failed",
  canceled: "Canceled",
};

type PrimaryAction =
  | "create"
  | "append-turn"
  | "approve-turn"
  | "execute-turn"
  | "cancel-turn"
  | "recover-turn"
  | "rename-conversation"
  | "delete-conversation";

type BusyOperation = Readonly<{
  action: PrimaryAction;
  conversationId: string | null;
  signature: string;
}>;

export type JarvisChatDraftHandoff = Readonly<{
  id: number;
  text: string;
}>;

export type JarvisWorkReplyActivity = Readonly<{
  record: JarvisChatConversation;
  pending: boolean;
  error: string | null;
}>;

type JarvisChatPanelProps = Readonly<{
  draftHandoff?: JarvisChatDraftHandoff | null;
}> & (
  | { workConversationId?: undefined; onNewWorkChat?: never; workReply?: never; onWorkReply?: never; renderWorkTools?: never; getWorkEmailSource?: never }
  | {
      workConversationId: string;
      onNewWorkChat: () => void;
      workReply: JarvisWorkReplyActivity | null;
      onWorkReply: (conversation: JarvisChatConversation) => void;
      getWorkEmailSource?: (text: string) => GmailMessageSource | undefined;
      renderWorkTools?: (composer: {
        draft: string;
        hasDraft: boolean;
        unavailable: boolean;
        onPrepare: (text: string) => void;
      }) => ReactNode;
    }
);

type ResultAction = PrimaryAction | "stop-turn";
type ChatFocus = Readonly<{
  origin: Element | null;
  target: "next-action" | "status" | "rename" | "error";
}>;

type ChatDraft = ReviewComposer;
const EMPTY_DRAFT: ChatDraft = { text: "", contextMode: "none", keepLocal: false, pasteMode: undefined };

type CreatorReviewSource = Readonly<{
  conversationId: string;
  conversationRevision: number;
  turnId: string;
  messageId: string;
  messageDigest: string;
  messageText: string;
}>;

function latestTurn(conversation: JarvisChatConversation | null): JarvisChatTurn | null {
  return conversation?.turns.at(-1) ?? null;
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Unknown time";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function readableAction(action: PrimaryAction): string {
  switch (action) {
    case "create":
      return "Creating the chat";
    case "append-turn":
      return "Submitting the message";
    case "approve-turn":
      return "Recording approval";
    case "execute-turn":
      return "Running one local response";
    case "cancel-turn":
      return "Canceling the turn";
    case "recover-turn":
      return "Recovering the interrupted action";
    case "rename-conversation":
      return "Renaming the chat";
    case "delete-conversation":
      return "Deleting the chat";
  }
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof JarvisChatApiError) return error.message;
  return "Vivienne could not complete that local chat action. Refresh local chats to see what was saved.";
}

function sortCreatorCanonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortCreatorCanonicalJson);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right, "en"))
        .map(([key, child]) => [key, sortCreatorCanonicalJson(child)])
    );
  }
  return value;
}

async function hashCreatorCanonicalJsonInBrowser(value: unknown): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      "This browser cannot verify the selected Website Creator run-binding evidence. The revision handoff was not prepared."
    );
  }
  const serialized = JSON.stringify(sortCreatorCanonicalJson(value));
  if (typeof serialized !== "string") {
    throw new Error("The selected Website Creator evidence could not be serialized safely.");
  }
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  return Array.from(
    new Uint8Array(digest),
    (entry) => entry.toString(16).padStart(2, "0")
  ).join("");
}

function stateExplanation(conversation: JarvisChatConversation): string {
  const turn = latestTurn(conversation);
  switch (conversation.state) {
    case "binding":
      if (turn?.specialistBrief) return "Preparing a local specialist preview.";
      if (turn?.codingProposalId === null) return "Vivienne is preparing the file change for review.";
      if (turn?.newsBriefId === null) return "Vivienne is collecting the market news brief.";
      return turn?.brainRouting ? "Brain is choosing how to answer." : "Vivienne is preparing the request for your review.";
    case "awaiting_approval":
      return "Review the request, then approve it.";
    case "approved":
      return "Approval is recorded for this request.";
    case "executing":
      return turn?.brainRouting ? "Vivienne is preparing your reply." : "Vivienne is writing one local reply. It appears here when it’s ready.";
    case "stopping":
      return "Stop was requested. The provider request may finish, but its output will not be added to this chat.";
    case "ready":
      return "Your reply is saved in this conversation.";
    case "stopped":
      return "The response was stopped and no late provider output will be added.";
    case "rejected":
      return turn?.safeFailureMessage ?? "The provider output was rejected and was not added to the conversation.";
    case "failed":
      return turn?.safeFailureMessage ?? "The local response attempt failed safely. No automatic retry occurred.";
    case "canceled":
      return "This turn was canceled before provider execution.";
    case "deleting":
      return "Confirmed local deletion is being completed.";
  }
}

function turnExplanation(turn: JarvisChatTurn): string {
  if (turn.specialistBrief) return "Local specialist proposal · no model request.";
  if (turn.codingProposalId === null && turn.state === "binding") return "Vivienne is preparing the file change for review.";
  if (turn.codingProposalId) return "The file change is saved. Open Patch Review for its current status.";
  if (turn.newsBriefId === null) return "Vivienne is collecting the market news brief.";
  switch (turn.state) {
    case "binding":
      return "The exact local run is being prepared. Nothing has been approved or executed.";
    case "awaiting_approval":
      return "This exact local run is waiting for manual approval.";
    case "approved":
      return "This exact local run is approved but has not been executed.";
    case "executing":
      return "One bounded local response attempt is running.";
    case "stopping":
      return "Stop was requested; late provider output will not be added.";
    case "succeeded":
      return "The bounded response completed.";
    case "stopped":
      return "This response was stopped without adding late output.";
    case "rejected":
      return turn.safeFailureMessage ?? "Provider output was rejected and not added.";
    case "failed":
      return turn.safeFailureMessage ?? "The local attempt failed safely without automatic retry.";
    case "canceled":
      return "This turn was canceled before provider execution.";
  }
}

function conversationSummaryFromRecord(
  conversation: JarvisChatConversation
): JarvisChatConversationSummary {
  const lastTurn = latestTurn(conversation)!;
  const preview = lastTurn.assistantMessage?.text ?? lastTurn.userMessage.text;
  return {
    conversationId: conversation.conversationId,
    title: conversation.title,
    state: conversation.state,
    revision: conversation.revision,
    turnCount: conversation.turns.length,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    lastMessagePreview: preview.slice(0, 120),
  };
}

function mergeSummary(
  current: readonly JarvisChatConversationSummary[],
  conversation: JarvisChatConversation
): readonly JarvisChatConversationSummary[] {
  const replacement = conversationSummaryFromRecord(conversation);
  return [
    replacement,
    ...current.filter((entry) => entry.conversationId !== conversation.conversationId),
  ].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

function mutationNotice(
  action: ResultAction,
  result: JarvisChatActionResult,
  fallback: string
): string {
  if ("deleted" in result) return fallback;
  if (action === "create" || action === "append-turn") {
    const turn = latestTurn(result.conversation);
    if (turn?.specialistBrief) return "Specialist proposal saved in this chat. Review it before starting.";
    if (turn?.codingProposalId) return "Code change saved for review.";
    if (turn?.newsBriefId) return "Market news brief saved to this chat.";
    if (turn?.brainRouting && result.conversation.state === "ready") return "Reply saved to this chat.";
    if (turn?.brainRouting && (result.conversation.state === "failed" || result.conversation.state === "rejected")) {
      return turn.safeFailureMessage ?? "Vivienne could not complete this reply.";
    }
    if (turn?.brainRouting && (result.conversation.state === "binding" || result.conversation.state === "executing")) {
      return "Vivienne is preparing your reply.";
    }
  }
  if (action === "execute-turn") {
    switch (result.conversation.state) {
      case "ready":
        return "Reply saved to this chat.";
      case "stopping":
        return "Stop is recorded. The in-flight local request may finish, but its output will not be added.";
      case "stopped":
        return "The local response was stopped. No late provider output was added.";
      case "rejected":
        return "The provider output was rejected and was not added to this conversation.";
      case "failed":
        return result.conversation.turns.at(-1)?.safeFailureMessage ?? "The local reply failed. Automatic retries are off.";
      case "canceled":
        return "The turn was canceled before provider execution.";
      case "binding":
        return "The exact local run is still being bound. Refresh or recover if this state persists.";
      case "awaiting_approval":
        return "The exact local run is awaiting manual approval.";
      case "approved":
        return "The exact local run remains approved and still requires explicit execution.";
      case "executing":
        return "One bounded local response attempt is still running.";
      case "deleting":
        return "Confirmed conversation deletion is still being finalized.";
      default:
        return "The local response lifecycle was not reported as complete.";
    }
  }
  if (action === "stop-turn") {
    return result.conversation.state === "stopped"
      ? "The local response was stopped. No late provider output was added."
      : "Stop requested. An in-flight local request may continue, but its output will not be added.";
  }
  return fallback;
}

function chatSelectionKey(search: Pick<URLSearchParams, "get">) {
  const conversation = search.get("conversation");
  return conversation === null ? (homeDraftSlot(search) ?? (search.get("new") === "1" ? "new" : "latest")) : `conversation:${conversation}`;
}

function JarvisChatLocation({ onChange }: { onChange: (key: string) => void }) {
  const search = useSearchParams();
  const key = search && chatSelectionKey(search);
  useEffect(() => {
    if (key !== null) onChange(key);
  }, [key, onChange]);
  return null;
}

export function JarvisChatPanel({ draftHandoff = null, workConversationId, onNewWorkChat, workReply, onWorkReply, renderWorkTools, getWorkEmailSource }: JarvisChatPanelProps = {}) {
  const router = useRouter();
  const routing = useJarvisBrainRouting();
  const [importedWorkDraft, setImportedWorkDraft] = useState(false);
  const workAttempt = useRef<{ message: string; mode: ReturnType<typeof workTurnMode>; profile?: string } | null>(null);
  const brainPolicy = routing.policy;
  const planReplies = Boolean(routing.plan?.available && routing.plan.enabled);
  const brainModeReady = routing.sendReady || planReplies;
  const creatorReviewTitleId = useId();
  const creatorReviewDescriptionId = useId();
  const creatorReviewReasonId = useId();
  const creatorReviewSectionId = useId();
  const creatorRevisionTargetId = useId();
  const creatorRecoverySectionId = useId();
  const creatorRecoveryReasonId = useId();
  const [summaries, setSummaries] = useState<readonly JarvisChatConversationSummary[]>([]);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyActionOnly, setHistoryActionOnly] = useState(false);
  const [loadedConversation, setConversation] = useState<JarvisChatConversation | null>(null);
  const currentWorkReply = workReply && workReply.record.conversationId === workConversationId ? workReply : null;
  const conversation = loadedConversation && currentWorkReply && currentWorkReply.record.revision > loadedConversation.revision
    ? currentWorkReply.record : loadedConversation;
  const memory = useProjectMemory();
  const remindersByTurn = useMemo(() => remindersForJarvisTurns(conversation, memory.entries), [conversation, memory.entries]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newDraftSlot, setNewDraftSlot] = useState<string | null>(null);
  const draftKey = selectedId ?? newDraftSlot;
  const [runtime, setRuntime] = useState<JarvisChatRuntimeStatus | null>(null);
  const [drafts, setDrafts] = useState<ReadonlyMap<string | null, ChatDraft>>(() => new Map());
  const draftsRef = useRef(drafts);
  const [voiceState, setVoiceState] = useState(quietVoice);
  const [voice] = useState(() => createChatVoice(() => window, setVoiceState));
  const dictating = voiceState.mode === "starting" || voiceState.mode === "listening" || voiceState.mode === "finishing";
  const [draftStorageUnavailable, setDraftStorageUnavailable] = useState(false);
  const { text: draft, keepLocal, pasteMode } = drafts.get(draftKey) ?? EMPTY_DRAFT;
  // The server bounds context to the current conversation, including for drafts saved by older clients.
  const contextMode: JarvisChatContextMode = conversation ? "conversation" : "none";
  const [initialLoading, setInitialLoading] = useState(true);
  const [historyLoadFailed, setHistoryLoadFailed] = useState(false);
  const [loadingConversationId, setLoadingConversationId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [primaryBusy, setPrimaryBusy] = useState<Pick<BusyOperation, "action" | "conversationId"> | null>(null);
  const [stopBusy, setStopBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expertReviewUnavailable, setExpertReviewUnavailable] = useState(false);
  const [requestedBrief, setRequestedBrief] = useState<string | null>(null);
  const [previewRequest, setPreviewRequest] = useState(0);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  const [copyFeedback, setCopyFeedback] = useState<Readonly<{
    messageId: string;
    status: "copied" | "failed";
  }> | null>(null);
  const [creatorReviewSource, setCreatorReviewSource] = useState<CreatorReviewSource | null>(null);
  const [creatorOperation, setCreatorOperation] = useState<JarvisCreatorHandoffOperation>("create");
  const [creatorProjectTitle, setCreatorProjectTitle] = useState("");
  const [creatorDescription, setCreatorDescription] = useState("");
  const [creatorProjectSummaries, setCreatorProjectSummaries] = useState<readonly CreatorProjectSummary[]>([]);
  const [creatorRevisionProjectId, setCreatorRevisionProjectId] = useState("");
  const [creatorAcknowledged, setCreatorAcknowledged] = useState(false);
  const [creatorHandoffBusy, setCreatorHandoffBusy] = useState(false);
  const [creatorHandoffHistoryBusy, setCreatorHandoffHistoryBusy] = useState(false);
  const [creatorHandoffError, setCreatorHandoffError] = useState<string | null>(null);
  const [creatorHandoffNotice, setCreatorHandoffNotice] = useState<string | null>(null);
  const [creatorHandoffs, setCreatorHandoffs] = useState<readonly JarvisCreatorHandoffSummary[]>([]);
  const [activeCreatorProjection, setActiveCreatorProjection] = useState<JarvisCreatorHandoffProjectProjection | null>(null);
  const [activeCreatorProjectId, setActiveCreatorProjectId] = useState<string | null>(null);
  const [creatorRecoveryReview, setCreatorRecoveryReview] = useState<JarvisCreatorHandoffResumeReview | null>(null);
  const [creatorResumeAcknowledged, setCreatorResumeAcknowledged] = useState(false);
  const [creatorRecoveryAction, setCreatorRecoveryAction] = useState<"review" | "resume" | null>(null);

  const selectedIdRef = useRef<string | null>(null);
  const chatLocationRef = useRef<string | null>(null);
  const loadSequenceRef = useRef(0);
  const primaryBusyRef = useRef(false);
  const stopBusyRef = useRef(false);
  const refreshingRef = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const focusedHomeLocationRef = useRef<string | null>(null);
  const historyRef = useRef<HTMLDetailsElement | null>(null);
  const historySearchRef = useRef<HTMLInputElement | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const turnActionRef = useRef<HTMLButtonElement | null>(null);
  const chatErrorRef = useRef<HTMLDivElement | null>(null);
  const renameButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const deleteInputRef = useRef<HTMLInputElement | null>(null);
  const chatFocusRef = useRef<ChatFocus | null>(null);
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lifecycleStatusRef = useRef<HTMLHeadingElement | null>(null);
  const appliedDraftHandoffRef = useRef<number | null>(null);
  const creatorReviewTitleRef = useRef<HTMLInputElement | null>(null);
  const creatorHandoffStatusRef = useRef<HTMLParagraphElement | null>(null);
  const creatorHandoffOpenerRef = useRef<HTMLButtonElement | null>(null);
  const creatorRecoveryHeadingRef = useRef<HTMLHeadingElement | null>(null);

  // Home submissions have their own slots alongside the ordinary New chat and saved chats.
  const cacheDraft = useCallback((chatId: string | null, value: ChatDraft) => {
    const next = new Map(draftsRef.current);
    if (!value.text && value.contextMode === "none" && !value.keepLocal) next.delete(chatId);
    else next.set(chatId, value);
    draftsRef.current = next;
    setDrafts(next);
  }, []);

  const pinComposerLocation = useCallback((id: string | null, slot: string | null = null) => {
    if (workConversationId !== undefined) return;
    const url = new URL(window.location.href);
    if (id === null && slot) url.searchParams.set("draft", slot.slice(4));
    else url.searchParams.delete("draft");
    if (id === null) {
      url.searchParams.delete("conversation");
      url.searchParams.set("new", "1");
    } else {
      url.searchParams.delete("new");
      url.searchParams.set("conversation", id);
      if (url.hash === "#jarvis-chat-composer") url.hash = "";
    }
    if (url.href !== window.location.href) {
      chatLocationRef.current = chatSelectionKey(url.searchParams);
      window.history.replaceState(window.history.state, "", url);
    }
  }, [workConversationId]);

  const updateDraft = useCallback((chatId: string | null, changes: Partial<ChatDraft>) => {
    const updated = { ...(draftsRef.current.get(chatId) ?? EMPTY_DRAFT), ...changes };
    cacheDraft(chatId, updated);
    if (workConversationId === undefined) {
      updateReviewComposer(chatId ?? "new", changes);
      setDraftStorageUnavailable(!writeComposerDraft(chatId, updated));
      const slot = homeDraftSlot(new URLSearchParams(window.location.search));
      if ((selectedIdRef.current ?? slot) === chatId && (updated.text || updated.keepLocal || updated.contextMode !== "none")) {
        pinComposerLocation(selectedIdRef.current, slot);
      }
    }
  }, [workConversationId, cacheDraft, pinComposerLocation]);

  const editDraft = useCallback((text: string, pasteMode?: ChatDraft["pasteMode"]) => {
    setRequestedBrief(null);
    updateDraft(draftKey, { text, pasteMode });
    setExpertReviewUnavailable(false);
  }, [draftKey, updateDraft]);

  const setDraft = useCallback((text: string) => {
    editDraft(text, text && draftsRef.current.get(draftKey)?.pasteMode ? "reference" : undefined);
  }, [draftKey, editDraft]);
  const composerInput = usePasteAwareInput(draft, pasteMode, (text, mode) => {
    if (!text.trim() && workConversationId !== undefined) setImportedWorkDraft(false);
    editDraft(text, mode);
  }, draftKey);

  useLayoutEffect(() => {
    if (workConversationId !== undefined) return;
    return bindChatVoiceLifecycle(voice.reset);
  }, [voice, workConversationId]);

  useLayoutEffect(() => {
    if (workConversationId !== undefined || initialLoading || (selectedId && conversation?.conversationId !== selectedId)) return;
    const fromReview = restoreReviewComposer(draftKey ?? "new");
    const restored = draftsRef.current.get(draftKey) ?? takeVolatileHomeDraft(newDraftSlot) ?? readComposerDraft(draftKey) ?? fromReview;
    if (!restored) return;
    if (!draftsRef.current.has(draftKey)) cacheDraft(draftKey, restored);
    setDraftStorageUnavailable(!writeComposerDraft(draftKey, restored));
  }, [workConversationId, initialLoading, selectedId, conversation?.conversationId, cacheDraft, draftKey, newDraftSlot]);

  const selectId = useCallback((id: string | null, pin = false, slot: string | null = null) => {
    if (id !== selectedIdRef.current || id === null) voice.reset();
    setRequestedBrief(null);
    selectedIdRef.current = id;
    setSelectedId(id);
    setNewDraftSlot(slot);
    setExpertReviewUnavailable(false);
    if (workConversationId !== undefined) return;
    const url = new URL(window.location.href);
    if (pin || url.searchParams.has("conversation") || url.searchParams.get("new") === "1") pinComposerLocation(id, slot);
  }, [workConversationId, pinComposerLocation, voice]);

  const refreshSummaries = useCallback(async () => {
    const sequence = loadSequenceRef.current;
    const activeId = selectedIdRef.current;
    const next = workConversationId === undefined ? await listJarvisChatConversations() : [];
    if (sequence !== loadSequenceRef.current || activeId !== selectedIdRef.current) {
      return { reconciliationCount: 0 };
    }
    if (!activeId) {
      setSummaries(next);
      return { reconciliationCount: 0 };
    }
    const activeSummary = next.find((entry) => entry.conversationId === activeId);
    if (workConversationId === undefined && (!activeSummary || activeSummary.state === "deleting")) {
      loadSequenceRef.current += 1;
      selectId(null);
      setConversation(null);
      setRenameOpen(false);
      setDeleteOpen(false);
      setSummaries(next);
      return { reconciliationCount: 0 };
    }
    const refreshed = await fetchJarvisChatConversation(activeId);
    const reconciliation = await reconcileJarvisChatRetainedMutations(refreshed);
    if (sequence !== loadSequenceRef.current || activeId !== selectedIdRef.current) {
      return { reconciliationCount: 0 };
    }
    setSummaries(mergeSummary(next, refreshed));
    setConversation(refreshed);
    setRenameValue(refreshed.title);
    return { reconciliationCount: reconciliation.retiredCount };
  }, [selectId, workConversationId]);

  const loadConversation = useCallback(async (id: string) => {
    if (primaryBusyRef.current || stopBusyRef.current || refreshingRef.current) return;
    const origin = document.activeElement;
    const sequence = loadSequenceRef.current + 1;
    loadSequenceRef.current = sequence;
    selectId(id, true);
    setLoadingConversationId(id);
    setConversation(null);
    setError(null);
    setNotice(null);
    setRenameOpen(false);
    setDeleteOpen(false);
    try {
      const next = await fetchJarvisChatConversation(id);
      const reconciliation = await reconcileJarvisChatRetainedMutations(next);
      if (loadSequenceRef.current === sequence && selectedIdRef.current === id) {
        setConversation(next);
        setRenameValue(next.title);
        setSummaries((current) => mergeSummary(current, next));
        if (historyRef.current && window.matchMedia("(max-width: 820px)").matches) {
          historyRef.current.open = false;
        }
        chatFocusRef.current = { origin, target: "status" };
        if (reconciliation.retiredCount > 0) {
          setNotice(`Verified and reconciled ${reconciliation.retiredCount} retained local response ${reconciliation.retiredCount === 1 ? "record" : "records"} from exact durable evidence.`);
        }
      }
    } catch (caught) {
      if (loadSequenceRef.current === sequence && selectedIdRef.current === id) {
        setConversation(null);
        setError(safeErrorMessage(caught));
        chatFocusRef.current = { origin, target: "error" };
      }
    } finally {
      if (loadSequenceRef.current === sequence) setLoadingConversationId(null);
    }
  }, [selectId]);

  const initialize = useCallback(async (preserveSelection = false) => {
    const sequence = loadSequenceRef.current + 1;
    const search = new URLSearchParams(window.location.search);
    if (workConversationId === undefined) chatLocationRef.current = chatSelectionKey(search);
    const linkedId = workConversationId ?? (preserveSelection
      ? selectedIdRef.current
      : search.get("conversation"));
    const keepEmpty = linkedId === null && (preserveSelection || search.get("new") === "1" || !window.location.hash);
    loadSequenceRef.current = sequence;
    if (linkedId !== null) selectId(linkedId);
    else if (keepEmpty) selectId(null, false, homeDraftSlot(search));
    setInitialLoading(true);
    setHistoryLoadFailed(false);
    setConversation(null);
    setError(null);
    try {
      const [historyResult, runtimeResult] = await Promise.allSettled([
        workConversationId === undefined ? listJarvisChatConversations() : [],
        fetchJarvisChatRuntimeStatus(),
      ]);
      if (loadSequenceRef.current !== sequence) return;
      if (runtimeResult.status === "fulfilled") setRuntime(runtimeResult.value);
      else {
        setRuntime(null);
        setError(safeErrorMessage(runtimeResult.reason));
      }
      if (historyResult.status === "rejected") {
        setHistoryLoadFailed(true);
        throw historyResult.reason;
      }
      const nextSummaries = historyResult.value;
      setSummaries(nextSummaries);
      const conversationId = workConversationId ?? (keepEmpty
        ? undefined
        : nextSummaries.find((entry) =>
          entry.state !== "deleting" && (linkedId === null || entry.conversationId === linkedId)
        )?.conversationId);
      if (linkedId !== null && !conversationId) {
        setError("This conversation is unavailable. Choose another conversation from local history or start a new chat.");
        return;
      }
      if (conversationId) {
        selectId(conversationId);
        setLoadingConversationId(conversationId);
        const nextConversation = await fetchJarvisChatConversation(conversationId);
        if (loadSequenceRef.current !== sequence) return;
        if (nextConversation.state === "deleting") {
          setError("This conversation is being deleted. Choose another conversation from local history or start a new chat.");
          return;
        }
        const reconciliation = await reconcileJarvisChatRetainedMutations(nextConversation);
        if (loadSequenceRef.current === sequence && selectedIdRef.current === conversationId) {
          setSummaries(mergeSummary(nextSummaries, nextConversation));
          setConversation(nextConversation);
          setRenameValue(nextConversation.title);
          if (reconciliation.retiredCount > 0) {
            setNotice(`Verified and reconciled ${reconciliation.retiredCount} retained local response ${reconciliation.retiredCount === 1 ? "record" : "records"} from exact durable evidence.`);
          }
        }
      } else {
        selectId(null, false, homeDraftSlot(search));
        setConversation(null);
      }
    } catch (caught) {
      if (loadSequenceRef.current === sequence) setError(safeErrorMessage(caught));
    } finally {
      if (loadSequenceRef.current === sequence) {
        setLoadingConversationId(null);
        setInitialLoading(false);
      }
    }
  }, [selectId, workConversationId]);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  const handleChatLocationChange = useCallback((key: string) => {
    if (chatLocationRef.current === null || chatLocationRef.current === key) return;
    if (key === chatSelectionKey(new URLSearchParams(window.location.search))) void initialize();
  }, [initialize]);

  useEffect(() => {
    const history = historyRef.current;
    if (!history) return;
    const compact = window.matchMedia("(max-width: 820px)");
    const fitHistory = () => { history.open = !compact.matches; };
    fitHistory();
    compact.addEventListener("change", fitHistory);
    return () => compact.removeEventListener("change", fitHistory);
  }, []);

  useEffect(() => {
    if (primaryBusy || stopBusy || loadingConversationId || refreshing || !chatFocusRef.current) return;
    const { origin, target } = chatFocusRef.current;
    chatFocusRef.current = null;
    if (document.activeElement !== origin && document.activeElement !== document.body) return;

    const nextAction = turnActionRef.current;
    const composer = composerRef.current;
    const status = lifecycleStatusRef.current;
    if (target === "next-action" && nextAction && !nextAction.disabled) nextAction.focus();
    else if (target === "next-action" && composer && !composer.disabled) composer.focus();
    else if (target === "rename" && renameButtonRef.current) renameButtonRef.current.focus();
    else if (target === "error" && chatErrorRef.current) chatErrorRef.current.focus();
    else status?.focus();
  }, [loadingConversationId, primaryBusy, refreshing, stopBusy]);

  useEffect(() => {
    if (renameOpen) renameInputRef.current?.focus();
    if (deleteOpen) deleteInputRef.current?.focus();
  }, [renameOpen, deleteOpen]);

  useEffect(() => {
    if (composerFocusRequest === 0) return;
    const frame = globalThis.requestAnimationFrame(() => composerRef.current?.focus());
    return () => globalThis.cancelAnimationFrame(frame);
  }, [composerFocusRequest]);

  useEffect(() => {
    if (workConversationId !== undefined || initialLoading || selectedId !== null) return;
    const location = new URL(window.location.href);
    const wantsComposer = !location.hash || location.hash === "#jarvis-chat-composer";
    if (!wantsComposer || focusedHomeLocationRef.current === location.href ||
      (document.activeElement && document.activeElement !== document.body)) return;
    composerRef.current?.focus({ preventScroll: !location.hash });
    focusedHomeLocationRef.current = location.href;
  }, [workConversationId, initialLoading, selectedId, newDraftSlot]);

  useEffect(() => () => {
    if (copyFeedbackTimerRef.current) clearTimeout(copyFeedbackTimerRef.current);
  }, []);

  useEffect(() => {
    if (!draftHandoff || appliedDraftHandoffRef.current === draftHandoff.id) return;
    appliedDraftHandoffRef.current = draftHandoff.id;
    if (
      draftHandoff.text.length === 0 ||
      draftHandoff.text.length > MAX_MESSAGE_CHARACTERS
    ) {
      setError("The advanced-tool prompt was empty or exceeded the 2,000-character composer limit, so it was not loaded.");
      return;
    }
    if (draft.length > 0 && draft !== draftHandoff.text) {
      setError("The composer already contains an unsent draft. Clear it before loading the advanced-tool prompt; your existing text was preserved.");
      globalThis.requestAnimationFrame(() => composerRef.current?.focus());
      return;
    }
    setDraft(draftHandoff.text);
    setError(null);
    setNotice("A visible advanced-tool prompt was loaded into the composer. Review it before sending; nothing was sent automatically.");
    globalThis.requestAnimationFrame(() => composerRef.current?.focus());
  }, [draft, draftHandoff, setDraft]);

  useEffect(() => {
    if (workConversationId !== undefined) return;
    const conversationId = conversation?.conversationId ?? null;
    setCreatorReviewSource(null);
    setCreatorHandoffError(null);
    setCreatorHandoffNotice(null);
    setActiveCreatorProjection(null);
    setCreatorRecoveryReview(null);
    setCreatorResumeAcknowledged(false);
    setCreatorRecoveryAction(null);
    setCreatorProjectSummaries([]);
    setCreatorRevisionProjectId("");
    if (!conversationId) {
      setCreatorHandoffs([]);
      setActiveCreatorProjectId(null);
      setCreatorHandoffHistoryBusy(false);
      return;
    }
    let active = true;
    setCreatorHandoffHistoryBusy(true);
    listJarvisCreatorHandoffs(conversationId)
      .then((next) => {
        if (!active) return;
        setCreatorHandoffs(next);
        const latestPrepared = next.find(
          (handoff) => handoff.status === "prepared" && handoff.resultingProjectStatus !== null
        );
        setActiveCreatorProjectId((current) =>
          current && next.some(
            (handoff) => handoff.projectId === current && handoff.status === "prepared"
          )
            ? current
            : latestPrepared?.projectId ?? null
        );
      })
      .catch((caught: unknown) => {
        if (!active) return;
        setCreatorHandoffs([]);
        setActiveCreatorProjectId(null);
        setCreatorHandoffError(
          caught instanceof Error
            ? caught.message
            : "Creator handoff history could not be restored. The selected chat remains unchanged."
        );
      })
      .finally(() => {
        if (active) setCreatorHandoffHistoryBusy(false);
      });
    return () => {
      active = false;
    };
  }, [conversation?.conversationId, workConversationId]);

  useEffect(() => {
    if (!creatorReviewSource || creatorOperation !== "revise") return;
    let active = true;
    listCreatorProjectSummaries(256)
      .then((next) => {
        if (active) setCreatorProjectSummaries(next);
      })
      .catch((caught: unknown) => {
        if (active) {
          setCreatorProjectSummaries([]);
          setCreatorHandoffError(
            caught instanceof Error
              ? caught.message
              : "Eligible Website Creator projects could not be loaded. No revision target was selected."
          );
        }
      });
    return () => {
      active = false;
    };
  }, [creatorOperation, creatorReviewSource]);

  const refreshWorkspace = useCallback(async (focusOnCompletion = false) => {
    if (primaryBusyRef.current || stopBusyRef.current || refreshingRef.current || initialLoading) return;
    const origin = document.activeElement;
    refreshingRef.current = true;
    setRefreshing(true);
    setError(null);
    setNotice(null);
    try {
      const [historyResult, runtimeResult] = await Promise.allSettled([
        refreshSummaries(),
        fetchJarvisChatRuntimeStatus(),
      ]);
      setRuntime(runtimeResult.status === "fulfilled" ? runtimeResult.value : null);
      if (historyResult.status === "rejected") throw historyResult.reason;
      setHistoryLoadFailed(false);
      if (runtimeResult.status === "rejected") throw runtimeResult.reason;
      const result = historyResult.value;
      setNotice(result.reconciliationCount > 0
        ? `Local history refreshed and ${result.reconciliationCount} retained response ${result.reconciliationCount === 1 ? "record was" : "records were"} reconciled from exact durable evidence.`
        : "Local chats refreshed.");
      if (focusOnCompletion) chatFocusRef.current = { origin, target: "next-action" };
    } catch (caught) {
      setError(safeErrorMessage(caught));
      if (focusOnCompletion) chatFocusRef.current = { origin, target: "error" };
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [initialLoading, refreshSummaries]);

  const applyMutationResult = useCallback(
    async (
      result: JarvisChatActionResult,
      action: ResultAction,
      successMessage: string,
      options: Readonly<{ forceSelect?: boolean }> = {}
    ) => {
      const evidenceMessage = "deleted" in result
        ? ` Deletion audit ${result.deletionAuditId}; tombstone digest ${result.tombstoneDigest.slice(0, 12)}...; completed ${formatTimestamp(result.deletedAt)}. Linked local AI text was removed. Saved memories, projects, browser data, exports and backups may still contain copies.`
        : "";
      if ("deleted" in result) {
        updateDraft(result.conversationId, EMPTY_DRAFT);
        setSummaries((current) =>
          current.filter((entry) => entry.conversationId !== result.conversationId)
        );
        if (selectedIdRef.current === result.conversationId) {
          selectId(null);
          setConversation(null);
        }
      } else {
        const next = result.conversation;
        setSummaries((current) => mergeSummary(current, next));
        if (options.forceSelect) selectId(next.conversationId);
        if (options.forceSelect || selectedIdRef.current === next.conversationId) {
          setConversation((current) =>
            current?.conversationId === next.conversationId && current.revision > next.revision
              ? current
              : next
          );
          setRenameValue(next.title);
        }
      }
      const exactSuccessMessage = mutationNotice(action, result, successMessage);
      const completionNotice = result.replayed
        ? `${exactSuccessMessage} The exact request was safely replayed.${evidenceMessage}`
        : `${exactSuccessMessage}${evidenceMessage}`;
      setNotice(completionNotice);
      try {
        await refreshSummaries();
      } catch {
        setNotice(`${completionNotice} Conversation history will refresh on the next load.`);
      }
    },
    [refreshSummaries, selectId, updateDraft]
  );

  const performPrimary = useCallback(
    async (
      operation: BusyOperation,
      request: () => Promise<JarvisChatActionResult>,
      successMessage: string,
      options: Readonly<{ forceSelect?: boolean }> = {}
    ) => {
      if (primaryBusyRef.current || stopBusyRef.current || refreshingRef.current) return false;
      const origin = document.activeElement;
      const resultFocus: ChatFocus = {
        origin,
        target: operation.action === "rename-conversation" ? "rename" : "next-action",
      };
      primaryBusyRef.current = true;
      setPrimaryBusy(operation);
      setError(null);
      setNotice(null);
      const sentDraftKey = operation.conversationId ?? newDraftSlot;
      const sentDraft = workConversationId === undefined && (operation.action === "create" || operation.action === "append-turn")
        ? draftsRef.current.get(sentDraftKey) : undefined;
      const clearConfirmedDraft = () => {
        if (sentDraft && draftsRef.current.get(sentDraftKey) === sentDraft) {
          updateDraft(sentDraftKey, EMPTY_DRAFT);
        }
      };
      try {
        const result = await request();
        clearConfirmedDraft();
        await applyMutationResult(result, operation.action, successMessage, options);
        if (workConversationId === undefined) chatFocusRef.current ??= resultFocus;
        return result;
      } catch (caught) {
        if (operation.conversationId && selectedIdRef.current === operation.conversationId) {
          try {
            const refreshed = await fetchJarvisChatConversation(operation.conversationId);
            const reconciliation = await reconcileJarvisChatRetainedMutations(refreshed);
            if (selectedIdRef.current !== operation.conversationId) return false;
            setConversation(refreshed);
            setSummaries((current) => mergeSummary(current, refreshed));
            if (reconciliation.retiredSignatures.includes(operation.signature)) {
              clearConfirmedDraft();
              setError(null);
              setNotice(`${mutationNotice(operation.action, { conversation: refreshed, replayed: true, responseStatus: 200 }, successMessage)} The original response was recovered from exact durable local evidence.`);
              if (workConversationId === undefined) chatFocusRef.current ??= resultFocus;
              return { conversation: refreshed, replayed: true, responseStatus: 200 } as const;
            }
          } catch {
            // Preserve the bounded API error; Refresh remains available.
          }
        }
        setError(safeErrorMessage(caught));
        if (workConversationId === undefined) chatFocusRef.current = { origin, target: "error" };
        return false;
      } finally {
        primaryBusyRef.current = false;
        setPrimaryBusy(null);
      }
    },
    [applyMutationResult, updateDraft, workConversationId, newDraftSlot]
  );

  const recoverDeletingSummary = useCallback(
    (summary: JarvisChatConversationSummary) => {
      if (summary.state !== "deleting") return;
      const input = {
        action: "recover-turn",
        expectedRevision: summary.revision,
      } as const;
      void performPrimary(
        {
          action: "recover-turn",
          conversationId: summary.conversationId,
          signature: buildJarvisChatMutationSignature(summary.conversationId, input),
        },
        () => actOnJarvisChatConversation(summary.conversationId, input),
        "Interrupted confirmed deletion completed from its exact durable intent."
      );
    },
    [performPrimary]
  );

  const displayReplyRecord = useCallback((record: JarvisChatConversation) => {
    setSummaries((current) => {
      const previous = current.find(entry => entry.conversationId === record.conversationId);
      return previous && previous.revision > record.revision ? current : mergeSummary(current, record);
    });
    if (selectedIdRef.current === record.conversationId) {
      setConversation((current) => current?.conversationId === record.conversationId && current.revision > record.revision ? current : record);
    }
  }, []);

  const activeExecutionId = primaryBusy?.action === "execute-turn" ? primaryBusy.conversationId :
    workConversationId !== undefined && (currentWorkReply?.pending || conversation?.state === "executing" || conversation?.state === "stopping")
      ? workConversationId : null;

  useEffect(() => {
    if (!activeExecutionId) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const next = await fetchJarvisChatConversation(activeExecutionId);
        if (disposed) return;
        displayReplyRecord(next);
      } catch {
        // The original execution request owns user-visible error handling.
      }
      if (!disposed) timer = setTimeout(poll, 650);
    };
    timer = setTimeout(poll, 350);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeExecutionId, displayReplyRecord]);

  const currentTurn = latestTurn(conversation);
  const currentTurnId = currentTurn?.turnId;
  const latestResponseId = currentTurn?.assistantMessage?.messageId;
  useEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  }, [currentTurnId, latestResponseId]);

  const globalBusy = primaryBusy !== null || stopBusy || Boolean(workReply?.pending);
  const synchronizing = loadingConversationId !== null || refreshing;
  const mutationLocked = initialLoading || globalBusy || synchronizing || creatorHandoffBusy;
  const creatorReviewControlsLockReasonId = creatorHandoffBusy
    ? CREATOR_HANDOFF_BUSY_REASON_ID
    : mutationLocked
      ? GLOBAL_BUSY_REASON_ID
      : null;
  const lockedActivity = primaryBusy
    ? readableAction(primaryBusy.action).toLowerCase()
    : creatorHandoffBusy
      ? "the exact Website Creator handoff finishes"
    : stopBusy
      ? "the stop request finishes"
      : synchronizing
        ? "the selected local conversation is synchronized"
        : "local conversation history loads";
  const appendable = conversation === null || (
    TERMINAL_STATES.has(conversation.state) &&
    conversation.pendingOperation === null &&
    conversation.turns.length < MAX_TURNS
  );
  let composerBlockedReason: string | null = null;
  if (initialLoading || synchronizing) composerBlockedReason = "You can write a message once the chat finishes loading.";
  else if (primaryBusy?.action === "execute-turn" || conversation?.state === "executing") composerBlockedReason = "You can write another message after the local response finishes running.";
  else if (globalBusy) composerBlockedReason = "You can write a message after the current action finishes.";
  else if (creatorHandoffBusy) composerBlockedReason = "You can write a message after the Website Creator handoff finishes.";
  else if (selectedId !== null && conversation === null) composerBlockedReason = "Refresh the selected chat or start a new one to write a message.";
  else if (conversation && conversation.turns.length >= MAX_TURNS) composerBlockedReason = `This chat has reached ${MAX_TURNS} turns. Start a new chat to continue.`;
  else if (conversation?.pendingOperation) composerBlockedReason = "Recover the interrupted action before sending another message.";
  else if (!appendable) composerBlockedReason = "Finish or cancel the current turn before sending another message.";
  useLayoutEffect(() => {
    if (dictating && composerBlockedReason) voice.reset();
  }, [composerBlockedReason, dictating, voice]);
  const draftIsEmpty = draft.trim().length === 0;
  const codingTrialDraft = requestsCodingTrial(draft);
  const clockDraft = !pasteMode && clockAnswer(draft) !== null;
  const localShotDraft = workConversationId === undefined && isParisDogClipBrief(draft);
  const specialistDraft = workConversationId === undefined && !pasteMode && !codingTrialDraft && !localShotDraft &&
    requestsSpecialists(draft);
  const showLocalChoice = keepLocal || planReplies || Boolean(brainPolicy?.available && brainPolicy.enabled);
  const sendDisabled = composerBlockedReason !== null || draftIsEmpty || routing.saving;
  const sendReason = routing.saving ? "Saving your model settings." : "Write a message before sending.";
  const expertReviewTooLong = draft.length > REVIEW_QUESTION_LIMIT;
  const expertReviewDisabled = sendDisabled || expertReviewTooLong;
  const exactRunBinding = currentTurn?.runBinding ?? null;
  const runtimeLoading = initialLoading || refreshing;
  const runtimeUnavailableLabel = runtimeLoading ? "Loading…" : "Unavailable";
  const newTurnModel = runtime?.runtimeModel ?? runtimeUnavailableLabel;
  const sendRuntimeHelp = runtime === null
    ? runtimeLoading ? "Checking local reply settings…" : "Local reply settings are unavailable. Refresh local chats to check again."
    : runtime.killSwitchEngaged || !runtime.executionPermittedByPolicy
      ? "Local replies are paused. You can still save a message for review."
      : planReplies && !keepLocal ? "Vivienne checks memory first, then uses Sol for everyday questions or Astra for harder reasoning."
      : `Send requests one reply from ${runtime.runtimeModel} on this device. Ollama checks model availability when the reply runs.`;
  const executionReason = runtime === null
    ? "Execution is unavailable until the local runtime boundary has loaded."
    : runtime.killSwitchEngaged
      ? "Execution is unavailable because the local safety kill switch is engaged."
      : !runtime.executionPermittedByPolicy
        ? "Execution is unavailable under the current local execution policy."
        : mutationLocked
          ? `Execution is unavailable while ${lockedActivity}.`
          : null;
  const eligibleRevisionProjects = creatorProjectSummaries.filter(
    (item) =>
      item.status === "ready" &&
      item.latestArtifactRevision !== null &&
      item.latestManifestDigest !== null &&
      item.latestAggregateDigest !== null &&
      item.latestValidationDigest !== null &&
      item.explicitRevisionCount < 2
  );
  const selectedRevisionProject = creatorRevisionProjectId
    ? eligibleRevisionProjects.find((item) => item.projectId === creatorRevisionProjectId) ?? null
    : null;
  const creatorSourceStillExact = Boolean(
    creatorReviewSource &&
    conversation &&
    creatorReviewSource.conversationId === conversation.conversationId &&
    creatorReviewSource.conversationRevision === conversation.revision &&
    conversation.turns.some(
      (turn) =>
        turn.turnId === creatorReviewSource.turnId &&
        turn.userMessage.messageId === creatorReviewSource.messageId &&
        turn.userMessage.textDigest === creatorReviewSource.messageDigest &&
        turn.userMessage.text === creatorReviewSource.messageText
    )
  );
  const creatorReviewDisabledReason = creatorHandoffBusy
    ? "The reviewed creator handoff is frozen while the exact server request finishes."
    : mutationLocked
      ? `Creator handoff is unavailable while ${lockedActivity}.`
      : !creatorSourceStillExact
        ? "The source chat changed after this review opened. Close it and select the exact user message again."
        : creatorOperation === "revise" && !selectedRevisionProject
          ? "Choose one eligible Website Creator project and review its exact current validated artifact revision."
          : !creatorProjectTitle.trim()
            ? "Enter a project title before preparing the creator plan."
            : creatorProjectTitle.trim().length > MAX_TITLE_CHARACTERS
              ? `Project titles are limited to ${MAX_TITLE_CHARACTERS} characters.`
              : !creatorDescription.trim()
                ? "Enter a visible creator brief before preparing the plan."
                : creatorDescription.trim().length > MAX_MESSAGE_CHARACTERS
                  ? `Creator briefs are limited to ${MAX_MESSAGE_CHARACTERS} characters.`
                  : !creatorAcknowledged
                    ? "Confirm that you reviewed this exact visible brief and understand that approval and execution remain separate."
                    : null;
  const creatorRecoveryDisabledReason = creatorHandoffBusy
    ? creatorRecoveryAction === "review"
      ? "The exact persisted Website Creator request is being revealed for review."
      : "The exact acknowledged Website Creator handoff is being resumed."
    : !creatorRecoveryReview
      ? "Review the exact persisted Website Creator request before resuming it."
      : !creatorRecoveryReview.resumable
        ? creatorRecoveryReview.status === "prepared"
          ? "This handoff is already prepared; open its Creator controls instead."
          : "This handoff failed safely and cannot be resumed."
        : !creatorResumeAcknowledged
          ? "Confirm that you reviewed the exact persisted request before resuming its plan preparation."
          : null;

  const openCreatorReview = (
    turn: JarvisChatTurn,
    opener: HTMLButtonElement
  ) => {
    if (!conversation || mutationLocked || creatorHandoffBusy) return;
    creatorHandoffOpenerRef.current = opener;
    setCreatorReviewSource({
      conversationId: conversation.conversationId,
      conversationRevision: conversation.revision,
      turnId: turn.turnId,
      messageId: turn.userMessage.messageId,
      messageDigest: turn.userMessage.textDigest,
      messageText: turn.userMessage.text,
    });
    setCreatorOperation("create");
    setCreatorProjectTitle(conversation.title.slice(0, MAX_TITLE_CHARACTERS));
    setCreatorDescription(turn.userMessage.text);
    setCreatorRevisionProjectId("");
    setCreatorAcknowledged(false);
    setCreatorHandoffError(null);
    setCreatorHandoffNotice(null);
    globalThis.requestAnimationFrame(() => creatorReviewTitleRef.current?.focus());
  };

  const closeCreatorReview = () => {
    if (creatorHandoffBusy) return;
    setCreatorReviewSource(null);
    setCreatorRevisionProjectId("");
    setCreatorAcknowledged(false);
    globalThis.requestAnimationFrame(() => creatorHandoffOpenerRef.current?.focus());
  };

  const changeCreatorOperation = (operation: JarvisCreatorHandoffOperation) => {
    if (creatorHandoffBusy) return;
    setCreatorOperation(operation);
    setCreatorRevisionProjectId("");
    setCreatorAcknowledged(false);
    if (operation === "create") {
      setCreatorProjectTitle(conversation?.title.slice(0, MAX_TITLE_CHARACTERS) ?? "");
    } else {
      setCreatorProjectTitle("");
    }
  };

  const selectRevisionProject = (projectId: string) => {
    setCreatorRevisionProjectId(projectId);
    const selected = eligibleRevisionProjects.find((item) => item.projectId === projectId);
    setCreatorProjectTitle(selected?.projectTitle ?? "");
    setCreatorAcknowledged(false);
  };

  const submitCreatorHandoff = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const source = creatorReviewSource;
    const activeConversation = conversation;
    const target = selectedRevisionProject;
    if (
      !source ||
      !activeConversation ||
      creatorReviewDisabledReason !== null ||
      creatorHandoffBusy
    ) return;
    const projectTitle = creatorProjectTitle.trim();
    const description = creatorDescription.trim();
    setCreatorHandoffBusy(true);
    setCreatorHandoffError(null);
    setCreatorHandoffNotice(null);
    try {
      const common = {
        conversationId: source.conversationId,
        expectedConversationRevision: source.conversationRevision,
        sourceTurnId: source.turnId,
        sourceMessageId: source.messageId,
        sourceMessageDigest: source.messageDigest,
        creatorKind: "website-browser-app" as const,
        projectTitle,
        description,
        acknowledgement: true as const,
      };
      let input: JarvisCreatorHandoffPrepareInput;
      if (creatorOperation === "create") {
        input = { ...common, operation: "create" };
      } else {
        if (!target) {
          throw new Error("Choose the exact validated Website Creator project again.");
        }
        const exactProject = await fetchCreatorProject(target.projectId);
        const exactManifest = exactProject.exportManifest;
        const exactMaterialization = exactProject.materializations.find(
          (item) => item.artifactRevision === target.latestArtifactRevision
        );
        const exactRunBindingsDigest = await hashCreatorCanonicalJsonInBrowser(
          exactProject.runBindings
        );
        if (
          exactProject.identity.projectId !== target.projectId ||
          exactProject.identity.projectTitle !== projectTitle ||
          exactProject.identity.creatorKind !== "website-browser-app" ||
          exactProject.status !== "ready" ||
          exactProject.stateRevision !== target.stateRevision ||
          exactProject.validation?.valid !== true ||
          !exactManifest ||
          exactManifest.artifactRevision !== target.latestArtifactRevision ||
          exactManifest.manifestDigest !== target.latestManifestDigest ||
          exactManifest.aggregateDigest !== target.latestAggregateDigest ||
          exactManifest.validationDigest !== target.latestValidationDigest ||
          !exactMaterialization ||
          exactMaterialization.aggregateDigest !== target.latestAggregateDigest ||
          exactMaterialization.validationDigest !== target.latestValidationDigest ||
          exactRunBindingsDigest !== target.sourceRunBindingsDigest ||
          exactProject.runBindings.length !== target.sourceRunBindingCount ||
          exactProject.revisionRequests.length !== target.explicitRevisionCount ||
          exactProject.revisionRequests.length >= 2
        ) {
          throw new Error(
            "The selected Website Creator project changed after review. No revision handoff was prepared; choose its exact current validated artifact again."
          );
        }
        input = {
          ...common,
          operation: "revise",
          sourceProjectId: exactProject.identity.projectId,
          sourceProjectStatus: "ready",
          sourceProjectStateRevision: exactProject.stateRevision,
          sourceArtifactRevision: exactManifest.artifactRevision,
          sourceManifestDigest: exactManifest.manifestDigest,
          sourceAggregateDigest: exactMaterialization.aggregateDigest,
          sourceValidationDigest: exactMaterialization.validationDigest,
          sourceRunBindingsDigest: exactRunBindingsDigest,
          sourceRunBindingCount: exactProject.runBindings.length,
          sourceExplicitRevisionCount: exactProject.revisionRequests.length,
        };
      }
      const result = await prepareJarvisCreatorHandoff(input);
      setActiveCreatorProjection(result.project);
      setActiveCreatorProjectId(result.project.projectId);
      setCreatorReviewSource(null);
      setCreatorAcknowledged(false);
      setCreatorHandoffNotice(
        result.replayed
          ? "The exact reviewed Website Creator handoff was safely replayed. No project, approval, or provider run was duplicated."
          : creatorOperation === "create"
            ? "The exact reviewed brief prepared a server-owned creator plan. No provider run exists; review and approve the plan separately below."
            : "The exact reviewed brief prepared a revision plan for the selected validated artifact. No provider run exists; review and approve the revision plan separately below."
      );
      try {
        setCreatorHandoffs(await listJarvisCreatorHandoffs(source.conversationId));
      } catch (caught) {
        setCreatorHandoffError(
          caught instanceof Error
            ? `The Creator plan was prepared, but its conversation history could not be refreshed: ${caught.message}`
            : "The Creator plan was prepared, but its conversation history could not be refreshed."
        );
      }
      globalThis.requestAnimationFrame(() => creatorHandoffStatusRef.current?.focus());
    } catch (caught) {
      setCreatorHandoffError(
        caught instanceof Error
          ? caught.message
          : "The Website Creator handoff failed safely. No approval or execution occurred."
      );
    } finally {
      setCreatorHandoffBusy(false);
    }
  };

  const reviewPreparingCreatorHandoff = async (
    handoff: JarvisCreatorHandoffSummary
  ) => {
    const conversationId = conversation?.conversationId;
    if (
      !conversationId ||
      handoff.conversationId !== conversationId ||
      handoff.status !== "preparing" ||
      mutationLocked
    ) return;
    setCreatorHandoffBusy(true);
    setCreatorRecoveryAction("review");
    setCreatorRecoveryReview(null);
    setCreatorResumeAcknowledged(false);
    setCreatorHandoffError(null);
    setCreatorHandoffNotice(null);
    try {
      const review = await reviewJarvisCreatorHandoff({
        conversationId,
        handoffId: handoff.handoffId,
        expectedHandoffRecordDigest: handoff.recordDigest,
      });
      setActiveCreatorProjection(null);
      setActiveCreatorProjectId(null);
      setCreatorRecoveryReview(review);
      setCreatorHandoffNotice(
        review.resumable
          ? "The exact persisted request is visible below. Review it and separately acknowledge Resume; no project, provider run, approval, or execution occurred."
          : review.status === "prepared"
            ? "This handoff completed before review. Refresh its history and open the prepared Creator controls."
            : "This handoff failed safely and cannot be resumed. No approval or execution occurred."
      );
      if (!review.resumable) {
        try {
          setCreatorHandoffs(await listJarvisCreatorHandoffs(conversationId));
        } catch (caught) {
          setCreatorHandoffError(
            caught instanceof Error
              ? `The exact request was reviewed, but its history could not be refreshed: ${caught.message}`
              : "The exact request was reviewed, but its history could not be refreshed."
          );
        }
      }
      globalThis.requestAnimationFrame(() => creatorRecoveryHeadingRef.current?.focus());
    } catch (caught) {
      setCreatorHandoffError(
        caught instanceof Error
          ? caught.message
          : "The exact persisted Website Creator request could not be reviewed safely."
      );
    } finally {
      setCreatorRecoveryAction(null);
      setCreatorHandoffBusy(false);
    }
  };

  const resumePreparingCreatorHandoff = async () => {
    const conversationId = conversation?.conversationId;
    const review = creatorRecoveryReview;
    if (
      !conversationId ||
      !review ||
      !review.resumable ||
      !creatorResumeAcknowledged ||
      creatorHandoffBusy
    ) return;
    setCreatorHandoffBusy(true);
    setCreatorRecoveryAction("resume");
    setCreatorHandoffError(null);
    setCreatorHandoffNotice(null);
    try {
      const result = await resumeJarvisCreatorHandoff({
        conversationId,
        handoffId: review.handoffId,
        expectedHandoffRecordDigest: review.recordDigest,
        reviewedRequestDigest: review.reviewedRequest.handoffRequestDigest,
      });
      setActiveCreatorProjection(result.project);
      setActiveCreatorProjectId(result.project.projectId);
      setCreatorRecoveryReview(null);
      setCreatorResumeAcknowledged(false);
      setCreatorHandoffNotice(
        result.replayed
          ? "The exact acknowledged Website Creator resume was safely replayed. No project, approval, or provider run was duplicated."
          : "The exact acknowledged handoff resumed and prepared its Creator plan. Review and approval remain separate; no provider ran."
      );
      try {
        setCreatorHandoffs(await listJarvisCreatorHandoffs(conversationId));
      } catch (caught) {
        setCreatorHandoffError(
          caught instanceof Error
            ? `The Creator plan was prepared, but its history could not be refreshed: ${caught.message}`
            : "The Creator plan was prepared, but its history could not be refreshed."
        );
      }
      globalThis.requestAnimationFrame(() => creatorHandoffStatusRef.current?.focus());
    } catch (caught) {
      setCreatorHandoffError(
        caught instanceof Error
          ? caught.message
          : "The Website Creator resume was not confirmed. The exact reviewed evidence remains available for a safe explicit retry."
      );
    } finally {
      setCreatorRecoveryAction(null);
      setCreatorHandoffBusy(false);
    }
  };

  const startNewChat = () => {
    if (primaryBusyRef.current || stopBusyRef.current || refreshingRef.current || initialLoading) return;
    if (historyRef.current && window.matchMedia("(max-width: 820px)").matches) historyRef.current.open = false;
    loadSequenceRef.current += 1;
    selectId(null, true);
    setConversation(null);
    setLoadingConversationId(null);
    setError(null);
    setNotice(null);
    setRenameOpen(false);
    setDeleteOpen(false);
    setCopyFeedback(null);
    setComposerFocusRequest((current) => current + 1);
  };

  const copyAssistantResponse = async (messageId: string, text: string) => {
    try {
      if (!globalThis.navigator?.clipboard) throw new Error("Clipboard access is unavailable.");
      await globalThis.navigator.clipboard.writeText(text);
      setCopyFeedback({ messageId, status: "copied" });
    } catch {
      setCopyFeedback({ messageId, status: "failed" });
    }
    if (copyFeedbackTimerRef.current) clearTimeout(copyFeedbackTimerRef.current);
    copyFeedbackTimerRef.current = setTimeout(() => setCopyFeedback(null), 3_000);
  };

  const focusReply = () => {
    if (composerBlockedReason !== null) return;
    setComposerFocusRequest((current) => current + 1);
  };

  const runSubmittedReply = async (saved: JarvisChatConversation) => {
    const { conversationId } = saved;
    if (primaryBusyRef.current || selectedIdRef.current !== conversationId) return;
    if (!runtime || runtime.killSwitchEngaged || !runtime.executionPermittedByPolicy) {
      setError(`Your message was saved. ${sendRuntimeHelp}`);
      return;
    }
    primaryBusyRef.current = true;
    setPrimaryBusy({ action: "execute-turn", conversationId });
    setNotice(null);
    try {
      const reply = await runJarvisWorkReply(saved, displayReplyRecord);
      displayReplyRecord(reply);
      if (selectedIdRef.current === conversationId) {
        const failure = latestTurn(reply)?.safeFailureMessage;
        if (failure) setError(failure);
        else setNotice(STATE_LABELS[reply.state]);
      }
    } catch (caught) {
      // A lost response can follow a completed action. Refresh the record without repeating the run.
      const fresh = await fetchJarvisChatConversation(conversationId).catch(() => null);
      if (fresh) displayReplyRecord(fresh);
      if (selectedIdRef.current === conversationId) setError(safeErrorMessage(caught));
    } finally {
      primaryBusyRef.current = false;
      setPrimaryBusy(null);
    }
  };

  const workEmailLocal = workConversationId !== undefined && (importedWorkDraft || Boolean(parseEmailDraftForDisplay(draft)) ||
    Boolean(conversation?.turns.some(turn => turn.userMessage.gmailSource || parseEmailDraftForDisplay(turn.userMessage.text))));

  const submitMessage = async (reviewOnly = false, specialistBrief = false) => {
    const message = draft.trim();
    if (sendDisabled || !message) return;
    voice.reset();
    let mode = workConversationId !== undefined ? workTurnMode(routing, keepLocal || workEmailLocal) :
      keepLocal ? "local-only" as const : brainModeReady ? "on" as const : undefined;
    if (!mode && clockDraft && !reviewOnly && !specialistBrief) mode = "local-only";
    let profile = workPlanProfile(routing, mode);
    if (workConversationId !== undefined) {
      const previous = workAttempt.current;
      if (previous?.message === message) {
        if (previous.mode === "on" && (mode !== "on" || previous.profile !== profile)) {
          setError("The routing setting changed after this save. Refresh the chat to see the saved turn, or edit your draft.");
          return;
        }
        mode = previous.mode;
        profile = previous.profile;
      }
      workAttempt.current = { message, mode, profile };
    }
    const brainRequest = specialistBrief ? { specialistBrief: true as const }
      : reviewOnly || !mode ? {} : { brainMode: mode, ...(profile && { planProfileId: profile }) };
    let completed: JarvisChatActionResult | false;
    if (!conversation) {
      const input = { message, ...(pasteMode && { pasteMode }), ...brainRequest };
      completed = await performPrimary(
        {
          action: "create",
          conversationId: null,
          signature: buildJarvisChatMutationSignature(null, input),
        },
        () => createJarvisChatConversation(input),
        "Message ready for review.",
        { forceSelect: true }
      );
    } else {
      const expectedRevision = conversation.revision;
      const conversationId = conversation.conversationId;
      const gmailSource = getWorkEmailSource?.(message);
      const input = {
        action: "append-turn",
        expectedRevision,
        message,
        ...(pasteMode && { pasteMode }),
        contextMode: "conversation",
        ...brainRequest,
        ...(gmailSource && { gmailSource }),
      } as const;
      completed = await performPrimary(
        {
          action: "append-turn",
          conversationId,
          signature: buildJarvisChatMutationSignature(conversationId, input),
        },
        () => actOnJarvisChatConversation(conversationId, input),
        "Message ready for review with recent chat context."
      );
    }
    if (completed && workConversationId !== undefined) {
      workAttempt.current = null;
      setImportedWorkDraft(false);
      updateDraft(selectedId, EMPTY_DRAFT);
    }
    const calculated = completed && "conversation" in completed &&
      latestTurn(completed.conversation)?.brainRouting?.resultOrigin === "local-clock";
    if (brainModeReady && !specialistBrief && !calculated) routing.reload();
    if (!completed || !("conversation" in completed) || reviewOnly || specialistBrief) return;
    const next = completed.conversation;
    if (next.state !== "awaiting_approval" && next.state !== "approved") return;
    const turn = latestTurn(next);
    const ordinal = (conversation?.turns.length ?? 0) + 1;
    if ((conversation && (next.conversationId !== conversation.conversationId || next.revision <= conversation.revision)) ||
        next.turns.length !== ordinal || next.turns.at(-2)?.turnId !== conversation?.currentTurnId ||
        !turn || turn.turnId !== next.currentTurnId || turn.ordinal !== ordinal ||
        turn.contextMode !== contextMode || turn.userMessage.text !== normalizeJarvisChatUserMessage(message)) {
      setError("This conversation changed while your message was being saved. Refresh to see the latest turn.");
      return;
    }
    if (turn.brainRouting?.decision?.route === "teacher") return;
    if (onWorkReply) onWorkReply(next);
    else await runSubmittedReply(next);
  };

  const submitComposer = () => {
    if (sendDisabled) return;
    if (localShotDraft) {
      voice.reset();
      setRequestedBrief(draft);
      setPreviewRequest(request => request + 1);
    } else {
      void submitMessage(false, specialistDraft);
    }
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submitComposer();
  };

  const reviewSource = draftKey ?? "new";
  const reviewHref = expertReviewHref(reviewSource);
  const rememberReviewOrigin = () => {
    rememberReviewComposer(reviewSource, { text: draft, contextMode, keepLocal, pasteMode });
    pinComposerLocation(selectedId, newDraftSlot);
  };
  const openReviewAccounts = () => {
    rememberReviewOrigin();
    // Account management retains the private composer in memory only.
    writeComposerDraft(draftKey, null);
  };

  const openExpertReview = () => {
    if (expertReviewDisabled) return;
    voice.reset();
    if (!storeExpertReviewQuestion(reviewSource, { text: draft, contextMode, keepLocal, pasteMode })) {
      setExpertReviewUnavailable(true);
      return;
    }
    setExpertReviewUnavailable(false);
    rememberReviewOrigin();
    router.push(expertReviewHref(reviewSource, true));
  };

  const performConversationAction = (
    action: Exclude<PrimaryAction, "create" | "append-turn" | "stop-turn">,
    buildInput: (active: JarvisChatConversation) => Parameters<typeof actOnJarvisChatConversation>[1],
    successMessage: string
  ) => {
    if (!conversation) return Promise.resolve(false);
    const active = conversation;
    const input = buildInput(active);
    return performPrimary(
      {
        action,
        conversationId: active.conversationId,
        signature: buildJarvisChatMutationSignature(active.conversationId, input),
      },
      () => actOnJarvisChatConversation(active.conversationId, input),
      successMessage
    );
  };

  const stopExecution = async () => {
    if (!conversation || stopBusyRef.current || refreshingRef.current || conversation.state !== "executing") return;
    const active = conversation;
    const origin = document.activeElement;
    stopBusyRef.current = true;
    setStopBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await actOnJarvisChatConversation(active.conversationId, {
        action: "stop-turn",
        expectedRevision: active.revision,
      });
      await applyMutationResult(
        result,
        "stop-turn",
        "Stop requested. An in-flight local request may continue, but its output will not be added."
      );
      if (workConversationId === undefined) chatFocusRef.current = { origin, target: "next-action" };
    } catch (caught) {
      setError(safeErrorMessage(caught));
      if (workConversationId === undefined) chatFocusRef.current = { origin, target: "error" };
    } finally {
      stopBusyRef.current = false;
      setStopBusy(false);
    }
  };

  const runBoundAction = (action: "approve-turn" | "execute-turn") => {
    if (!exactRunBinding || mutationLocked || (action === "execute-turn" && executionReason)) return;
    void performConversationAction(action, (active) => ({
      action,
      expectedRevision: active.revision,
      approvalScopeHash: exactRunBinding.approvalScopeHash,
      acknowledgement: true,
    }), action === "approve-turn"
      ? "Approved. Choose Execute one response when you’re ready."
      : "One bounded local response attempt completed.");
  };

  const cancelTurn = () => {
    if (mutationLocked) return;
    void performConversationAction("cancel-turn", (active) => ({
      action: "cancel-turn",
      expectedRevision: active.revision,
      reason: "Canceled by the local operator before execution.",
    }), conversation?.state === "approved"
      ? "Approved turn canceled before provider execution."
      : "Turn canceled before provider execution.");
  };

  const recoverTurn = () => {
    if (mutationLocked || !conversation?.pendingOperation) return;
    void performConversationAction("recover-turn", (active) => ({
      action: "recover-turn",
      expectedRevision: active.revision,
    }), "Interrupted local action reconciled from durable evidence.");
  };

  const saveRename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!conversation) return;
    const title = renameValue.trim();
    const active = conversation;
    if (!title || title === active.title || title.length > MAX_TITLE_CHARACTERS) return;
    void performConversationAction(
      "rename-conversation",
      () => ({
        action: "rename-conversation",
        expectedRevision: active.revision,
        title,
      }),
      "Chat renamed locally."
    ).then((completed) => {
      if (completed) setRenameOpen(false);
    });
  };

  const confirmDelete = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!conversation || deleteConfirmation !== DELETE_CONFIRMATION) return;
    const active = conversation;
    void performConversationAction(
      "delete-conversation",
      () => ({
        action: "delete-conversation",
        expectedRevision: active.revision,
        confirmationConversationId: active.conversationId,
      }),
      "Local conversation deleted."
    ).then((completed) => {
      if (completed) {
        setDeleteOpen(false);
        setDeleteConfirmation("");
      }
    });
  };

  const renameInvalidReason = mutationLocked
    ? `Rename is unavailable while ${lockedActivity}.`
    : !renameValue.trim()
      ? "Enter a title before saving the rename."
      : renameValue.trim() === conversation?.title
        ? "Change the title before saving the rename."
        : renameValue.trim().length > MAX_TITLE_CHARACTERS
          ? `Chat titles are limited to ${MAX_TITLE_CHARACTERS} characters.`
          : null;
  const deletionReason = mutationLocked
    ? `Deletion is unavailable while ${lockedActivity}.`
    : deleteConfirmation !== DELETE_CONFIRMATION
      ? `Type ${DELETE_CONFIRMATION} exactly to confirm this local chat deletion.`
      : null;
  const navigationLocked = mutationLocked;
  const historyRows = useMemo(() => presentHistoryRows(summaries), [summaries]);
  const actionSummaries = useMemo(() => summaries.filter(summary => historyNeedsAction(summary.state)), [summaries]);
  const filteredSummaries = useMemo(
    () => filterJarvisChatConversationSummaries(historyActionOnly ? actionSummaries : summaries, historyQuery),
    [actionSummaries, historyActionOnly, historyQuery, summaries]
  );
  const selectedSummary = selectedId
    ? summaries.find((entry) => entry.conversationId === selectedId) ?? null
    : null;
  const hasTurnControls = conversation && (
    conversation.state === "awaiting_approval" || conversation.state === "approved" ||
    conversation.state === "executing" || conversation.pendingOperation !== null
  );
  const isLoadingChat = initialLoading || loadingConversationId !== null;
  const chatLoadFailed = !conversation && selectedId !== null && Boolean(error);
  const activeCreatorHandoff = activeCreatorProjectId
    ? creatorHandoffs.find(
      (item) => item.projectId === activeCreatorProjectId && item.status === "prepared"
    ) ?? null
    : null;
  const activeCreatorProjectConfirmed = Boolean(
    activeCreatorHandoff ||
    (activeCreatorProjectId && activeCreatorProjection?.projectId === activeCreatorProjectId)
  );

  const pasteChoice = (
    <PastedPreference text={draft} mode={pasteMode} disabled={mutationLocked || composerBlockedReason !== null}
      onChange={mode => updateDraft(draftKey, { pasteMode: mode })} />
  );
  if (workConversationId !== undefined) {
    return (
      <>
        {renderWorkTools?.({
          draft,
          hasDraft: draft.length > 0,
          unavailable: !conversation || mutationLocked || Boolean(composerBlockedReason || activeExecutionId),
          onPrepare: (text) => {
            setImportedWorkDraft(true);
            workAttempt.current = null;
            setDraft(text);
            globalThis.requestAnimationFrame(() => composerRef.current?.focus());
          },
        })}
        <JarvisWorkConversation
          conversation={conversation}
          remindersByTurn={remindersByTurn}
          draft={draft}
          composerInput={composerInput}
          pasteChoice={pasteChoice}
          routingControls={<WorkRoutingControls routing={routing} keepLocal={keepLocal} emailLocal={workEmailLocal}
            disabled={mutationLocked} onLocalChange={value => {
              workAttempt.current = null;
              updateDraft(draftKey, { keepLocal: value });
            }} />}
          onSend={() => {
            if (!conversation || mutationLocked) return;
            if (conversation.state === "awaiting_approval" || conversation.state === "approved") {
              if (currentTurn?.brainRouting?.decision?.route === "teacher") {
                runBoundAction(conversation.state === "approved" ? "execute-turn" : "approve-turn");
              } else onWorkReply(conversation);
            } else {
              void submitMessage();
            }
          }}
          composerRef={composerRef}
          loading={initialLoading || loadingConversationId !== null}
          runtimeModel={runtime?.runtimeModel ?? null}
          runtimeLoading={runtimeLoading}
          busy={mutationLocked || routing.saving}
          generating={Boolean(activeExecutionId)}
          canStop={conversation?.state === "executing" && !stopBusy && !synchronizing && !initialLoading}
          canRecover={Boolean(conversation?.pendingOperation) && !mutationLocked}
          composerBlockedReason={composerBlockedReason}
          executionReason={executionReason}
          status={workReply?.pending && !currentWorkReply ? "Vivienne is replying in another chat." : null}
          error={error ?? (currentWorkReply?.record.currentTurnId === conversation?.currentTurnId ? currentWorkReply?.error ?? null : null)}
          onRefresh={() => void (conversation ? refreshWorkspace() : initialize())}
          onCancel={cancelTurn}
          onStop={() => void stopExecution()}
          onRecover={recoverTurn}
          onNew={onNewWorkChat}
        />
      </>
    );
  }

  const composer = (
      <form className={chat.composer} aria-label="Write a message" onSubmit={(event) => { event.preventDefault(); submitComposer(); }}>
        <div className={chat.inputHeader}>
          <label htmlFor="jarvis-chat-composer" className={chat.composerLabel}>Message Vivienne</label>
          {draft.length > 0 && (
            <span className={chat.draftMeta}>
              {draft.length.toLocaleString()}/{MAX_MESSAGE_CHARACTERS.toLocaleString()} · {draftStorageUnavailable ? "Draft kept on this page only." : "Draft saved in this tab."}
            </span>
          )}
          <p id="jarvis-chat-composer-help" className={chat.keyHint}>
            {localShotDraft ? "Enter previews the shot." : "Enter to send"}<span aria-hidden="true"> · </span>Shift+Enter for a new line
          </p>
        </div>
        <textarea
          ref={composerRef}
          id="jarvis-chat-composer"
          className={chat.textarea}
          value={draft}
          maxLength={MAX_MESSAGE_CHARACTERS}
          rows={2}
          disabled={composerBlockedReason !== null}
          aria-describedby={composerBlockedReason
            ? `${COMPOSER_REASON_ID} jarvis-chat-composer-help`
            : `jarvis-chat-composer-help${conversation ? " jarvis-chat-context-help" : ""}`}
          placeholder="Ask Vivienne anything…"
          {...composerInput}
          onKeyDown={handleComposerKeyDown}
        />
        {pasteChoice}
        {specialistDraft ? <p className={styles.fieldHelp} role="status">
          Send previews a specialist plan on this PC. Nothing starts until you confirm.{" "}
          <button type="button" className={styles.messageAction} disabled={sendDisabled}
            onClick={() => void submitMessage()}>Send as chat message</button>
        </p> : (clockDraft || localShotDraft || codingTrialDraft || !runtime || runtime.killSwitchEngaged || !runtime.executionPermittedByPolicy) && <p className={styles.fieldHelp}>{clockDraft
          ? "Vivienne can calculate this clock time on your device."
          : localShotDraft
          ? "Preview the Paris street dance and choose whether to render it on this PC."
          : codingTrialDraft ? "Sending prepares the change for Patch Review." : sendRuntimeHelp}</p>}
        {conversation ? (
          <p id="jarvis-chat-context-help" className={chat.srOnly}>Follow-ups include recent messages from this chat.</p>
        ) : null}
        {!composerBlockedReason && draft.trim().length >= 3 ? (
          <JarvisMemorySuggestions
            key={conversation?.conversationId ?? "new-chat"}
            memory={memory}
            draft={draft}
            onUse={(nextDraft) => {
              setDraft(nextDraft);
              composerRef.current?.focus();
            }}
          />
        ) : null}
        <div className={chat.composerControls}>
          <ComposerVoiceButtons state={voiceState} disabled={composerBlockedReason !== null || draft.length >= MAX_MESSAGE_CHARACTERS}
            onInstall={voice.install}
            onStop={() => { voice.stop(); composerRef.current?.focus(); }}
            onDictate={() => {
              voice.dictate(words => {
                const editor = composerRef.current;
                if (!editor || editor.disabled || selectedIdRef.current !== selectedId) return false;
                const next = appendVoiceText(draftsRef.current.get(draftKey)?.text ?? "", words, MAX_MESSAGE_CHARACTERS);
                if (next === null) return false;
                setDraft(next);
                return true;
              });
            }} />
        {showLocalChoice && (
          <div className={styles.localChoice}>
            <label className={styles.localChoiceLabel}>
              <input
                type="checkbox"
                checked={keepLocal}
                disabled={composerBlockedReason !== null}
                aria-describedby={composerBlockedReason ? `${LOCAL_CHOICE_HELP_ID} ${COMPOSER_REASON_ID}` : LOCAL_CHOICE_HELP_ID}
                onChange={(event) => updateDraft(draftKey, { keepLocal: event.currentTarget.checked })}
              />
              Keep this message local
            </label>
            <p id={LOCAL_CHOICE_HELP_ID} className={chat.srOnly}>
              When selected, only local processing is used for this message.
            </p>
          </div>
        )}
        <details className={chat.reviewOptions}>
          <summary>Review options</summary>
        <div className={styles.messageActions}>
          {localShotDraft && (
            <button type="button" className={styles.secondaryButton} disabled={sendDisabled} onClick={() => {
              setRequestedBrief(null);
              void submitMessage();
            }}>Send as chat message</button>
          )}
          {!draftIsEmpty && !pasteMode && !localShotDraft && !codingTrialDraft && !specialistDraft &&
            <button type="button" className={styles.secondaryButton} disabled={sendDisabled}
              onClick={() => void submitMessage(false, true)}>Preview specialists</button>}
          {!draftIsEmpty && !codingTrialDraft && (
            <button type="button" className={styles.secondaryButton} disabled={sendDisabled}
              onClick={() => void submitMessage(true)}>Send for review</button>
          )}
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={expertReviewDisabled}
            aria-describedby={composerBlockedReason ? COMPOSER_REASON_ID : draftIsEmpty ? SEND_REASON_ID : EXPERT_REVIEW_HELP_ID}
            onClick={openExpertReview}
          >
            Open in expert review
          </button>
        </div>
        {!composerBlockedReason && !draftIsEmpty ? (
          <p id={EXPERT_REVIEW_HELP_ID} className={styles.fieldHelp}>
            {expertReviewTooLong
              ? `Expert review accepts up to ${REVIEW_QUESTION_LIMIT} characters. Shorten your draft to open it there.`
              : "Expert review opens with the text of this draft. Choose what to send there."}
          </p>
        ) : null}
        {expertReviewUnavailable && !draftIsEmpty ? (
          <p className={styles.errorNotice} role="alert">
            This tab couldn’t pass your draft to Expert review. Your text is still here.
          </p>
        ) : null}
        </details>
          <button
            type="submit"
            className={chat.send}
            disabled={sendDisabled}
            aria-describedby={sendDisabled ? (composerBlockedReason ? COMPOSER_REASON_ID : SEND_REASON_ID) : keepLocal ? LOCAL_CHOICE_HELP_ID : undefined}
          >
            {localShotDraft ? "Preview in Blender" : <>Send <span aria-hidden="true">↑</span></>}
          </button>
        </div>
        <p id="jarvis-chat-voice-status" role="status" aria-atomic="true" className={voiceState.message ? styles.fieldHelp : chat.srOnly}>
          {voiceState.message || "Dictate on this device, then review your text and choose Send."}
        </p>
        {composerBlockedReason ? <p id={COMPOSER_REASON_ID} className={styles.disabledReason}>{composerBlockedReason}</p> : null}
        {sendDisabled && !composerBlockedReason ? <p id={SEND_REASON_ID} className={draftIsEmpty ? chat.srOnly : styles.fieldHelp}>{sendReason}</p> : null}
      </form>
  );

  return (
    <section id="jarvis-task-workspace" className={`${styles.panel} ${chat.studio}`}
      aria-labelledby="jarvis-chat-panel-title" tabIndex={-1} data-codexforge-jarvis-chat="canonical-local-first">
      <Suspense fallback={null}>
        <JarvisChatLocation onChange={handleChatLocationChange} />
      </Suspense>
      <h2 id="jarvis-chat-panel-title" className={chat.srOnly}>Conversation workspace</h2>

      {mutationLocked ? (
        <p id={GLOBAL_BUSY_REASON_ID} className={styles.busyNotice} role="status">
          {initialLoading
            ? "Loading local chats…"
            : synchronizing
            ? "Loading the latest chat…"
            : creatorHandoffBusy
              ? "Preparing the Website Creator handoff…"
            : stopBusy ? "Requesting stop…" : `${primaryBusy ? readableAction(primaryBusy.action) : "Updating chat"}…`}
        </p>
      ) : null}
      {creatorHandoffBusy ? (
        <p id={CREATOR_HANDOFF_BUSY_REASON_ID} className={styles.disabledReason}>
          The selected user message and reviewed creator request are frozen while the exact handoff finishes. Chat, source, and creator review controls are temporarily unavailable.
        </p>
      ) : null}

      {error ? (
        <div className={styles.errorNotice} ref={chatErrorRef} tabIndex={-1}>
          <span role="alert">{error}</span>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={mutationLocked}
            aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
            onClick={() => {
              if (runtime === null || historyLoadFailed) void initialize(true);
              else if (selectedId && !conversation) void loadConversation(selectedId);
              else void refreshWorkspace(true);
            }}
          >
            Refresh local chats
          </button>
        </div>
      ) : null}
      <div className={styles.noticeRegion} role="status">
        {notice ? <p className={styles.successNotice}>{notice}</p> : null}
      </div>

      <div className={`${styles.workspace} ${chat.workspace}`}>
        <aside className={historyStyles.rail} aria-labelledby="jarvis-chat-history-title">
          <button type="button" className={historyStyles.newChat} disabled={navigationLocked} aria-label="New chat" title="New chat"
            aria-describedby={navigationLocked ? GLOBAL_BUSY_REASON_ID : undefined} onClick={startNewChat}>
            <span aria-hidden="true">+</span><span className={historyStyles.newLabel}>New<span> chat</span></span>
          </button>
          <details ref={historyRef} className={historyStyles.details}>
            <summary id="jarvis-chat-history-title">
              Saved chats
              {summaries.length > 0 && <span className={historyStyles.count}>{summaries.length}</span>}
            </summary>
            <div className={historyStyles.body} aria-busy={initialLoading || refreshing}>
              <div className={historyStyles.searchTools}>
              {summaries.length > 0 && <div className={historyStyles.search}>
                <label className={chat.srOnly} htmlFor="jarvis-chat-history-search">Find a local chat</label>
                <div className={historyStyles.searchField}>
                  <input
                    id="jarvis-chat-history-search" type="search" ref={historySearchRef} value={historyQuery}
                    placeholder="Search all chats" title="Search titles and latest messages across folders"
                    onChange={event => setHistoryQuery(event.target.value)}
                  />
                  {historyQuery.length > 0 && <button type="button" aria-label="Clear chat search" onClick={() => {
                    setHistoryQuery("");
                    historySearchRef.current?.focus();
                  }}><span aria-hidden="true">×</span></button>}
                </div>
              </div>}
                <button type="button" className={historyStyles.refresh} aria-label="Refresh" title="Refresh saved chats" disabled={navigationLocked}
                  aria-describedby={navigationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                  onClick={() => void (runtime === null || historyLoadFailed ? initialize(true) : refreshWorkspace())}>
                  <span aria-hidden="true">↻</span>{!summaries.length && " Refresh"}
                </button>
              </div>
              {(actionSummaries.length > 0 || historyActionOnly) && <button type="button" className={historyStyles.filter}
                aria-pressed={historyActionOnly} title="Show chats waiting for approval, execution or deletion recovery"
                onClick={() => setHistoryActionOnly(value => !value)}>
                Needs action <span>{actionSummaries.length}</span>
              </button>}
              <span role="status" className={historyQuery.trim() || historyActionOnly ? historyStyles.results : chat.srOnly}>
                {historyQuery.trim() || historyActionOnly ? `${filteredSummaries.length} of ${summaries.length} chats match.` : ""}
              </span>
              {initialLoading ? <p className={historyStyles.empty}>Loading saved chats…</p>
                : historyLoadFailed && summaries.length === 0 ? <p className={historyStyles.empty}>Local history could not load. Use Refresh to try again.</p>
                : summaries.length === 0 ? <p className={historyStyles.empty}>Your saved chats will appear here after you send a message.</p>
                : <JarvisChatFolders
                    summaries={summaries}
                    selectedId={selectedId}
                    results={historyQuery.trim() || historyActionOnly ? filteredSummaries : null}
                    emptyMessage={historyActionOnly
                  ? "No chats match this filter. Turn off Needs action to see the others."
                  : "No matching chats. Try another title or a word from the latest message."}
                  >
                  {visibleChats => <ol className={historyStyles.list}>
                  {visibleChats.map((summary, index) => {
                    const updated = new Date(summary.updatedAt);
                    const startsDay = index === 0 || new Date(visibleChats[index - 1].updatedAt).toDateString() !== updated.toDateString();
                    const draft = Boolean(drafts.get(summary.conversationId)?.text.trim());
                    const row = historyRows.get(summary.conversationId)!;
                    const startsContext = row.context && (startsDay ||
                      historyRows.get(visibleChats[index - 1].conversationId)?.context !== row.context);
                    const status = loadingConversationId === summary.conversationId ? "Opening…"
                      : chatLoadFailed && selectedId === summary.conversationId ? "Couldn’t open · Try again"
                      : summary.state === "deleting" ? "Finish confirmed deletion"
                      : summary.state === "approved" ? "Awaiting execution"
                      : summary.state === "ready" ? null : STATE_LABELS[summary.state];
                    return <li key={summary.conversationId}>
                      {startsDay && <time className={historyStyles.date} dateTime={summary.updatedAt}>
                        {updated.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                      </time>}
                      {startsContext && <span className={historyStyles.context} aria-hidden="true" title={row.context}>{row.context}</span>}
                      <button type="button" className={historyStyles.chat}
                        aria-current={conversation?.conversationId === summary.conversationId ? "page" : undefined}
                        title={`${summary.title} · ${formatTimestamp(summary.updatedAt)} · ${summary.turnCount}/${MAX_TURNS} turns`}
                        disabled={navigationLocked}
                        aria-describedby={navigationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                        onClick={() => summary.state === "deleting" ? recoverDeletingSummary(summary) : void loadConversation(summary.conversationId)}>
                        {row.context ? <>
                          <span className={chat.srOnly}>{summary.title}</span>
                          <span className={historyStyles.title} aria-hidden={row.titleIsPreview ? undefined : true}>{row.title}</span>
                        </> : <span className={historyStyles.title}>{summary.title}</span>}
                        {row.preview && <span className={historyStyles.preview}>{row.preview}</span>}
                        {row.detail && <span className={historyStyles.meta}>{row.detail}</span>}
                        {(draft || status) && <span className={historyStyles.meta}>
                          {draft ? "Draft · " : ""}{status ?? `${summary.turnCount} ${summary.turnCount === 1 ? "turn" : "turns"}`}
                        </span>}
                      </button>
                    </li>;
                  })}
                  </ol>}
                </JarvisChatFolders>}
            </div>
          </details>
        </aside>

        <div className={`${styles.chatColumn} ${chat.thread}`}>
          <div className={chat.desk} data-reading={conversation && !hasTurnControls ? true : undefined}>
          <section
            id="jarvis-result-output"
            className={`${styles.transcriptSection} ${chat.conversation}`}
            data-empty={!conversation && !isLoadingChat && !chatLoadFailed || undefined}
            aria-labelledby="jarvis-chat-lifecycle-title"
          >
            <header id="jarvis-current-run" className={styles.transcriptHeader}>
              <div className={styles.lifecycleHeader}>
                <h3
                  id="jarvis-chat-lifecycle-title"
                  ref={lifecycleStatusRef}
                  className={styles.sectionTitle}
                  tabIndex={-1}
                  aria-describedby={conversation ? `jarvis-chat-current-status${conversation.state === "approved" && executionReason && exactRunBinding ? ` ${EXECUTE_REASON_ID}` : ""}` : undefined}
                >
                  {conversation?.title ?? selectedSummary?.title ?? (isLoadingChat ? "Local conversation" : chatLoadFailed ? "Chat unavailable" : "New chat")}
                </h3>
                {conversation ? (
                  <span className={styles.stateBadge} data-state={conversation.state}>
                    {STATE_LABELS[conversation.state]}
                  </span>
                ) : null}
              </div>
              {conversation ? (
                <p id="jarvis-chat-current-status" className={conversation.state === "ready" ? chat.srOnly : styles.lifecycleExplanation}>
                  {stateExplanation(conversation)}
                </p>
              ) : null}
              {conversation && workConversationId === undefined && (
                <div className={`${styles.messageActions} ${chat.transcriptTools}`}>
                  {latestResponseId && <LocalAnchor className={chat.quietLink} href={`#reply-${latestResponseId}`}>Latest reply</LocalAnchor>}
                  <JarvisComparisonViewer turns={conversation.turns} />
                  <Link className={styles.messageAction} prefetch={false} href={"/files?conversation=" + conversation.conversationId}>
                    Choose a project file
                  </Link>
                </div>
              )}
            </header>
            {isLoadingChat ? (
              <p className={styles.emptyText}>Loading messages…</p>
            ) : chatLoadFailed ? (
              <p className={styles.emptyText}>Refresh local chats or choose another conversation from Local history.</p>
            ) : !conversation ? (
              <div className={chat.welcome}>
                <p>What would you like to work on?</p>
                {draftIsEmpty && !composerBlockedReason ? (
                  <details className={chat.starters}><summary>Try a starter</summary>
                  <div className={styles.draftStarters} aria-label="Example drafts" role="group">
                    {(workConversationId === undefined ? [...DRAFT_STARTERS, { label: "Try a Blender clip", text: BLENDER_CLIP_STARTER }] : DRAFT_STARTERS).map((starter) => (
                      <button key={starter.label} type="button" className={styles.secondaryButton} onClick={() => {
                        setDraft(starter.text);
                        setComposerFocusRequest((current) => current + 1);
                      }}>
                        {starter.label}
                      </button>
                    ))}
                  </div></details>
                ) : null}
              </div>
            ) : (
              <div ref={transcriptRef} className={styles.transcript} role="log" aria-live="polite" aria-label="Messages" aria-relevant="additions" tabIndex={0}>
                {conversation.turns.map((turn) => (
                  <div key={turn.turnId} className={`${styles.turnGroup} ${chat.exchange}`}>
                    <article id={`user-message-${turn.userMessage.messageId}`} tabIndex={-1} className={`${styles.message} ${styles.userMessage}`}>
                      <header><strong>You</strong><time dateTime={turn.userMessage.createdAt}>{formatTimestamp(turn.userMessage.createdAt)}</time></header>
                      <p>{turn.codingProposalId !== undefined ? displayCodingMessage(turn.userMessage.text) : turn.userMessage.text}</p>
                      <details className={chat.messageTools}>
                      <summary>Message tools</summary>
                      <button
                        type="button"
                        className={styles.messageAction}
                        disabled={mutationLocked || creatorHandoffBusy}
                        aria-expanded={creatorReviewSource?.messageId === turn.userMessage.messageId}
                        aria-controls={
                          creatorReviewSource?.messageId === turn.userMessage.messageId
                            ? creatorReviewSectionId
                            : undefined
                        }
                        aria-describedby={
                          mutationLocked
                            ? GLOBAL_BUSY_REASON_ID
                            : creatorHandoffBusy
                              ? CREATOR_HANDOFF_BUSY_REASON_ID
                              : undefined
                        }
                        onClick={(event) => openCreatorReview(turn, event.currentTarget)}
                      >
                        Continue this user message in Website Creator
                      </button>
                      </details>
                    </article>
                    <JarvisWorkReminder reminders={remindersByTurn.get(turn.turnId)} />
                    {turn.assistantMessage ? (
                      <article id={`reply-${turn.assistantMessage.messageId}`} tabIndex={-1} className={`${styles.message} ${styles.assistantMessage}`}>
                        <header><strong>Vivienne</strong><time dateTime={turn.assistantMessage.createdAt}>{formatTimestamp(turn.assistantMessage.createdAt)}</time></header>
                        <div data-voice-reply><JarvisTurnReply turn={turn} conversationId={conversation.conversationId} /></div>
                        {turn.specialistBrief && <ChatSpecialistBrief
                          key={turn.turnId + ":" + (turn.turnId === conversation.currentTurnId)}
                          conversationId={conversation.conversationId} turnId={turn.turnId}
                          latest={turn.turnId === conversation.currentTurnId} message={turn.userMessage.text}
                          disabled={mutationLocked} />}
                        <JarvisAnswerProvenance turn={turn} compact />
                        <div className={styles.messageActions}>
                          {!turn.specialistBrief && !turn.codingProposalId && !turn.newsBriefId && !turn.brainRouting?.decision && <span className={styles.contextProvenance}>
                            Reply model · {turn.runBinding?.runtimeModel ?? "Not recorded"}
                          </span>}
                          {!turn.specialistBrief && !turn.codingProposalId && !turn.newsBriefId && (!turn.brainRouting?.decision || turn.runBinding) && <span className={styles.contextProvenance}>
                            Response context: {turn.contextMode === "conversation" ? "bounded earlier messages from this chat" : "no earlier messages"}
                          </span>}
                        </div>
                        <div className={styles.messageActions}>
                          <ReadReplyButton state={voiceState} id={turn.assistantMessage.messageId} ordinal={turn.ordinal}
                            onRead={voice.read} onStop={() => { voice.stop(); composerRef.current?.focus(); }} />
                          <button
                            type="button"
                            className={styles.messageAction}
                            aria-label={`${copyFeedback?.messageId === turn.assistantMessage.messageId && copyFeedback.status === "copied" ? "Copied response" : "Copy response"} from turn ${turn.ordinal}`}
                            onClick={() => void copyAssistantResponse(
                              turn.assistantMessage!.messageId,
                              turn.assistantMessage!.text
                            )}
                          >
                            {copyFeedback?.messageId === turn.assistantMessage.messageId && copyFeedback.status === "copied"
                              ? "Copied"
                              : "Copy response"}
                          </button>
                          <button
                            type="button"
                            className={styles.messageAction}
                            disabled={composerBlockedReason !== null}
                            aria-describedby={composerBlockedReason ? COMPOSER_REASON_ID : "jarvis-chat-context-help"}
                            onClick={focusReply}
                          >
                            Reply
                          </button>
                          {copyFeedback?.messageId === turn.assistantMessage.messageId ? (
                            <span className={styles.messageActionStatus} role="status">
                              {copyFeedback.status === "copied"
                                ? "Response copied to the clipboard."
                                : "Copy was unavailable. Select the response text to copy it manually."}
                            </span>
                          ) : null}
                          {!turn.specialistBrief && <JarvisAnswerCheck turn={turn} turns={conversation.turns} />}
                        </div>
                      </article>
                    ) : turn.turnId !== currentTurnId || (turn.brainRouting?.decision && !hasTurnControls) ? (
                      <div className={styles.pendingMessage} data-turn-state={turn.state}>
                        <strong>Vivienne - {TURN_STATE_LABELS[turn.state]}</strong>
                        <span>{turnExplanation(turn)}</span>
                        {turn.runBinding && !turn.brainRouting?.decision && <span>Run model · {turn.runBinding.runtimeModel}</span>}
                        <JarvisAnswerProvenance turn={turn} />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>

          {hasTurnControls ? (
            <section
              id="jarvis-plan-approval"
              className={styles.actionSection}
              aria-labelledby="jarvis-chat-action-title"
            >
              <div className={styles.sectionHeader}>
                <div>
                  <h3 id="jarvis-chat-action-title" className={styles.sectionTitle}>Current request</h3>
                </div>
              </div>

              {currentTurn && !currentTurn.assistantMessage && <JarvisAnswerProvenance turn={currentTurn} />}

              {conversation?.state === "awaiting_approval" && exactRunBinding ? (
                <div className={styles.approvalCard}>
                  <p>
                    This request uses <strong>{exactRunBinding.runtimeModel}</strong> through Ollama on this device, with up to {exactRunBinding.maximumOutputTokens.toLocaleString()} output tokens. After approval, you choose when to run it.
                  </p>
                  <details className={styles.requestDetails}>
                    <summary>See exactly what the model will receive</summary>
                    <div className={styles.requestDetailsBody}>
                      <p>
                        Context selection: <strong>{currentTurn?.contextMode === "conversation" ? "bounded messages from this conversation" : "no earlier messages"}</strong>. Selected messages: {currentTurn?.envelope.contextMessages.length ?? 0}. Omitted earlier messages: {currentTurn?.envelope.omittedEarlierMessageCount ?? 0}.
                      </p>
                      <pre className={styles.requestPreview} tabIndex={0} aria-label="Exact model request">{currentTurn?.envelope.providerVisibleRequest}</pre>
                      <p className={styles.requestIdentity}>Run {exactRunBinding.sourceRunId} - approval scope {exactRunBinding.approvalScopeHash}</p>
                    </div>
                  </details>
                  <div className={styles.buttonRow}>
                    <button
                      ref={turnActionRef}
                      type="button"
                      className={styles.primaryButton}
                      disabled={mutationLocked}
                      aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                      onClick={() => runBoundAction("approve-turn")}
                    >
                      Approve this run
                    </button>
                    <button
                      type="button"
                      className={styles.dangerButton}
                      disabled={mutationLocked}
                      aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                      onClick={cancelTurn}
                    >
                      Cancel turn
                    </button>
                  </div>
                </div>
              ) : null}

              {conversation?.state === "approved" && exactRunBinding ? (
                <div className={styles.approvalCard}>
                  <p>Approved model · <strong>{exactRunBinding.runtimeModel}</strong> · up to {exactRunBinding.maximumOutputTokens.toLocaleString()} output tokens</p>
                  <p>
                    Execution starts one local attempt. Automatic retries are off.
                  </p>
                  <div className={styles.buttonRow}>
                    <button
                      ref={turnActionRef}
                      type="button"
                      className={styles.primaryButton}
                      disabled={executionReason !== null}
                      aria-describedby={executionReason ? EXECUTE_REASON_ID : undefined}
                      onClick={() => runBoundAction("execute-turn")}
                    >
                      Execute one response
                    </button>
                    <button
                      type="button"
                      className={styles.dangerButton}
                      disabled={mutationLocked}
                      aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                      onClick={cancelTurn}
                    >
                      Cancel without executing
                    </button>
                  </div>
                  {executionReason ? <p id={EXECUTE_REASON_ID} className={styles.disabledReason}>{executionReason}</p> : null}
                </div>
              ) : null}

              {conversation?.state === "executing" ? (
                <div className={styles.stopCard}>
                  {exactRunBinding && <p>Run model · <strong>{exactRunBinding.runtimeModel}</strong></p>}
                  <p>Stop keeps the reply out of this chat. The local model may finish processing.</p>
                  <button
                    ref={turnActionRef}
                    type="button"
                    className={styles.dangerButton}
                    disabled={stopBusy || synchronizing || initialLoading}
                    aria-describedby={stopBusy ? STOP_REASON_ID : (synchronizing || initialLoading) ? GLOBAL_BUSY_REASON_ID : undefined}
                    onClick={() => void stopExecution()}
                  >
                    Stop response
                  </button>
                  {stopBusy ? <p id={STOP_REASON_ID} className={styles.disabledReason}>Stop is temporarily unavailable while the current stop request finishes.</p> : null}
                </div>
              ) : null}

              {conversation?.pendingOperation ? (
                <div className={styles.recoveryCard}>
                  <p>
                    {globalBusy
                      ? "Vivienne is saving this action. Recovery is available if it remains incomplete."
                      : "Vivienne saved an interrupted action. Recover it to check the saved state and continue from there."}
                  </p>
                  <button
                    ref={!exactRunBinding || (conversation.state !== "awaiting_approval" && conversation.state !== "approved" && conversation.state !== "executing") ? turnActionRef : undefined}
                    type="button"
                    className={styles.secondaryButton}
                    disabled={mutationLocked}
                    aria-describedby={globalBusy ? RECOVERY_REASON_ID : mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                    onClick={recoverTurn}
                  >
                    Recover interrupted action
                  </button>
                  {globalBusy ? (
                    <p id={RECOVERY_REASON_ID} className={styles.disabledReason}>
                      This recovery action is unavailable while the current Vivienne chat operation finishes.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {composer}
          </div>
          <details className={chat.settings}>
            <summary>Local model <span>{newTurnModel}</span></summary>
            <p>Vivienne checks the selected model before sending your message. Online accounts are off.</p>
            <LocalAnchor href="/model-checks">Check local models</LocalAnchor>
          </details>

          {conversation && TERMINAL_STATES.has(conversation.state) && !conversation.pendingOperation ? (
            <details className={chat.settings} open={renameOpen || deleteOpen || undefined}>
              <summary>Manage chat</summary>
            <section className={styles.manageSection} aria-labelledby="jarvis-chat-manage-title">
              <div className={styles.sectionHeader}>
                <div>
                  <h3 id="jarvis-chat-manage-title" className={chat.srOnly}>Manage this conversation</h3>
                </div>
                <div className={styles.buttonRow}>
                  <button
                    ref={renameButtonRef}
                    type="button"
                    className={styles.secondaryButton}
                    disabled={mutationLocked}
                    aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                    aria-expanded={renameOpen}
                    aria-controls={renameOpen ? "jarvis-chat-rename-form" : undefined}
                    onClick={() => { setRenameOpen((open) => !open); setDeleteOpen(false); setRenameValue(conversation.title); }}
                  >
                    Rename
                  </button>
                  <button
                    ref={deleteButtonRef}
                    type="button"
                    className={styles.secondaryButton}
                    disabled={mutationLocked}
                    aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                    aria-expanded={deleteOpen}
                    aria-controls={deleteOpen ? "jarvis-chat-delete-form" : undefined}
                    onClick={() => { setDeleteOpen((open) => !open); setRenameOpen(false); setDeleteConfirmation(""); }}
                  >
                    Delete chat...
                  </button>
                </div>
              </div>
              {renameOpen ? (
                <form id="jarvis-chat-rename-form" className={styles.manageForm} onSubmit={saveRename}>
                  <label htmlFor="jarvis-chat-rename">New chat title</label>
                  <input
                    ref={renameInputRef}
                    id="jarvis-chat-rename"
                    className={styles.input}
                    value={renameValue}
                    maxLength={MAX_TITLE_CHARACTERS}
                    disabled={mutationLocked}
                    aria-describedby={mutationLocked ? RENAME_REASON_ID : "jarvis-chat-rename-help"}
                    onChange={(event) => setRenameValue(event.target.value)}
                  />
                  <p id="jarvis-chat-rename-help" className={styles.fieldHelp}>Use a local title of up to {MAX_TITLE_CHARACTERS} characters.</p>
                  <div className={styles.buttonRow}>
                    <button type="submit" className={styles.primaryButton} disabled={renameInvalidReason !== null}
                      aria-describedby={renameInvalidReason ? RENAME_REASON_ID : undefined}>
                      Save title
                    </button>
                    <button type="button" className={styles.secondaryButton} disabled={mutationLocked}
                      aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                      onClick={() => { setRenameOpen(false); renameButtonRef.current?.focus(); }}>
                      Cancel rename
                    </button>
                  </div>
                  {renameInvalidReason ? <p id={RENAME_REASON_ID} className={styles.disabledReason}>{renameInvalidReason}</p> : null}
                </form>
              ) : null}
              {deleteOpen ? (
                <form id="jarvis-chat-delete-form" className={styles.deleteForm} onSubmit={confirmDelete}>
                  <p>
                    This permanently deletes this chat and the prompts and answers in its linked local AI runs. A deletion receipt with IDs, dates and hashes remains. Saved memories, project files, other chats, browser data, exports and backups are separate.
                  </p>
                  <label htmlFor="jarvis-chat-delete-confirmation">Type {DELETE_CONFIRMATION} to confirm</label>
                  <input
                    ref={deleteInputRef}
                    id="jarvis-chat-delete-confirmation"
                    className={styles.input}
                    value={deleteConfirmation}
                    autoComplete="off"
                    disabled={mutationLocked}
                    aria-describedby={mutationLocked ? DELETE_REASON_ID : "jarvis-chat-delete-help"}
                    onChange={(event) => setDeleteConfirmation(event.target.value)}
                  />
                  <p id="jarvis-chat-delete-help" className={styles.fieldHelp}>Deletion cannot be undone from the Vivienne chat interface.</p>
                  <div className={styles.buttonRow}>
                    <button type="submit" className={styles.dangerButton} disabled={deletionReason !== null}
                      aria-describedby={deletionReason ? DELETE_REASON_ID : undefined}>
                      Delete chat and linked AI text
                    </button>
                    <button type="button" className={styles.secondaryButton} disabled={mutationLocked}
                      aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                      onClick={() => { setDeleteOpen(false); deleteButtonRef.current?.focus(); }}>
                      Cancel deletion
                    </button>
                  </div>
                  {deletionReason ? <p id={DELETE_REASON_ID} className={styles.disabledReason}>{deletionReason}</p> : null}
                </form>
              ) : null}
            </section></details>
          ) : null}

          <details
            id="jarvis-activity-audit"
            className={styles.advancedDetails}
          >
            <summary>Run and audit details</summary>
            <div className={styles.advancedBody}>
              <p>
                Review the identifiers and recent activity for this local chat.
              </p>
              {conversation && currentTurn ? (
                <>
                  <dl className={styles.advancedGrid}>
                    <div><dt>Conversation</dt><dd>{conversation.conversationId}</dd></div>
                    <div><dt>Revision</dt><dd>{conversation.revision}</dd></div>
                    <div><dt>Turns</dt><dd>{conversation.turns.length} of {MAX_TURNS}</dd></div>
                    <div><dt>Turn</dt><dd>{currentTurn.turnId}</dd></div>
                    <div><dt>Run</dt><dd>{currentTurn.runBinding?.sourceRunId ?? "Not bound"}</dd></div>
                    <div><dt>Recorded model</dt><dd>{currentTurn.runBinding?.runtimeModel ?? "Not recorded"}</dd></div>
                    <div><dt>Request bytes</dt><dd>{currentTurn.envelope.utf8Bytes}</dd></div>
                    <div><dt>Selected context messages</dt><dd>{currentTurn.envelope.contextMessages.length}</dd></div>
                    <div><dt>Omitted earlier messages</dt><dd>{currentTurn.envelope.omittedEarlierMessageCount}</dd></div>
                  </dl>
                  <ol className={styles.auditList} aria-label="Recent chat audit events">
                    {conversation.auditEvents.slice(-8).map((event) => (
                      <li key={event.auditId}>
                        <strong>{event.eventType.replaceAll("_", " ")}</strong>
                        <span>{event.summary}</span>
                        <small>{formatTimestamp(event.timestamp)} - {event.auditId}</small>
                      </li>
                    ))}
                  </ol>
                </>
              ) : <p>No conversation audit is selected.</p>}
            </div>
          </details>
          {creatorReviewSource ? (
            <section
              id={creatorReviewSectionId}
              className={styles.handoffReview}
              aria-labelledby={`${creatorReviewSectionId}-title`}
            >
              <div className={styles.sectionHeader}>
                <div>
                  <p className={styles.eyebrow}>Exact visible handoff</p>
                  <h3 id={`${creatorReviewSectionId}-title`} className={styles.sectionTitle}>
                    Review before Website Creator receives anything
                  </h3>
                </div>
                <span className={styles.stateBadge}>No provider run</span>
              </div>
              <p className={styles.handoffBoundaryCopy}>
                Only the exact user message shown below is the source. Earlier chat context, assistant output, memory, and unsent drafts are excluded. Submitting prepares a server-owned plan; approval and execution remain separate.
              </p>
              <dl className={styles.handoffEnvelope} aria-label="Website Creator execution boundary">
                <div><dt>Provider</dt><dd>{CREATOR_MODEL_ENVELOPE.providerKey} ({CREATOR_MODEL_ENVELOPE.providerLabel})</dd></div>
                <div><dt>Model</dt><dd>{CREATOR_MODEL_ENVELOPE.modelKey} / {CREATOR_MODEL_ENVELOPE.runtimeModel}</dd></div>
                <div><dt>Data</dt><dd>{CREATOR_MODEL_ENVELOPE.providerLocality}</dd></div>
                <div><dt>Output limit</dt><dd>{CREATOR_MODEL_ENVELOPE.maximumOutputTokens} tokens</dd></div>
                <div><dt>Provider charge</dt><dd>USD {CREATOR_MODEL_ENVELOPE.estimatedProviderTokenChargeUsd}; local resources {CREATOR_MODEL_ENVELOPE.localResourceCost}</dd></div>
                <div><dt>Retry / fallback / substitution</dt><dd>{CREATOR_MODEL_ENVELOPE.retry} / {CREATOR_MODEL_ENVELOPE.fallback} / {CREATOR_MODEL_ENVELOPE.substitution}</dd></div>
              </dl>
              <blockquote className={styles.handoffSource}>
                <strong>Selected user message</strong>
                <p>{creatorReviewSource.messageText}</p>
                <small>
                  Message {creatorReviewSource.messageId} · digest {creatorReviewSource.messageDigest.slice(0, 16)}...
                </small>
              </blockquote>
              <form className={styles.handoffForm} onSubmit={submitCreatorHandoff}>
                <fieldset
                  disabled={mutationLocked}
                  aria-describedby={creatorReviewControlsLockReasonId ?? undefined}
                >
                  <legend>Website Creator workflow</legend>
                  <label>
                    <input
                      type="radio"
                      name="jarvis-creator-operation"
                      value="create"
                      checked={creatorOperation === "create"}
                      disabled={mutationLocked}
                      aria-describedby={creatorReviewControlsLockReasonId ?? undefined}
                      onChange={() => changeCreatorOperation("create")}
                    />
                    Create a new Website Creator project
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="jarvis-creator-operation"
                      value="revise"
                      checked={creatorOperation === "revise"}
                      disabled={mutationLocked}
                      aria-describedby={creatorReviewControlsLockReasonId ?? undefined}
                      onChange={() => changeCreatorOperation("revise")}
                    />
                    Revise an existing validated Website Creator project
                  </label>
                </fieldset>

                {creatorOperation === "revise" ? (
                  <div className={styles.handoffField}>
                    <label htmlFor={creatorRevisionTargetId}>Exact Website Creator project</label>
                    <select
                      id={creatorRevisionTargetId}
                      className={styles.select}
                      value={creatorRevisionProjectId}
                      disabled={mutationLocked}
                      aria-describedby={`${creatorRevisionTargetId}-help${creatorReviewControlsLockReasonId ? ` ${creatorReviewControlsLockReasonId}` : ""}`}
                      onChange={(event) => selectRevisionProject(event.target.value)}
                      required
                    >
                      <option value="">Choose one validated project</option>
                      {eligibleRevisionProjects.map((item) => (
                        <option key={item.projectId} value={item.projectId}>
                          {item.projectTitle} · artifact r{item.latestArtifactRevision} · revisions {item.explicitRevisionCount}/2
                        </option>
                      ))}
                    </select>
                    <p id={`${creatorRevisionTargetId}-help`} className={styles.fieldHelp}>
                      {creatorReviewControlsLockReasonId
                        ? "The exact revision target is frozen while the current Vivienne or Website Creator operation finishes."
                        : selectedRevisionProject
                        ? `Selected exact current validated artifact revision ${selectedRevisionProject.latestArtifactRevision}; project state revision ${selectedRevisionProject.stateRevision}; explicit revisions used ${selectedRevisionProject.explicitRevisionCount}/2. No target was inferred.`
                        : eligibleRevisionProjects.length
                          ? "Select the exact project whose current validated artifact should be revised."
                          : "No eligible project with a current validated artifact is available."}
                    </p>
                  </div>
                ) : null}

                <div className={styles.handoffField}>
                  <label htmlFor={creatorReviewTitleId}>Project title</label>
                  <input
                    ref={creatorReviewTitleRef}
                    id={creatorReviewTitleId}
                    className={styles.input}
                    value={creatorProjectTitle}
                    maxLength={MAX_TITLE_CHARACTERS}
                    disabled={mutationLocked || creatorOperation === "revise"}
                    aria-describedby={`${creatorReviewTitleId}-help${creatorReviewControlsLockReasonId ? ` ${creatorReviewControlsLockReasonId}` : ""}`}
                    onChange={(event) => {
                      setCreatorProjectTitle(event.target.value);
                      setCreatorAcknowledged(false);
                    }}
                    required
                  />
                  <p id={`${creatorReviewTitleId}-help`} className={styles.fieldHelp}>
                    {creatorReviewControlsLockReasonId
                      ? "The reviewed project title is frozen while the current Vivienne or Website Creator operation finishes."
                      : creatorOperation === "revise"
                      ? "The title is locked to the explicitly selected existing project."
                      : `${creatorProjectTitle.length}/${MAX_TITLE_CHARACTERS} characters. This remains editable until submission.`}
                  </p>
                </div>

                <div className={styles.handoffField}>
                  <label htmlFor={creatorReviewDescriptionId}>Reviewed creator brief</label>
                  <textarea
                    id={creatorReviewDescriptionId}
                    className={styles.textarea}
                    value={creatorDescription}
                    maxLength={MAX_MESSAGE_CHARACTERS}
                    rows={6}
                    disabled={mutationLocked}
                    aria-describedby={`${creatorReviewDescriptionId}-help${creatorReviewControlsLockReasonId ? ` ${creatorReviewControlsLockReasonId}` : ""}`}
                    onChange={(event) => {
                      setCreatorDescription(event.target.value);
                      setCreatorAcknowledged(false);
                    }}
                    required
                  />
                  <p id={`${creatorReviewDescriptionId}-help`} className={styles.fieldHelp}>
                    {creatorReviewControlsLockReasonId
                      ? "The reviewed creator brief is frozen while the current Vivienne or Website Creator operation finishes."
                      : `${creatorDescription.length}/${MAX_MESSAGE_CHARACTERS} characters. Initialized from the exact selected user message and visibly editable; hidden chat context is never appended.`}
                  </p>
                </div>

                <label className={styles.handoffAcknowledgement}>
                  <input
                    type="checkbox"
                    checked={creatorAcknowledged}
                    disabled={mutationLocked}
                    aria-describedby={creatorReviewControlsLockReasonId ?? undefined}
                    onChange={(event) => setCreatorAcknowledged(event.target.checked)}
                  />
                  I reviewed this exact visible brief. Prepare only the plan; do not approve it, call a provider, or execute generation.
                </label>

                <div className={styles.buttonRow}>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    disabled={creatorReviewDisabledReason !== null}
                    aria-describedby={creatorReviewDisabledReason ? creatorReviewReasonId : undefined}
                  >
                    {creatorOperation === "create"
                      ? "Prepare exact creator plan"
                      : "Prepare exact revision plan"}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={creatorHandoffBusy}
                    aria-describedby={creatorHandoffBusy ? creatorReviewReasonId : undefined}
                    onClick={closeCreatorReview}
                  >
                    Cancel handoff review
                  </button>
                </div>
                <p id={creatorReviewReasonId} className={styles.disabledReason}>
                  {creatorReviewDisabledReason ?? "Ready to prepare this exact reviewed plan. Approval and execution remain separate."}
                </p>
              </form>
            </section>
          ) : null}

          {conversation ? (
          <section className={styles.handoffHistory} aria-labelledby="jarvis-creator-handoff-history-title">
            <div className={styles.sectionHeader}>
              <div>
                <p className={styles.eyebrow}>Conversation → Website Creator</p>
                <h3 id="jarvis-creator-handoff-history-title" className={styles.sectionTitle}>
                  Prepared creator plans from this chat
                </h3>
              </div>
            </div>
            {creatorHandoffError ? <p className={styles.errorNotice} role="alert">{creatorHandoffError}</p> : null}
            {creatorHandoffNotice ? (
              <p
                ref={creatorHandoffStatusRef}
                className={styles.successNotice}
                role="status"
                tabIndex={-1}
              >
                {creatorHandoffNotice}
              </p>
            ) : null}
            {creatorHandoffHistoryBusy ? (
              <p className={styles.emptyText} role="status">Restoring exact creator handoff evidence...</p>
            ) : creatorHandoffs.length ? (
              <ol className={styles.handoffList}>
                {creatorHandoffs.map((handoff) => {
                  const controlsShown =
                    handoff.status === "prepared" &&
                    activeCreatorProjectId === handoff.projectId;
                  const exactRecoveryShown =
                    creatorRecoveryReview?.handoffId === handoff.handoffId;
                  return (
                    <li key={handoff.handoffId} data-handoff-state={handoff.status}>
                      <div>
                        <strong>{handoff.projectTitle}</strong>
                        <span>
                          {handoff.operation === "create"
                            ? "New project plan"
                            : `Revision plan for artifact r${handoff.revisionTarget?.sourceArtifactRevision ?? "unknown"}`} {" · "}
                          {handoff.resultingProjectStatus?.replaceAll("_", " ") ?? handoff.status}
                        </span>
                        <small>
                          Exact user message {handoff.sourceMessageId} · handoff {handoff.handoffId}
                        </small>
                        {handoff.status === "preparing" ? (
                          <small>
                            Preparation was interrupted or its result is uncertain. Creator controls remain unavailable until you review and explicitly resume this exact persisted request.
                          </small>
                        ) : null}
                        {handoff.status === "failed" ? (
                          <p className={styles.disabledReason}>
                            Failed safely{handoff.failureCode ? ` (${handoff.failureCode})` : ""}: {handoff.failureMessage ?? "No project, approval, execution, or provider run was admitted."}
                          </p>
                        ) : null}
                      </div>
                      {handoff.status === "prepared" ? (
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          disabled={mutationLocked}
                          aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                          aria-pressed={controlsShown}
                          onClick={() => {
                            setCreatorRecoveryReview(null);
                            setCreatorResumeAcknowledged(false);
                            setActiveCreatorProjection(null);
                            setActiveCreatorProjectId(handoff.projectId);
                          }}
                        >
                          {controlsShown ? "Creator controls shown" : "Show creator controls"}
                        </button>
                      ) : handoff.status === "preparing" ? (
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          disabled={mutationLocked}
                          aria-describedby={mutationLocked ? GLOBAL_BUSY_REASON_ID : undefined}
                          aria-expanded={exactRecoveryShown}
                          aria-controls={exactRecoveryShown ? creatorRecoverySectionId : undefined}
                          onClick={() => void reviewPreparingCreatorHandoff(handoff)}
                        >
                          {exactRecoveryShown
                            ? "Exact persisted request shown"
                            : "Review exact persisted request"}
                        </button>
                      ) : (
                        <span className={styles.stateBadge}>No Creator controls</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className={styles.emptyText}>No Website Creator plan has been prepared from this chat.</p>
            )}
            {creatorRecoveryReview ? (
              <section
                id={creatorRecoverySectionId}
                className={styles.handoffReview}
                aria-labelledby={`${creatorRecoverySectionId}-title`}
              >
                <div className={styles.sectionHeader}>
                  <div>
                    <p className={styles.eyebrow}>Explicit crash recovery</p>
                    <h4
                      ref={creatorRecoveryHeadingRef}
                      id={`${creatorRecoverySectionId}-title`}
                      className={styles.sectionTitle}
                      tabIndex={-1}
                    >
                      Review the exact persisted request before Resume
                    </h4>
                  </div>
                  <span className={styles.stateBadge}>{creatorRecoveryReview.status}</span>
                </div>
                <p className={styles.handoffBoundaryCopy}>
                  Review reveals this bounded persisted request only. Resume is a separate acknowledged action that reconciles plan preparation; it does not approve a plan, call a provider, or execute generation.
                </p>
                <dl className={styles.handoffProvenance}>
                  <div><dt>Operation</dt><dd>{creatorRecoveryReview.operation}</dd></div>
                  <div><dt>Project ID</dt><dd>{creatorRecoveryReview.projectId}</dd></div>
                  <div><dt>Project title</dt><dd>{creatorRecoveryReview.reviewedRequest.projectTitle}</dd></div>
                  <div><dt>Reviewed brief</dt><dd>{creatorRecoveryReview.reviewedRequest.description}</dd></div>
                  <div><dt>Source text edited</dt><dd>{creatorRecoveryReview.reviewedRequest.sourceTextEdited ? "Yes — the visible brief differs from the selected user message" : "No — the visible brief matches the selected user message"}</dd></div>
                  <div><dt>Request digest</dt><dd>{creatorRecoveryReview.reviewedRequest.handoffRequestDigest}</dd></div>
                  <div><dt>Record digest</dt><dd>{creatorRecoveryReview.recordDigest}</dd></div>
                  {creatorRecoveryReview.revisionTarget ? (
                    <div>
                      <dt>Exact revision target</dt>
                      <dd>{creatorRecoveryReview.revisionTarget.projectId} · artifact r{creatorRecoveryReview.revisionTarget.sourceArtifactRevision}</dd>
                    </div>
                  ) : null}
                </dl>
                <dl className={styles.handoffEnvelope} aria-label="Website Creator resume boundary">
                  <div><dt>Provider</dt><dd>{CREATOR_MODEL_ENVELOPE.providerKey} ({CREATOR_MODEL_ENVELOPE.providerLabel})</dd></div>
                  <div><dt>Model</dt><dd>{CREATOR_MODEL_ENVELOPE.modelKey} / {CREATOR_MODEL_ENVELOPE.runtimeModel}</dd></div>
                  <div><dt>Data</dt><dd>{CREATOR_MODEL_ENVELOPE.providerLocality}</dd></div>
                  <div><dt>Output limit</dt><dd>{CREATOR_MODEL_ENVELOPE.maximumOutputTokens} tokens</dd></div>
                  <div><dt>Provider charge</dt><dd>USD {CREATOR_MODEL_ENVELOPE.estimatedProviderTokenChargeUsd}; local resources {CREATOR_MODEL_ENVELOPE.localResourceCost}</dd></div>
                  <div><dt>Retry / fallback / substitution</dt><dd>{CREATOR_MODEL_ENVELOPE.retry} / {CREATOR_MODEL_ENVELOPE.fallback} / {CREATOR_MODEL_ENVELOPE.substitution}</dd></div>
                </dl>
                {creatorRecoveryReview.resumable ? (
                  <>
                    <label className={styles.handoffAcknowledgement}>
                      <input
                        type="checkbox"
                        checked={creatorResumeAcknowledged}
                        disabled={creatorHandoffBusy}
                        aria-describedby={creatorHandoffBusy ? creatorRecoveryReasonId : undefined}
                        onChange={(event) => setCreatorResumeAcknowledged(event.target.checked)}
                      />
                      I reviewed this exact persisted request. Resume only its plan preparation; do not approve or execute anything.
                    </label>
                    <div className={styles.buttonRow}>
                      <button
                        type="button"
                        className={styles.primaryButton}
                        disabled={creatorRecoveryDisabledReason !== null}
                        aria-describedby={creatorRecoveryDisabledReason ? creatorRecoveryReasonId : undefined}
                        onClick={() => void resumePreparingCreatorHandoff()}
                      >
                        Resume exact reviewed plan
                      </button>
                    </div>
                  </>
                ) : null}
                <p id={creatorRecoveryReasonId} className={styles.disabledReason}>
                  {creatorRecoveryDisabledReason ?? "Ready to resume this exact reviewed plan preparation. Approval and execution remain separate."}
                </p>
              </section>
            ) : null}
            {activeCreatorHandoff ? (
              <dl className={styles.handoffProvenance}>
                <div><dt>Operation</dt><dd>{activeCreatorHandoff.operation}</dd></div>
                <div><dt>Project</dt><dd>{activeCreatorHandoff.projectId}</dd></div>
                <div><dt>Source message</dt><dd>{activeCreatorHandoff.sourceMessageId}</dd></div>
                <div><dt>Source digest</dt><dd>{activeCreatorHandoff.sourceMessageDigest}</dd></div>
                <div><dt>Plan digest</dt><dd>{activeCreatorProjection?.planDigest ?? activeCreatorHandoff.resultingCreatorPlanDigest ?? "Loading exact project"}</dd></div>
                <div><dt>Provider runs prepared</dt><dd>{activeCreatorProjection?.runBindingCount ?? 0}</dd></div>
              </dl>
            ) : null}
          </section>
          ) : null}

          {activeCreatorProjectConfirmed && activeCreatorProjectId ? (
            <div className={styles.embeddedCreator}>
              <WebsiteCreatorPanel
                key={activeCreatorProjectId}
                initialProjectId={activeCreatorProjectId}
                embedded
              />
            </div>
          ) : null}
        </div>
      </div>

      <details
        id="jarvis-model-data-boundary"
        className={styles.boundaryStrip}
      >
        <summary className={styles.boundarySummary}>
          {planReplies ? "Reply models · Memory, Sol and Astra" : brainModeReady ? <>Local reply model · {newTurnModel}</> : <>Model for new messages · {newTurnModel}</>}
        </summary>
        <div className={styles.boundaryBody}>
          {planReplies && <p className={styles.boundaryNote}>Cloud replies use your selected ChatGPT plan. Local replies use the runtime below.</p>}
          <dl className={styles.boundaryGrid}>
            <div><dt>Provider key</dt><dd>{runtime?.providerKey ?? runtimeUnavailableLabel}</dd></div>
            <div><dt>Model key</dt><dd>{runtime?.modelKey ?? runtimeUnavailableLabel}</dd></div>
            <div><dt>Runtime model</dt><dd>{newTurnModel}</dd></div>
            <div><dt>Data boundary</dt><dd>{runtime?.dataBoundary ?? runtimeUnavailableLabel}</dd></div>
            <div><dt>Output limit</dt><dd>{runtime ? <>{runtime.maximumOutputTokens.toLocaleString()} tokens</> : runtimeUnavailableLabel}</dd></div>
            <div><dt>Cost</dt><dd>No provider token charge</dd></div>
            <div><dt>Availability</dt><dd>Checked when you execute a request</dd></div>
            <div><dt>Safety policy</dt><dd>{runtime
              ? (runtime.executionPermittedByPolicy && !runtime.killSwitchEngaged ? "Execution requires approval" : "Execution paused")
              : (initialLoading || refreshing ? "Loading…" : "Unavailable. Refresh local chats.")}</dd></div>
          </dl>
          <p className={styles.boundaryNote}>
            The local model uses recent messages from this conversation for follow-ups, within its context limit. A new chat starts fresh.
          </p>
          <Link href={reviewHref} onNavigate={openReviewAccounts} prefetch={false}>Manage ChatGPT review accounts</Link>
        </div>
      </details>
    </section>
  );
}
