"use client";
import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useEffect, useRef, useState } from "react";
import { CodexForgeAppShell } from "../navigation-shell";
import type { CodingTrialView, TrialAction } from "./coding-trial";
import { ProposalReviewerPanel } from "./ProposalReviewerPanel";
import styles from "./CodingTrialPanel.module.css";

const stages = { proposed: "Awaiting approval", approved: "Approved", applying: "Application pending", applied: "Applied", checked: "Check complete" };

function EditExcerpt({ before, after }: { before: string; after: string }) {
  const original = before.split(/\r\n?|\n/);
  const updated = after.split(/\r\n?|\n/);
  let firstLine = 0;
  while (firstLine < Math.min(original.length, updated.length) && original[firstLine] === updated[firstLine]) firstLine++;
  let endBefore = original.length, endAfter = updated.length;
  while (endBefore > firstLine && endAfter > firstLine && original[endBefore - 1] === updated[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  return <>
    <p>Change at line {firstLine + 1}</p>
    <div className={styles.diff}>
      <div><h3>Before</h3><pre>{original.slice(firstLine, endBefore).join("\n") || "(empty)"}</pre></div>
      <div><h3>After</h3><pre>{updated.slice(firstLine, endAfter).join("\n") || "(empty)"}</pre></div>
    </div>
    <details><summary>Compare complete file versions</summary>
      <h3>Original file</h3><pre>{before}</pre>
      <h3>Proposed file</h3><pre>{after}</pre>
    </details>
  </>;
}

async function readTrial(url: string, options: RequestInit): Promise<CodingTrialView> {
  const response = await fetch(url, { ...options, cache: "no-store" });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.error?.message || "Could not open the saved coding proposal.");
  return data.trial;
}

export function CodingTrialPanel({ id, conversation, view }: { id: string; conversation: string; view: "review" | "validation" }) {
  const [trial, setTrial] = useState<CodingTrialView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const stageStatus = useRef<HTMLParagraphElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const completedAction = useRef<{ button: HTMLButtonElement; action: TrialAction } | null>(null);
  const review = view === "review";
  const path = review ? "/patch-preview-workbench" : "/validation";
  const query = "?proposal=" + id + "&conversation=" + conversation;
  const endpoint = id && conversation ? "/api/codexforge/coding-trial/" + id + "?conversation=" + conversation : "";
  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    readTrial(endpoint, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setTrial(value); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [endpoint]);

  useEffect(() => {
    const completed = completedAction.current;
    completedAction.current = null;
    if (!completed || (document.activeElement !== document.body && document.activeElement !== completed.button)) return;
    const destination = completed.action === "check" ? resultHeading : stageStatus;
    destination.current?.focus();
  }, [trial]);

  async function advance(action: TrialAction, button: HTMLButtonElement) {
    if (!trial || busy) return;
    const hadFocus = document.activeElement === button;
    setBusy(true);
    setError("");
    try {
      const updated = await readTrial(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reviewDigest: trial.reviewDigest }) });
      if (hadFocus && updated.stage !== trial.stage) completedAction.current = { button, action };
      setTrial(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The action could not finish. Reopen the saved review.");
      try { setTrial(await readTrial(endpoint, {})); } catch { /* Retain the last review and its error. */ }
    } finally { setBusy(false); }
  }

  const needsOriginal = trial?.stage === "proposed" || trial?.stage === "approved";
  const stale = trial && (trial.fileState === "changed" || trial.fileState === "unavailable" ||
    (needsOriginal && trial.fileState !== "original") || (!needsOriginal && trial.stage !== "applying" && trial.fileState !== "proposed"));
  const result = trial?.result;
  const selectedFile = trial?.kind === "project-file";
  const workspaceLabel = trial && !selectedFile ? "Greeting test project" : "Project Files";
  const subject = trial && !selectedFile ? "the greeting change" : "the file change";
  return <CodexForgeAppShell activePath={path} workspaceLabel={workspaceLabel} focusMode pageChrome="minimal" showRightRail={false}>
    <div className={styles.panel}>
      <LocalAnchor href={conversation ? "/jarvis?conversation=" + conversation : "/jarvis"}>← Back to Vivienne chat</LocalAnchor>
      <header><p>{workspaceLabel}</p><h1>{review ? "Review " : "Validate "}{subject}</h1></header>
      {(!endpoint || error) && <p role="alert">{error || "This link is incomplete. Reopen the proposal from its Vivienne conversation."}</p>}
      {endpoint && !trial && !error && <p role="status">Loading saved proposal…</p>}
      {trial && <>
        {stale && <p className={styles.notice}>The current file differs from the expected revision or is unavailable. {result ? "The saved result below belongs to the earlier check." : "Start a fresh proposal from Vivienne to review a new change."}</p>}
        {review && (
          <section><h2>Exact change</h2>
            {selectedFile ? <EditExcerpt before={trial.before} after={trial.after} /> : <div className={styles.diff}>
              <div><h3>Before</h3><pre>{trial.before}</pre></div>
              <div><h3>After</h3><pre>{trial.after}</pre></div>
            </div>}
            <details><summary>Review fingerprint (SHA-256)</summary><code>{trial.reviewDigest}</code></details>
          </section>
        )}
        <p ref={stageStatus} role="status" tabIndex={-1}><strong>{stages[trial.stage]}</strong> · <code>{trial.filePath}</code></p>
        {review && trial.id === id && trial.conversationId === conversation &&
          <ProposalReviewerPanel key={trial.reviewDigest} id={id} conversation={conversation}
            revision={trial.reviewDigest} filePath={trial.filePath} stale={Boolean(stale)} />}
        {review && <>
          {trial.stage === "proposed" && <button disabled={busy || Boolean(stale)} onClick={event => advance("approve", event.currentTarget)}>Approve exact change</button>}
          {(trial.stage === "approved" || trial.stage === "applying") && <button disabled={busy || Boolean(stale)} onClick={event => advance("apply", event.currentTarget)}>Apply approved change</button>}
          <Link prefetch={false} href={"/validation" + query}>{result ? "Reopen saved result" : "Open validation"}</Link>
        </>}
        {!review && <>
          <section><h2>{selectedFile ? "File check" : "Greeting check"}</h2><code>{trial.checkLabel}</code>
            {trial.stage === "applied" && <p><button disabled={busy || trial.fileState === "unavailable"} onClick={event => advance("check", event.currentTarget)}>{selectedFile ? "Run file check" : "Run greeting check"}</button></p>}
            {!result && trial.stage !== "applied" && <p>Approve and apply the change in Patch Review to enable this check.</p>}
          </section>
          {result && <section aria-label="Saved check result"><h2 ref={resultHeading} tabIndex={-1}>{result.passed ? "Check passed" : result.ran ? "Check failed" : "Check blocked"}</h2>
            <p>{new Date(result.checkedAt).toLocaleString()}{result.ran && " · Exit code " + result.exitCode}</p>
            <pre>{result.output}</pre>
            <details><summary>Checked file fingerprint (SHA-256)</summary><code>{result.sourceDigest}</code></details>
          </section>}
          <Link prefetch={false} href={"/patch-preview-workbench" + query}>Open exact change</Link>
        </>}
      </>}
    </div>
  </CodexForgeAppShell>;
}
