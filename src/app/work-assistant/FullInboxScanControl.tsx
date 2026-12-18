"use client";

import { useEffect, useRef, useState } from "react";
import { isVerifiedGmail } from "./gmail-scan-checkpoint";
import { mailboxPath } from "./useWorkInbox";
import { fullInboxReader, runFullInboxScan, type ScanChanges, type ScanPage, type ScanProgress } from "./work-full-inbox-scan";
import styles from "./InboxPlanner.module.css";

type Props = ScanChanges & {
  page: ScanPage;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  getSessionSignal: () => AbortSignal | undefined;
};

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    function abort() {
      window.clearTimeout(timer);
      reject(signal.reason);
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

function scanStatus(progress: ScanProgress) {
  const { phase, checked, loaded, skipped, shortened, retryAt, note } = progress;
  const state = {
    reading: "Scanning", listing: "Loading older mail", paused: "Paused", stopped: "Stopped",
    waiting: "Gmail is busy. Retrying at " + (retryAt ? new Date(retryAt).toLocaleTimeString() : ""),
    finished: "Inbox scan finished", expired: "Reconnect this mailbox to continue",
  }[phase];
  return [state, checked + " of " + loaded + " loaded messages checked", shortened ? shortened + " shortened" : "",
    skipped ? skipped + " unavailable" : "", note, phase === "finished" ? "Refresh inbox to check for new mail." : ""]
    .filter(Boolean).join(" · ");
}

export function FullInboxScanControl({ page, disabled, onBusyChange, getSessionSignal, onPage, onBodies, onExpire }: Props) {
  const { mailbox } = page;
  const active = useRef<{ controller: AbortController; release: () => void } | null>(null);
  const [progress, setProgress] = useState<ScanProgress>();
  const running = progress && ["listing", "reading", "waiting"].includes(progress.phase);
  const resume = progress?.phase === "paused" || progress?.phase === "stopped";
  const blocked = disabled || page.loading || (!!page.error && !page.nextPageToken) ||
    progress?.phase === "expired" || progress?.phase === "finished";

  useEffect(() => () => {
    const run = active.current;
    active.current = null;
    run?.controller.abort();
    run?.release();
  }, [mailbox.accountId]);

  async function start() {
    if (active.current || blocked || !isVerifiedGmail(mailbox)) return;
    const session = getSessionSignal();
    if (!session || session.aborted) {
      setProgress({ phase: "expired", checked: 0, loaded: page.messages.length, skipped: 0, shortened: 0 });
      return;
    }
    const run = { controller: new AbortController(), release: () => onBusyChange(false) };
    const signal = AbortSignal.any([run.controller.signal, session]);
    // A pause can commit the current batch. A disconnected or replaced mailbox cannot.
    const current = () => active.current === run && !session.aborted && getSessionSignal() === session;
    active.current = run;
    onBusyChange(true);
    try {
      await runFullInboxScan(page, {
        ...fullInboxReader(params => mailboxPath(mailbox, params), signal),
        sleep,
        onPage: (...args) => { if (current()) onPage(...args); },
        onBodies: (...args) => { if (current()) onBodies(...args); },
        onExpire: account => { if (current()) onExpire(account); },
        onProgress: value => { if (current()) setProgress(value); },
      }, signal, progress?.retryAt);
    } finally {
      if (active.current === run) {
        if (!current()) setProgress(undefined);
        active.current = null;
        run.release();
      }
    }
  }

  if (!isVerifiedGmail(mailbox)) return null;
  return <div className={styles.tools}>
    {running
      ? <button type="button" className={styles.control} onClick={() => active.current?.controller.abort()}>Pause scan</button>
      : <button type="button" className={styles.primary} disabled={blocked}
          onClick={() => void start()}>{resume ? "Resume scan" : "Scan entire inbox"}</button>}
    <span className={styles.muted} role="status">
      {mailbox.label} · {progress ? scanStatus(progress) : "Checks message text on this device. You can pause at any time."}
    </span>
  </div>;
}
