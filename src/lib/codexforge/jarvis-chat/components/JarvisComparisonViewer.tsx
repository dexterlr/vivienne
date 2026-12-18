"use client";

import { useId, useMemo, useRef, useState } from "react";
import type { JarvisChatTurn } from "../jarvis-chat-types";
import { comparisonsInReply, ReplyComparisonTable } from "./WorkReplyText";
import styles from "./JarvisWorkConversation.module.css";

export function JarvisComparisonViewer({ turns }: { turns: readonly JarvisChatTurn[] }) {
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const comparisons = useMemo(() => turns.flatMap((turn) => {
    if (!turn.assistantMessage || turn.newsBriefId || turn.codingProposalId) return [];
    return comparisonsInReply(turn.assistantMessage.text).map(({ table, number }) => ({
      key: `${turn.turnId}-${number}`,
      label: `Reply ${turn.ordinal} · Table ${number}`,
      table,
    }));
  }), [turns]);
  const latest = comparisons.at(-1);
  const selected = comparisons.find((entry) => entry.key === selectedKey) ?? latest;
  if (!selected) return null;

  return (
    <>
      <button
        ref={opener}
        className={styles.openComparison}
        type="button"
        aria-haspopup="dialog"
        aria-controls={id}
        onClick={() => {
          setSelectedKey(null);
          dialog.current?.showModal();
        }}
      >
        View full comparison
      </button>
      <dialog
        id={id}
        ref={dialog}
        className={styles.comparisonDialog}
        aria-labelledby={`${id}-title`}
        onClose={() => opener.current?.focus({ preventScroll: true })}
      >
        <div className={styles.comparisonDialogHeading}>
          <h2 id={`${id}-title`}>Full comparison</h2>
          <button type="button" className={styles.comparisonClose} onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        {comparisons.length > 1 && (
          <label className={styles.comparisonPicker}>
            Comparison
            <select value={selected.key} onChange={(event) => setSelectedKey(event.currentTarget.value)}>
              {comparisons.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        )}
        <ReplyComparisonTable table={selected.table} />
      </dialog>
    </>
  );
}
