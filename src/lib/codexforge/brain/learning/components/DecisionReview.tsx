"use client";

import { useId, useState, type FormEvent } from "react";
import type { ProjectMemoryEntry } from "../project-learning";
import { DecisionReviewError, supersedeDecision } from "../project-learning-client";
import { isStartupEvidenceText } from "../startup-evidence";
import styles from "./ProjectMemoryPanel.module.css";

export type DecisionReviewActions = {
  onSaved: (replacement: ProjectMemoryEntry) => void;
  onConflict: (message: string) => void;
  onBriefingPending: (message: string, decisionId: string, replacementText: string) => void;
};

export function SupersedeDecision({ entry, onSaved, onConflict, onBriefingPending }: { entry: ProjectMemoryEntry } & DecisionReviewActions) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const helpId = useId();
  const trimmed = text.trim();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !trimmed) return;
    if (!isStartupEvidenceText(trimmed)) {
      setError("Enter one line of plain decision text suitable for the project briefing.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const replacement = await supersedeDecision(entry.id, trimmed);
      onSaved(replacement);
    } catch (cause) {
      if (cause instanceof DecisionReviewError && cause.code === "briefing_pending") {
        onBriefingPending(cause.message, entry.id, trimmed);
      } else if (cause instanceof DecisionReviewError && (cause.status === 409 || cause.status === 404)) {
        onConflict(cause.message);
      } else {
        setError(cause instanceof TypeError ? "The local server could not be reached. Try saving again."
          : cause instanceof Error ? cause.message : "The replacement could not be saved.");
      }
    } finally {
      setPending(false);
    }
  }

  if (!editing) return (
    <button type="button" className={styles.button} onClick={() => setEditing(true)}>Supersede decision</button>
  );
  return (
    <form onSubmit={submit} className={styles.editor} aria-label="Supersede decision">
      <label>
        Replacement decision
        <input type="text" required maxLength={480} value={text} disabled={pending} autoFocus
          aria-describedby={helpId} onChange={event => { setText(event.target.value); setError(""); }} />
      </label>
      <p id={helpId}>Earlier outcomes stay with the original decision.</p>
      {error && <p role="alert">{error}</p>}
      <div className={styles.views}>
        <button type="submit" disabled={pending || !trimmed}>{pending ? "Saving…" : "Save replacement"}</button>
        <button type="button" disabled={pending} onClick={() => {
          setEditing(false); setText(""); setError("");
        }}>Cancel</button>
      </div>
    </form>
  );
}

export function DecisionVersions({ entry, byId, onInspect }: {
  entry: ProjectMemoryEntry;
  byId: Map<string, ProjectMemoryEntry>;
  onInspect?: (id: string) => void;
}) {
  const links = [
    { label: "Replaces", id: entry.supersedesDecisionId },
    { label: "Replaced by", id: entry.supersededByDecisionId },
  ].filter(link => link.id);
  if (!links.length) return null;
  return (
    <dl className={styles.versions} aria-label="Decision history">
      {entry.planningRevision && <div><dt>Operator’s request</dt><dd>{entry.planningRevision.request}</dd></div>}
      {links.map(({ id, label }) => {
        const linked = id ? byId.get(id) : undefined;
        return <div key={label}><dt>{label}</dt><dd>{linked && onInspect
          ? <button type="button" className={styles.historyLink} onClick={() => onInspect(linked.id)}>{linked.text}</button>
          : linked?.text ?? "Record unavailable"}</dd></div>;
      })}
    </dl>
  );
}
