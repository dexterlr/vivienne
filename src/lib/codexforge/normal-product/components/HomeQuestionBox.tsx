"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS } from "../../jarvis-chat/jarvis-chat-policy";
import { prepareJarvisHomeDraft } from "../../jarvis-chat/jarvis-home-draft";
import { usePasteAwareInput } from "../../jarvis-chat/components/PastedPreference";
import type { JarvisChatPasteMode } from "../../jarvis-chat/jarvis-chat-types";
import { BLENDER_CLIP_STARTER } from "../../jarvis-chat/jarvis-local-shot-brief";
import styles from "./ProductHomePanel.module.css";

export function HomeQuestionBox() {
  const router = useRouter();
  const input = useRef<HTMLTextAreaElement>(null);
  const [question, setQuestion] = useState("");
  const [pasteMode, setPasteMode] = useState<JarvisChatPasteMode>();
  const questionInput = usePasteAwareInput(question, pasteMode, (text, mode) => {
    setQuestion(text);
    setPasteMode(mode);
  });
  const [error, setError] = useState(false);
  return (
    <form className={styles.question} onSubmit={event => {
      event.preventDefault();
      try {
        const destination = prepareJarvisHomeDraft(question.trim() ? question : "", pasteMode);
        setError(false);
        router.push(destination);
      } catch {
        setError(true);
      }
    }}>
      <label htmlFor="home-question">Ask Vivienne</label>
      <div className={styles.questionControls}>
        <textarea ref={input} id="home-question" rows={2} value={question} maxLength={JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS}
          placeholder="Ask a question or describe a clip" {...questionInput}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button type="submit">{question.trim() ? "Continue in chat" : "New chat"}</button>
      </div>
      {!question.trim() && (
        <button type="button" className={styles.briefExample} onClick={() => {
          setQuestion(BLENDER_CLIP_STARTER);
          setError(false);
          input.current?.focus();
        }}>Try a Blender clip</button>
      )}
      {error && <p role="alert">Your question is still here. Try opening chat again.</p>}
    </form>
  );
}
