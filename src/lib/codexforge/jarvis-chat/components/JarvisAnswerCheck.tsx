"use client";

import { LocalAnchor } from "@/LocalLink";
import { useId, useMemo, useState } from "react";
import type { JarvisChatTurn } from "../jarvis-chat-types";
import { checkSavedAnswer } from "./answer-check";
import chat from "./JarvisChatPanel.module.css";
import styles from "./JarvisAnswerCheck.module.css";

export function JarvisAnswerCheck({ turn, turns }: { turn: JarvisChatTurn; turns: readonly JarvisChatTurn[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const report = useMemo(() => open && turn.assistantMessage ? checkSavedAnswer(turn, turns) : null, [open, turn, turns]);
  if (!turn.assistantMessage) return null;
  return <>
    <button type="button" className={chat.messageAction} aria-expanded={open} aria-controls={id}
      aria-label={`${open ? "Hide answer check" : "Check answer"} for reply ${turn.ordinal}`}
      onClick={() => setOpen(!open)}>{open ? "Hide answer check" : "Check answer"}</button>
    {report && <section id={id} className={styles.report} aria-label={`Answer check for reply ${turn.ordinal}`}>
      <h4>Answer check</h4>
      <p>Checked on this device against {report.messages.length === 1 ? "your message for this turn" :
        `${report.messages.length} saved user messages from this turn and its context`}.</p>
      {report.unavailable > 0 && <p>Earlier user messages unavailable for comparison · {report.unavailable}</p>}
      {report.items.length ? <ul>
        {report.items.map((item, index) => <li key={index}>
          <strong>{item.label}</strong>
          <p className={styles.claim}>{item.claim}</p>
          <p>{item.detail}</p>
          {item.sources.map((source, i) => <div key={i} className={styles.source}>
            {source.role && <span className={styles.sourceRole}>{source.role}</span>}
            <LocalAnchor href={`#user-message-${source.messageId}`}>Your message · turn {source.ordinal}</LocalAnchor>
            <q>{source.excerpt}</q>
          </div>)}
        </li>)}
      </ul> : <p>This reply has no calculation, quotation or schedule statement this checker can assess. Compare its claims with their original sources.</p>}
      {report.limited && <p>Showing the first 12 findings. More items remain unchecked.</p>}
      <details><summary>What this checks</summary>
        <p>One arithmetic operation per equation, with up to 12 whole digits and 6 decimal places per number. A standalone numeric reply can also be checked against a calculation in your question.</p>
        <p>Double-quoted wording of 4–160 characters is matched exactly. A match confirms where the words appeared.</p>
        <p>Schedule checks compare weekdays and clock times as of this reply. An explicit change to a named event or deadline replaces its earlier schedule. Open either message to see the wording. Relative dates, time zones and unnamed changes need your judgment.</p>
        <p>The comparison uses the full saved user messages listed below. The model may have received shorter excerpts. External facts, documents, units and rounding need independent review.</p>
        <nav aria-label="User messages checked">{report.messages.map(message =>
          <LocalAnchor key={message.messageId} href={`#user-message-${message.messageId}`}>Turn {message.ordinal}</LocalAnchor>
        )}</nav>
      </details>
    </section>}
  </>;
}
