"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { TodaySuggestion } from "../home-today";
import styles from "./HomeTodayPanel.module.css";

const storageKey = "vivienne.home.today.choices.v1";
const changeEvent = "vivienne-home-today-choices";
const digest = /^[a-f0-9]{64}$/;
type Choice = { id: string; version: string; snoozedOn: string | null };

function subscribe(update: () => void) {
  function changed(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) update();
  }
  window.addEventListener("storage", changed);
  window.addEventListener(changeEvent, update);
  return () => {
    window.removeEventListener("storage", changed);
    window.removeEventListener(changeEvent, update);
  };
}

function snapshot() {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}

function choicesFrom(raw: string | null | undefined): Choice[] {
  try {
    const data: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(data) ? data.filter(c => c && digest.test(c.id) && digest.test(c.version) &&
      (c.snoozedOn === null || /^\d{4}-\d{2}-\d{2}$/.test(c.snoozedOn))) : [];
  } catch { return []; }
}

type Hide = (item: TodaySuggestion, snooze: boolean) => void;
function Recommendation({ label, item, hide }: { label?: string; item: TodaySuggestion; hide: Hide }) {
  return <div className={styles.recommendation}>
    {label && <h4>{label}</h4>}
    <strong>{item.title}</strong>
    <p>{item.detail}</p>
    <div className={styles.controls}>
      <LocalAnchor href={item.href} aria-label={item.action + " · " + item.title}>{item.action} <span aria-hidden="true">→</span></LocalAnchor>
      <details key={item.id}>
        <summary aria-label={"Options for " + item.title}>Options</summary>
        <div>
          <button type="button" onClick={() => hide(item, true)}>Snooze until tomorrow</button>
          <button type="button" onClick={() => hide(item, false)}>Dismiss suggestion</button>
        </div>
      </details>
    </div>
  </div>;
}

export function HomeTodayPanelSuggestions({ items, day, partial }: { items: TodaySuggestion[]; day: string; partial: boolean }) {
  const raw = useSyncExternalStore<string | null | undefined>(subscribe, snapshot, () => undefined);
  const [temporary, setTemporary] = useState<Choice[] | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; undo?: TodaySuggestion } | null>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (feedback) (undoButton.current ?? heading.current)?.focus();
  }, [feedback]);

  if (!items.length) return null;
  const choices = temporary ?? choicesFrom(raw);
  const active = new Map(choices.filter(c => c.snoozedOn === null || c.snoozedOn >= day).map(c => [c.id, c]));
  const hidden = items.filter(item => active.get(item.id)?.version === item.version);
  const visible = items.filter(item => active.get(item.id)?.version !== item.version);
  const next = visible[0];
  const dueNext = visible.filter(item => item !== next && item.upcoming)
    .sort((a, b) => a.upcoming!.localeCompare(b.upcoming!))[0];
  const otherWarnings = visible.filter(item => item.warning && item !== next && item !== dueNext);
  const warning = otherWarnings.find(item => item.upcoming) ?? otherWarnings[0];

  function save(choices: Choice[]) {
    try {
      if (choices.length) localStorage.setItem(storageKey, JSON.stringify(choices));
      else localStorage.removeItem(storageKey);
      setTemporary(null);
      window.dispatchEvent(new Event(changeEvent));
    } catch {
      setTemporary(choices);
    }
  }

  function hide(item: TodaySuggestion, snooze: boolean) {
    const others = (temporary ?? choicesFrom(snapshot())).filter(c => c.id !== item.id && (c.snoozedOn === null || c.snoozedOn >= day));
    const snoozedOn = snooze ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" }).format(new Date()) : null;
    save([...others, { id: item.id, version: item.version, snoozedOn }]);
    setFeedback({ message: snooze ? `Snoozed “${item.title}” until tomorrow.` : `Dismissed “${item.title}” until it changes.`, undo: item });
  }

  function restore(item: TodaySuggestion) {
    save((temporary ?? choicesFrom(snapshot())).filter(c => c.id !== item.id || c.version !== item.version));
    setFeedback({ message: `Restored “${item.title}”.` });
  }

  return <div role="region" aria-labelledby="home-suggestions-title" className={styles.suggestions}>
    <h3 id="home-suggestions-title" ref={heading} tabIndex={-1}>Next action</h3>
    {partial && <p className={styles.coverage}>Based on the records Home could load.</p>}
    {raw === undefined ? <p>Loading your suggestions…</p> : <>
      {next ? <Recommendation item={next} hide={hide} /> : <p>All current suggestions are hidden. Open Hidden suggestions to revisit one.</p>}
      {(dueNext || warning) && <div className={styles.lookAhead}>
        {dueNext && <Recommendation label="Due next" item={dueNext} hide={hide} />}
        {warning && <Recommendation label={warning.upcoming ? "Early warning" : "Needs a look"} item={warning} hide={hide} />}
      </div>}
      {feedback && <div className={styles.feedback}>
        <span role="status">{feedback.message}</span>
        {feedback.undo && hidden.some(item => item.id === feedback.undo?.id && item.version === feedback.undo.version) &&
          <button ref={undoButton} type="button" onClick={() => feedback.undo && restore(feedback.undo)}>Undo</button>}
      </div>}
      {temporary !== null && <p className={styles.coverage}>Browser storage is unavailable. These choices last for this visit.</p>}
      {hidden.length > 0 && <details className={styles.hidden}>
        <summary>Hidden suggestions ({hidden.length})</summary>
        <p>Changed records and newly urgent deadlines reappear when you reopen Home.</p>
        <ul>{hidden.map(item => <li key={item.id}>
          <span><LocalAnchor href={item.href}>{item.title}</LocalAnchor>
            <small>{item.action} · {active.get(item.id)?.snoozedOn ? "Snoozed until tomorrow" : "Dismissed until changed"}</small></span>
          <button type="button" aria-label={"Restore " + item.title} onClick={() => restore(item)}>Restore</button>
        </li>)}</ul>
      </details>}
    </>}
  </div>;
}
