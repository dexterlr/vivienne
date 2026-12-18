"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useRef, useState } from "react";
import { chatGPTSignInFailureMessage } from "@/lib/codexforge/chatgpt/accounts.types";
import { REVIEW_QUESTION_LIMIT } from "@/lib/codexforge/chatgpt/expert-review";
import { pendingWorkReviewSource } from "@/lib/codexforge/chatgpt/review-handoff";
import type { SignInOutcome } from "../jarvis-chatbot/review/ExpertReview";
import { parseEmailDraftForDisplay } from "./work-email-draft";
import styles from "./WorkChatGPTReview.module.css";

const Review = dynamic(() => import("../jarvis-chatbot/review/ExpertReview").then(module => module.ExpertReview), {
  loading: () => <p role="status">Opening review…</p>,
});

export function WorkChatGPTReview({ question, conversationId }: { question?: string; conversationId?: string | null }) {
  const source = conversationId && /^[0-9a-f]{24}$/u.test(conversationId) ? conversationId : "new";
  return <WorkReviewDisclosure key={source} source={source} question={question ?? ""} />;
}

function WorkReviewDisclosure({ source, question }: { source: string; question: string }) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [seed, setSeed] = useState<string | null>(null);
  const [longQuestion, setLongQuestion] = useState(false);
  const [outcome, setOutcome] = useState<SignInOutcome>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const status = url.searchParams.get("chatgpt");
    if (url.hash !== "#work-chatgpt-review" || pendingWorkReviewSource() !== source ||
        (status !== "connected" && status !== "cancelled" && status !== "failed")) return;
    const frame = window.requestAnimationFrame(() => {
      setOutcome(status);
      setFailure(status === "failed" ? chatGPTSignInFailureMessage(url.searchParams.get("reason")) : null);
      setSeed("");
      setOpen(true);
      toggle.current?.focus();
      url.searchParams.delete("chatgpt");
      url.searchParams.delete("reason");
      window.history.replaceState(window.history.state, "", url);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [source]);

  function toggleReview() {
    if (!open && seed === null) {
      const authored = parseEmailDraftForDisplay(question) ? "" : question;
      setLongQuestion(authored.length > REVIEW_QUESTION_LIMIT);
      setSeed(authored.length <= REVIEW_QUESTION_LIMIT ? authored : "");
    }
    setOpen(!open);
  }

  return (
    <section id="work-chatgpt-review" className={styles.review} aria-label="ChatGPT review">
      <button ref={toggle} type="button" className={styles.toggle} aria-expanded={open} aria-controls={id} onClick={toggleReview}>
        Ask ChatGPT <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      <div id={id} hidden={!open}>
        {seed !== null && <div className={styles.content}>
          <p>{longQuestion ? "Write a shorter question for ChatGPT, up to 600 characters." :
            "Choose a ChatGPT account and preview the exact question and evidence to send."}</p>
          <Review workSource={source} initialQuestion={seed} signInOutcome={outcome} signInFailure={failure} />
        </div>}
      </div>
    </section>
  );
}
