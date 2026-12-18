"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { parseEmailDraftForDisplay } from "@/app/work-assistant/work-email-draft";
import { OriginalGmailMessage } from "@/app/work-assistant/WorkEmailPanel";
import type { GmailMessageSource } from "@/lib/codexforge/work-email/work-email-types";
import {
  JARVIS_CHAT_MAX_TURNS,
  JARVIS_CHAT_MAX_TITLE_CHARACTERS,
  JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS,
} from "../jarvis-chat-policy";
import type {
  JarvisChatConversation,
  JarvisChatTurn,
  JarvisChatTurnState,
} from "../jarvis-chat-types";
import { plainWorkText } from "./WorkReplyText";
import { JarvisComparisonViewer } from "./JarvisComparisonViewer";
import { JarvisTurnReply } from "./JarvisTurnReply";
import { JarvisWorkReminder } from "./JarvisWorkReminder";
import { JarvisAnswerProvenance } from "./JarvisAnswerProvenance";
import type { SimilarWorkReminder } from "../../brain/learning/similar-work";
import type { usePasteAwareInput } from "./PastedPreference";
import styles from "./JarvisWorkConversation.module.css";

type Props = Readonly<{
  conversation: JarvisChatConversation | null;
  remindersByTurn: ReadonlyMap<string, SimilarWorkReminder[]>;
  draft: string;
  composerInput: ReturnType<typeof usePasteAwareInput>;
  pasteChoice: ReactNode;
  onSend: () => void;
  routingControls: ReactNode;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  loading: boolean;
  runtimeModel: string | null;
  runtimeLoading: boolean;
  busy: boolean;
  generating: boolean;
  canStop: boolean;
  canRecover: boolean;
  composerBlockedReason: string | null;
  executionReason: string | null;
  status: string | null;
  error: string | null;
  onRefresh: () => void;
  onCancel: () => void;
  onStop: () => void;
  onRecover: () => void;
  onNew: () => void;
}>;

const turnUpdates: Record<JarvisChatTurnState, string> = {
  binding: "Preparing your message…",
  awaiting_approval: "Message saved.",
  approved: "Message saved.",
  executing: "Vivienne is writing a reply…",
  stopping: "Stopping this response…",
  succeeded: "Response complete.",
  stopped: "Response stopped.",
  canceled: "Turn canceled.",
  failed: "Vivienne couldn’t complete this response.",
  rejected: "Vivienne couldn’t accept the result of this turn.",
};

function displayChatTitle(conversation: JarvisChatConversation) {
  const { title } = conversation;
  const opening = conversation.turns[0]?.userMessage.text;
  if (!opening || conversation.auditEvents.some(event => event.eventType === "conversation.renamed")) return title;
  const firstLine = opening.split("\n", 1)[0].replace(/\s+/gu, " ").trim();
  const generatedTitle = firstLine.slice(0, JARVIS_CHAT_MAX_TITLE_CHARACTERS).replace(/[\uD800-\uDBFF]$/u, "");
  if (title !== generatedTitle) return title;
  const email = parseEmailDraftForDisplay(opening);
  if (email) {
    const topic = (email.subject || email.request).replace(/\s+/gu, " ").trim();
    if (topic.length <= JARVIS_CHAT_MAX_TITLE_CHARACTERS) return topic;
    return topic.slice(0, JARVIS_CHAT_MAX_TITLE_CHARACTERS - 1).replace(/[\uD800-\uDBFF]$/u, "").trimEnd() + "…";
  }
  if (firstLine.length <= JARVIS_CHAT_MAX_TITLE_CHARACTERS) return title;
  const sentence = firstLine.match(/^.*?[.!?](?=\s|$)/u)?.[0];
  if (sentence && sentence.length <= title.length) return sentence;
  const wholeWords = /\s/u.test(firstLine[title.length]) ? title : title.replace(/\s+\S*$/u, "");
  return wholeWords.trimEnd() + "…";
}

function WorkUserText({ text, source }: { text: string; source?: GmailMessageSource }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const email = parseEmailDraftForDisplay(text);
  if (!email) return <p>{text}</p>;
  return (
    <>
      <p>{email.request}</p>
      <details className={styles.emailSource} onToggle={event => {
        if (!event.currentTarget.open) setShowOriginal(false);
      }}>
        <summary>{email.subject ? `Source email · ${email.subject}` : "Source email"}</summary>
        <p dir="auto">{email.source}</p>
        {!source && <small>This message was saved without an inbox link.</small>}
        {source && <button type="button" className={styles.secondary} aria-expanded={showOriginal}
          onClick={() => setShowOriginal(!showOriginal)}>{showOriginal ? "Close original email" : "Open original email"}</button>}
        {source && showOriginal && <OriginalGmailMessage source={source} />}
      </details>
    </>
  );
}

function WorkReply({ turn, conversationId }: { turn: JarvisChatTurn; conversationId: string }) {
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 4000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copyReply() {
    try {
      await navigator.clipboard.writeText(plainWorkText(turn.assistantMessage!.text));
      setFeedback("Copied.");
    } catch {
      setFeedback("Couldn’t copy. Select the reply and copy it manually.");
    }
  }

  return (
    <>
      <div><JarvisTurnReply turn={turn} conversationId={conversationId} /></div>
      <div className={styles.replyActions}>
        <button type="button" onClick={copyReply}>Copy reply</button>
        <span role="status">{feedback}</span>
      </div>
    </>
  );
}

function RecordedModel({ model }: { model: string | null }) {
  return <span className={styles.model}>{model ? <>Model <strong>{model}</strong></> : "Model not recorded"}</span>;
}

export function JarvisWorkConversation(props: Props) {
  const {
    conversation, remindersByTurn, draft, composerInput, onSend, composerRef, loading, busy,
    runtimeModel, runtimeLoading, generating, canStop, canRecover, composerBlockedReason, executionReason,
    status, error, onRefresh, onCancel, onStop, onRecover, onNew,
  } = props;
  const id = useId();
  const transcript = useRef<HTMLOListElement>(null);
  const bottomTurn = useRef<HTMLLIElement>(null);
  const latestReply = useRef<HTMLElement>(null);
  const readingLatest = useRef(true);
  const current = conversation?.turns.at(-1);
  const state = conversation?.state;
  const teacherGuided = current?.brainRouting?.decision?.route === "teacher";
  const running = generating || state === "executing" || state === "stopping";
  const locked = loading || busy;
  const savedUnsent = !running && !locked && Boolean(current?.runBinding) && !conversation?.pendingOperation &&
    (state === "awaiting_approval" || state === "approved");
  const excess = draft.length - JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS;
  const atLimit = (conversation?.turns.length ?? 0) >= JARVIS_CHAT_MAX_TURNS;
  const canSend = !locked && !running && !executionReason &&
    (savedUnsent || (!composerBlockedReason && !atLimit && Boolean(draft.trim()) && excess <= 0));
  const followupId = id + "-followup";
  const helpId = id + "-help";
  const reasonId = id + "-reason";
  const countId = id + "-count";
  const modelId = id + "-model";
  const blockedReason = atLimit ? "This chat is full. Start a new chat to continue." : composerBlockedReason;
  const showNewModel = !running && !blockedReason;

  useEffect(() => {
    const list = transcript.current;
    const turn = bottomTurn.current;
    if (list && turn) {
      list.scrollTop = turn.offsetTop;
      readingLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
    }
  }, [conversation?.conversationId, current?.turnId]);

  useEffect(() => {
    const list = transcript.current;
    const reply = latestReply.current;
    if (!list || !reply || !readingLatest.current) return;
    const viewport = list.getBoundingClientRect();
    const message = reply.getBoundingClientRect();
    const hiddenEnd = message.bottom - viewport.bottom;
    if (hiddenEnd > 0) list.scrollTop += Math.max(0, Math.min(hiddenEnd, message.top - viewport.top - 10));
  }, [current?.assistantMessage?.messageId]);

  return (
    <section className={styles.panel} aria-labelledby={id + "-title"}>
      <header className={styles.header}>
        <h2 id={id + "-title"}>{conversation ? displayChatTitle(conversation) : "Conversation"}</h2>
        <div className={styles.buttons}>
          {conversation && <JarvisComparisonViewer turns={conversation.turns} />}
          <button className={styles.secondary} type="button" disabled={locked} onClick={onNew}>New chat</button>
        </div>
      </header>

      {error && (
        <div className={styles.error} role="alert">
          <p>{error}</p>
          <button className={styles.secondary} type="button" onClick={onRefresh} disabled={locked}>Refresh conversation</button>
        </div>
      )}
      {loading && !conversation && <p className={styles.loading} role="status">Opening your conversation…</p>}
      {conversation && (
        <>
          <ol
            className={styles.transcript}
            ref={transcript}
            aria-label="Conversation messages"
            aria-live="polite"
            aria-relevant="additions"
            tabIndex={0}
            onScroll={(event) => {
              const list = event.currentTarget;
              readingLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
            }}
          >
            {conversation.turns.map((turn) => (
              <li key={turn.turnId} ref={turn.turnId === current?.turnId ? bottomTurn : undefined} className={styles.turn}>
                <article className={styles.userMessage} aria-label="Your message">
                  <h3>You</h3>
                  <WorkUserText text={turn.userMessage.text} source={turn.userMessage.gmailSource} />
                </article>
                <JarvisWorkReminder reminders={remindersByTurn.get(turn.turnId)} />
                {turn.assistantMessage ? (
                  <article ref={turn.turnId === current?.turnId ? latestReply : undefined} className={styles.reply} aria-label="Vivienne reply">
                    <header className={styles.replyHeading}>
                      <h3><span className={styles.monogram} aria-hidden="true">V</span>Vivienne</h3>
                      {turn.codingProposalId || turn.newsBriefId
                        ? <span className={styles.model}>{turn.codingProposalId ? "Code change proposal" : "Market news brief"}</span>
                        : !turn.brainRouting?.decision && <RecordedModel model={turn.runBinding?.runtimeModel ?? null} />}
                    </header>
                    <WorkReply turn={turn} conversationId={conversation.conversationId} />
                    {turn.brainRouting?.decision && <JarvisAnswerProvenance turn={turn} compact />}
                  </article>
                ) : (
                  <div className={styles.turnUpdate}>
                    {turn.safeFailureMessage || turnUpdates[turn.state]}
                    {turn.brainRouting?.decision ? <JarvisAnswerProvenance turn={turn} compact /> : !(turn.turnId === current?.turnId && (running || savedUnsent)) &&
                      <RecordedModel model={turn.runBinding?.runtimeModel ?? null} />}
                  </div>
                )}
              </li>
            ))}
          </ol>

          {running && (
            <div className={styles.actionRow}>
              <div>
                <p role="status">{state === "stopping" ? "Stop requested." : "Generating a local reply…"}</p>
                <RecordedModel model={current?.runBinding?.runtimeModel ?? null} />
              </div>
              <button type="button" className={styles.secondary} disabled={!canStop} onClick={onStop}>Stop response</button>
            </div>
          )}
          {canRecover && (
            <div className={styles.actionRow}>
              <p>An interrupted action needs review.</p>
              <button type="button" className={styles.secondary} disabled={locked} onClick={onRecover}>Recover interrupted action</button>
            </div>
          )}

          <form className={styles.composer} onSubmit={(event) => {
            event.preventDefault();
            if (canSend) onSend();
          }}>
            {savedUnsent ? (
              <p className={styles.help} id={modelId}>
                {teacherGuided ? (state === "approved" ? "Guidance approved. Run the local reply when you’re ready." :
                  "Review the saved guidance above, then approve its use for this local reply.") :
                  "Send the saved message above to receive a local reply."}
                <RecordedModel model={current?.runBinding?.runtimeModel ?? null} />
              </p>
            ) : (
              <>
                <label htmlFor={followupId}>Ask a follow-up</label>
                <textarea
                  id={followupId}
                  ref={composerRef}
                  value={draft}
                  disabled={locked || Boolean(blockedReason)}
                  {...composerInput}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      if (canSend) event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  aria-invalid={excess > 0}
                  aria-describedby={[helpId, countId, showNewModel && modelId, !locked && !running && blockedReason && reasonId].filter(Boolean).join(" ")}
                  rows={3}
                  placeholder="Ask for more detail, a different approach, or a revision…"
                />
                {props.pasteChoice}
                <p id={countId} className={excess > 0 ? styles.lengthError : styles.count}>
                  {excess > 0
                    ? `Shorten your message by ${excess} ${excess === 1 ? "character" : "characters"}.`
                    : `${draft.length} / ${JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS} characters`}
                </p>
                <p id={helpId} className={styles.help}>Vivienne uses recent messages from this chat. Shift+Enter adds a new line.</p>
                {showNewModel && <p className={styles.model} id={modelId}>
                  Local reply model · {runtimeModel ? <strong>{runtimeModel}</strong> : runtimeLoading ? "Loading…" : "Unavailable"}
                </p>}
                {showNewModel && props.routingControls}
                {!locked && !running && blockedReason && <p className={styles.hint} id={reasonId}>{blockedReason}</p>}
              </>
            )}
            {!locked && !running && executionReason && <p className={styles.hint}>{executionReason}</p>}
            <div className={styles.buttons}>
              {savedUnsent && <button type="button" className={styles.secondary} onClick={onCancel}>Cancel saved message</button>}
              <button type="submit" className={styles.primary} disabled={!canSend}
                aria-describedby={savedUnsent || showNewModel ? modelId : undefined}>
                {savedUnsent && teacherGuided ? (state === "approved" ? "Run approved reply" : "Approve local reply") : "Send"}
              </button>
            </div>
          </form>
        </>
      )}
      <div className={styles.status} role="status">{status}</div>
    </section>
  );
}
