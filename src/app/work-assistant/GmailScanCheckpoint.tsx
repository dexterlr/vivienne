"use client";

import { useEffect, useRef, useState } from "react";
import { isVerifiedGmail, removeGmailCheckpoint, saveGmailCheckpoint,
  type CheckpointInfo, type GmailCheckpointPage } from "./gmail-scan-checkpoint";
import styles from "./InboxPlanner.module.css";

function MailboxCheckpoint({ page, visible }: { page: GmailCheckpointPage; visible: boolean }) {
  // Bind the writer to the exact revision read by useWorkInbox. A second read here
  // could silently overwrite a newer save from another tab with this tab's old page.
  const [info, setInfo] = useState<CheckpointInfo | null>(page.checkpointInfo ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const committed = useRef<GmailCheckpointPage | null>(page.checkpointUnchanged ? page : null);
  const writing = useRef(false);
  const mailbox = page.mailbox;
  useEffect(() => {
    if (!info || busy || error || writing.current || !page.checkpointReady || page.error) return;
    if (page.loading && !page.messages.length) return;
    const prior = committed.current;
    if (prior?.messages === page.messages && prior.nextPageToken === page.nextPageToken &&
      prior.freshTraversalComplete === page.freshTraversalComplete) return;
    // Commit each completed batch immediately. While a write is in flight, a newer
    // batch will be picked up by the effect when the new revision arrives.
    writing.current = true;
    const changed = prior ? new Set(page.messages.filter((message, i) => message !== prior.messages[i]).map(message => message.id)) : undefined;
    void saveGmailCheckpoint(page, info, changed).then(saved => {
      committed.current = page;
      writing.current = false;
      setInfo(saved);
    }).catch(problem => {
      writing.current = false;
      setError(problem instanceof Error ? problem.message : "Couldn’t save progress on this device.");
    });
  }, [info, busy, error, page]);

  async function change(remove: boolean) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true); setError("");
    try {
      if (remove && info) {
        await removeGmailCheckpoint(mailbox, info);
        committed.current = null; setInfo(null);
      } else {
        const next = await saveGmailCheckpoint(page, info);
        committed.current = page; setInfo(next);
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t update the local copy.");
    } finally { writing.current = false; setBusy(false); }
  }

  if (!visible) return null;
  return <div className={styles.tools} aria-label={"Local scan progress for " + mailbox.label}>
    {info ? <><span className={styles.muted} role="status">{mailbox.label} · Saved locally · {info.count} messages · {info.scanned} scanned</span>
      <button type="button" className={styles.control} disabled={busy} onClick={() => void change(true)}>Remove local copy</button></>
      : <><button type="button" className={styles.control} disabled={busy || !page.messages.length || !!page.error}
        onClick={() => void change(false)}>Save local progress</button>
        <span className={styles.muted}>Automatically save {mailbox.label} summaries, planned actions and scan progress in this browser.</span></>}
    {error && <span className={styles.notice} role="alert">{error}</span>}
  </div>;
}

export function GmailScanCheckpoint({ pages, activeAccount = "" }: { pages: GmailCheckpointPage[]; activeAccount?: string }) {
  return <>{pages.filter(page => isVerifiedGmail(page.mailbox)).map(page => {
    const visible = !activeAccount || activeAccount === page.mailbox.accountId;
    if (page.checkpointReady) return <MailboxCheckpoint key={page.mailbox.accountId} page={page} visible={visible} />;
    return visible && page.checkpointError && <p key={page.mailbox.accountId} className={styles.notice} role="status">
      Local storage is unavailable for {page.mailbox.label}. You can still read and scan this inbox.</p>;
  })}</>;
}
