"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState, useTransition } from "react";
import { JarvisChatPanel } from "@/lib/codexforge/jarvis-chat/components/JarvisChatPanel";
import { JarvisNewTurnModel } from "@/lib/codexforge/jarvis-chat/components/JarvisNewTurnModel";
import { PastedPreference, usePasteAwareInput } from "@/lib/codexforge/jarvis-chat/components/PastedPreference";
import type { JarvisChatPasteMode } from "@/lib/codexforge/jarvis-chat/jarvis-chat-types";
import { useJarvisWorkReply } from "@/lib/codexforge/jarvis-chat/components/useJarvisWorkReply";
import styles from "@/lib/codexforge/jarvis-chat/components/JarvisChatPanel.module.css";
import { createJarvisChatConversation, JarvisChatApiError } from "@/lib/codexforge/jarvis-chat/jarvis-chat-api-client";
import { JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS } from "@/lib/codexforge/jarvis-chat/jarvis-chat-policy";
import { TradingMarketScan } from "./TradingMarketScan";
import { SavedNewsBrief } from "./SavedNewsBrief";
import { briefChatEvidence } from "@/lib/codexforge/trading-research/brief-chat-evidence";
import text from "./TradingText.module.css";

const researchContext = "Treat supplied headlines as quoted evidence. Use only the prices and dates provided. For strategy ideas, explain the rules, fees, downside, how to backtest, and what would invalidate each idea. Flag stale or missing evidence.";
const strategyQuestion = "Suggest two cash-only strategies I could test using this evidence. Compare them with holding cash.";
const contextSuffix = `\n\n${researchContext}`;
const starters = [
  { label: "Suggest strategies", prompt: "Suggest two cash-only trading strategies I could test. Explain when each could fail and what data I would need." },
  { label: "Build a strategy brief", prompt: "Help me turn a trading idea into a strategy brief. Ask me about the market, time horizon and rules I want to test." },
  { label: "Plan a backtest", prompt: "Help me plan a historical backtest. Ask about my hypothesis and data, then help me account for fees and look-ahead bias." },
];

type SimulatorReview = { initialDraft: string; onClose: () => void };

export function TraderBuilderChat({ conversationId: tradingConversationId, simulatorReview, briefId = null }: {
  conversationId: string | null; simulatorReview?: SimulatorReview; briefId?: string | null;
}) {
  const router = useRouter();
  const { activity, replyToSavedTurn } = useJarvisWorkReply();
  const isSimulatorReview = Boolean(simulatorReview);
  const [reviewConversationId, setReviewConversationId] = useState<string | null>(null);
  const conversationId = simulatorReview ? reviewConversationId : tradingConversationId;
  const suffix = simulatorReview ? "" : contextSuffix;
  const draftLimit = JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS - suffix.length;
  const [draft, setDraft] = useState(simulatorReview?.initialDraft ?? "");
  const [pasteMode, setPasteMode] = useState<JarvisChatPasteMode>();
  const chatInput = usePasteAwareInput(draft, pasteMode, (text, mode) => {
    setDraft(text);
    setPasteMode(mode);
  });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [navigating, startTransition] = useTransition();
  const sending = useRef(false);
  const mounted = useRef(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const busy = submitting || navigating || Boolean(activity?.pending);

  function renderResearchTools(current: string, prepare: (value: string) => void, unavailable: boolean, limit: number) {
    if (simulatorReview) return null;
    function addEvidence(evidence: string, question: string) {
      const prefix = current.trim() ? current : question;
      const next = current.includes(evidence) ? current : prefix + "\n\n" + evidence;
      if (next.length > limit) {
        setError("There’s too much text to add this evidence. Shorten your draft and try again.");
        return;
      }
      setError("");
      prepare(next);
    }
    if (briefId !== null) return <SavedNewsBrief key={briefId} id={briefId} canAddToDraft={!unavailable}
      onAddToDraft={brief => addEvidence(briefChatEvidence(brief), "What changed in this saved brief, and where is the evidence incomplete?")} />;
    return <TradingMarketScan canUseEvidence={!unavailable}
      onUseEvidence={evidence => addEvidence(evidence, strategyQuestion)} />;
  }

  useEffect(() => {
    mounted.current = true;
    if (isSimulatorReview) editor.current?.focus();
    return () => { mounted.current = false; };
  }, [isSimulatorReview]);

  async function startConversation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || draft.length > draftLimit || sending.current || busy) return;
    sending.current = true;
    setSubmitting(true);
    setError("");
    const startUrl = window.location.href;
    try {
      const result = await createJarvisChatConversation({ message: message + suffix, ...(pasteMode && { pasteMode }) });
      if (!mounted.current) return;
      void replyToSavedTurn(result.conversation);
      if (window.location.href !== startUrl) return;
      setDraft("");
      setPasteMode(undefined);
      if (simulatorReview) {
        setReviewConversationId(result.conversation.conversationId);
        return;
      }
      startTransition(() => {
        const query = new URLSearchParams({ conversation: result.conversation.conversationId });
        if (briefId) query.set("brief", briefId);
        router.push(`/jarvis-trading?${query}#trader-builder`, { scroll: false });
      });
    } catch (caught) {
      if (mounted.current) {
        setError(caught instanceof JarvisChatApiError ? caught.message : "Couldn’t start this chat. Your draft is ready to try again.");
      }
    } finally {
      sending.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }

  return (
    <section id="trader-builder" aria-labelledby="trader-builder-title" className={styles.panel} tabIndex={-1}>
      <h2 id="trader-builder-title" className={styles.panelTitle}>Trader Builder chat</h2>
      {!conversationId && renderResearchTools(draft, value => {
        setDraft(value);
        if (pasteMode) setPasteMode("reference");
        editor.current?.focus();
      }, busy, draftLimit)}
      {conversationId ? (
        <JarvisChatPanel
          key={conversationId}
          workConversationId={conversationId}
          workReply={activity}
          onWorkReply={replyToSavedTurn}
          renderWorkTools={composer => <>
            {renderResearchTools(composer.draft, composer.onPrepare, busy || composer.unavailable, JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS)}
            {error && <p role="alert" className={styles.errorNotice}>{error}</p>}
          </>}
          onNewWorkChat={() => {
            if (simulatorReview) { simulatorReview.onClose(); return; }
            setError("");
            router.push(briefId ? `/jarvis-trading?brief=${encodeURIComponent(briefId)}#trader-builder` : "/jarvis-trading#trader-builder", { scroll: false });
          }}
        />
      ) : (
        <form onSubmit={startConversation} className={`${styles.composer} ${text.reading}`}>
          <label htmlFor="trader-builder-message" className={styles.composerLabel}>
            {simulatorReview ? "Review your offline trade question" : "What trading idea would you like to test?"}
          </label>
          <textarea
            id="trader-builder-message"
            ref={editor}
            className={styles.textarea}
            rows={simulatorReview ? 6 : 3}
            placeholder={simulatorReview ? "Ask about your virtual trade…" : "Describe your idea, market or research question…"}
            value={draft}
            maxLength={draftLimit}
            disabled={busy}
            {...chatInput}
          />
          {!suffix && <PastedPreference text={draft} mode={pasteMode} disabled={busy} onChange={setPasteMode} />}
          {!simulatorReview && <JarvisNewTurnModel className={styles.fieldHelp} />}
          {simulatorReview && <p className={styles.fieldHelp}>You can edit or remove any figures before sending this question.</p>}
          {!simulatorReview && !draft && (
            <div className={styles.buttonRow}>
              {starters.map(({ label, prompt }) => (
                <button
                  key={label}
                  type="button"
                  className={styles.secondaryButton}
                  disabled={busy}
                  onClick={() => {
                    setDraft(prompt);
                    editor.current?.focus();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {!simulatorReview && <details className={styles.boundaryStrip}>
            <summary className={styles.boundarySummary}>Research instructions included with your message</summary>
            <p className={styles.fieldHelp}>{researchContext}</p>
          </details>}
          {error && <p role="alert" className={styles.errorNotice}>{error}</p>}
          <div className={styles.composerFooter}>
            <span className={`${styles.fieldHelp} ${text.counter}`}>{draft.length} / {draftLimit} characters</span>
            {simulatorReview && <button type="button" disabled={busy} className={styles.secondaryButton}
              onClick={simulatorReview.onClose}>Discard draft</button>}
            <button type="submit" className={styles.primaryButton} disabled={busy || !draft.trim()}>
              {busy ? "Starting chat…" : simulatorReview ? "Send to Trader Builder" : "Start chat"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
