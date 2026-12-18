"use client";

import { useEffect, useRef, useState } from "react";
import type { ProposalReviewerResult } from "./proposal-reviewer";

type Binding = { id: string; conversation: string; revision: string; filePath: string };
type Props = Binding & { stale: boolean };
type State =
  | { kind: "loading" | "ready" | "working" }
  | { kind: "error"; message: string; retry: "read" | "review" }
  | { kind: "saved"; result: ProposalReviewerResult };

function isBoundResult(value: unknown, props: Binding): value is ProposalReviewerResult {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  const number = (key: string, min = 0) => {
    const n = r[key];
    return typeof n === "number" && Number.isSafeInteger(n) && n >= min;
  };
  return r.version === 1 && r.kind === "deterministic-change-facts" &&
    r.proposalId === props.id && r.conversationId === props.conversation && r.reviewDigest === props.revision &&
    r.filePath === props.filePath && number("firstChangedLine", 1) && number("originalChangedLines") &&
    number("proposedChangedLines") && number("beforeBytes") && number("afterBytes") &&
    typeof r.whitespaceOnly === "boolean" && typeof r.lineEndingsChanged === "boolean" && typeof r.finalNewlineChanged === "boolean";
}

async function requestReview(endpoint: string, props: Binding, action: "read" | "review", signal: AbortSignal): Promise<State> {
  try {
    const response = await fetch(endpoint, {
      ...(action === "review" ? { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "review", reviewDigest: props.revision }) } : {}),
      cache: "no-store", mode: "same-origin", redirect: "error", signal,
    });
    if (!response.ok) {
      if (response.status === 404 || response.status === 409) {
        return { kind: "error", retry: "read", message: "This review could not be matched to the saved revision. Reopen the exact change from its Vivienne chat." };
      }
      throw new Error();
    }
    const data = await response.json();
    if (data?.ok === true) {
      if (isBoundResult(data.review, props)) return { kind: "saved", result: data.review };
      if (action === "read" && data.review === null) return { kind: "ready" };
    }
    return { kind: "error", retry: "read", message: "The reply did not identify this exact proposal revision. No findings are shown." };
  } catch {
    return { kind: "error", retry: action, message: action === "read"
      ? "Could not load the saved review. Try loading it again."
      : "The saved review could not be confirmed. Retry for this same revision." };
  }
}

export function ProposalReviewerPanel({ id, conversation, revision, filePath, stale }: Props) {
  const endpoint = "/api/codexforge/coding-trial/" + id + "/reviewer?" + new URLSearchParams({ conversation, revision });
  const [state, setState] = useState<State>({ kind: "loading" });
  const pending = useRef<AbortController | null>(null);
  const initiatingButton = useRef<HTMLButtonElement | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    // Loading only reads an existing receipt; an explicit click is required to produce one.
    requestReview(endpoint, { id, conversation, revision, filePath }, "read", controller.signal)
      .then(next => { if (!controller.signal.aborted) { pending.current = null; setState(next); } });
    return () => { pending.current?.abort(); pending.current = null; };
  }, [endpoint, id, conversation, revision, filePath]);

  useEffect(() => {
    if (state.kind === "loading" || state.kind === "working") return;
    const button = initiatingButton.current;
    initiatingButton.current = null;
    if (button && (document.activeElement === document.body || document.activeElement === button)) status.current?.focus();
  }, [state.kind]);

  async function run(action: "read" | "review", button: HTMLButtonElement) {
    if (pending.current || (action === "review" && stale)) return;
    initiatingButton.current = document.activeElement === button ? button : null;
    const controller = new AbortController();
    pending.current = controller;
    setState({ kind: action === "review" ? "working" : "loading" });
    const next = await requestReview(endpoint, { id, conversation, revision, filePath }, action, controller.signal);
    if (!controller.signal.aborted) { pending.current = null; setState(next); }
  }

  const result = state.kind === "saved" ? state.result : null;
  const busy = state.kind === "loading" || state.kind === "working";
  return <section aria-label="Local Reviewer">
    <h2>Local Reviewer</h2>
    <p>Get a deterministic comparison of the two saved file versions. No AI model is called, no code is run, and the change is not approved or applied.</p>
    <p ref={status} tabIndex={-1} role="status">{state.kind === "loading" ? "Loading saved review…" : state.kind === "working" ? "Reviewing saved proposal…"
      : result ? "Review saved for this revision." : state.kind === "ready" ? "Not reviewed." : "Review unavailable."}</p>
    {state.kind === "error" && <p role="alert">{state.message}</p>}
    {stale && <p>{result ? "These findings describe the saved proposal, not the current file."
      : "The current file is unavailable or no longer matches this proposal. Start a fresh proposal to request a review."}</p>}
    {result ? <>
      <ul>
        <li>First changed line: {result.firstChangedLine}. Changed span: {result.originalChangedLines} original {result.originalChangedLines === 1 ? "line" : "lines"}, {result.proposedChangedLines} proposed {result.proposedChangedLines === 1 ? "line" : "lines"}.</li>
        <li>File size: {result.beforeBytes} bytes before; {result.afterBytes} bytes after.</li>
        <li>{result.whitespaceOnly ? "Only whitespace differs." : "Non-whitespace text differs."}
          {result.lineEndingsChanged && " Line endings changed."}{result.finalNewlineChanged && " The final newline changed."}</li>
      </ul>
      <details><summary>Reviewed file and revision</summary>
        <p><code>{filePath}</code></p><p><code>{result.reviewDigest}</code></p>
      </details>
    </> : state.kind === "error" && state.retry === "read"
      ? <button type="button" onClick={event => void run("read", event.currentTarget)}>Reload saved review</button>
      : <button type="button" disabled={busy || stale} onClick={event => void run("review", event.currentTarget)}>{state.kind === "error" ? "Retry this review" : "Review saved proposal"}</button>}
  </section>;
}
