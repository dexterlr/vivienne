"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkEmailInboxPage, WorkEmailMailbox, WorkEmailMessage } from "@/lib/codexforge/work-email/work-email-types";
import { triageWorkEmailBody, type FullMailPlan } from "@/lib/codexforge/work-assistant/work-email-triage";
import { isVerifiedGmail, readGmailCheckpoint, restoreCheckedPage, restoreGmailHead,
  type GmailCheckpointPage as MailboxPage } from "./gmail-scan-checkpoint";

const endpoint = "/api/codexforge/work-email";

export function mailboxPath(mailbox: WorkEmailMailbox, params?: Record<string, string>) {
  return endpoint + "/inbox?" + new URLSearchParams({ provider: mailbox.provider, accountId: mailbox.accountId, ...params });
}

const scanLimit = 25;

class InboxReadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function readJson<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { cache: "no-store", signal });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new InboxReadError(typeof body?.error === "string" ? body.error : "Couldn’t read this inbox.", response.status);
  }
  return response.json();
}

export function useWorkInbox() {
  const [accounts, setAccounts] = useState<WorkEmailMailbox[]>();
  const [pages, setPages] = useState<MailboxPage[]>([]);
  const [accountsError, setAccountsError] = useState("");
  const [expired, setExpired] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const session = useRef<AbortController | null>(null);
  const pending = useRef(new Set<string>());
  const completedCursors = useRef(new Map<string, Set<string>>());
  const historyRun = useRef<AbortController | null>(null);
  const [historyState, setHistoryState] = useState<"idle" | "running" | "pausing">("idle");
  const scanRun = useRef<AbortController | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState("");
  const revoked = useRef(new Set<string>());
  const restart = useRef(new Set<string>());
  const getSessionSignal = useCallback(() => session.current?.signal, []);

  const expireMailbox = useCallback((mailbox: WorkEmailMailbox) => {
    revoked.current.add(mailbox.accountId);
    setPages(current => current.filter(page => page.mailbox.accountId !== mailbox.accountId));
    setAccounts(current => current?.filter(account => account.accountId !== mailbox.accountId));
    setExpired(current => current.includes(mailbox.label) ? current : [...current, mailbox.label]);
  }, []);

  const refresh = useCallback(() => {
    session.current?.abort();
    historyRun.current?.abort();
    historyRun.current = null;
    setHistoryState("idle");
    scanRun.current?.abort();
    scanRun.current = null;
    setScanning(false);
    setScanStatus("");
    setAccounts(undefined);
    setPages([]);
    setAccountsError("");
    setExpired([]);
    setRevision(n => n + 1);
  }, []);

  const load = useCallback(async (mailbox: WorkEmailMailbox, signal: AbortSignal, pageToken?: string) => {
    const { accountId } = mailbox;
    const requests = pending.current;
    if (requests.has(accountId) || signal.aborted || revoked.current.has(accountId)) return;
    requests.add(accountId);
    const patch = (fn: (page: MailboxPage) => MailboxPage) => {
      if (!signal.aborted) setPages(current => current.map(page => page.mailbox.accountId === accountId ? fn(page) : page));
    };
    patch(page => ({ ...page, loading: true, error: undefined }));
    try {
      const result = await readJson<WorkEmailInboxPage>(mailboxPath(mailbox, pageToken ? { pageToken } : undefined), signal);
      if (!Array.isArray(result.messages)) throw new Error("The inbox returned an unreadable list.");
      if (signal.aborted || revoked.current.has(accountId)) return;
      if (!pageToken && isVerifiedGmail(mailbox)) {
        // Establish the account and current inbox head before exposing anything from local storage.
        // Storage failures must leave live inbox reads available and must not silently replace saved work.
        const fresh = { ...result, messages: [...new Map(result.messages.map(item => [item.id, item])).values()] };
        let head: MailboxPage;
        try {
          const saved = await readGmailCheckpoint(mailbox);
          if (signal.aborted || revoked.current.has(accountId)) return;
          head = restoreGmailHead(mailbox, fresh, saved, restart.current.delete(accountId));
        } catch {
          head = { ...fresh, mailbox, loading: false, checkpointError: true, freshTraversalComplete: !result.nextPageToken };
        }
        if (signal.aborted || revoked.current.has(accountId)) return;
        completedCursors.current.set(accountId, new Set());
        patch(() => head);
        return head.nextPageToken;
      }
      const seen = (pageToken && completedCursors.current.get(accountId)) || new Set<string>();
      if (pageToken) seen.add(pageToken);
      completedCursors.current.set(accountId, seen);
      const repeated = result.nextPageToken !== undefined && seen.has(result.nextPageToken);
      const nextPageToken = repeated ? undefined : result.nextPageToken;
      patch(page => {
        const messages = new Map((pageToken ? page.messages : []).map(message => [message.id, message]));
        for (const message of restoreCheckedPage(page, result).messages) {
          const known = messages.get(message.id);
          const samePreview = known && known.subject === message.subject && known.date === message.date &&
            known.from === message.from && known.snippet === message.snippet;
          messages.set(message.id, samePreview ? { ...known, ...message } : message);
        }
        return { ...page, mailbox, messages: [...messages.values()], loading: false, nextPageToken,
          freshTraversalComplete: !repeated && !nextPageToken, priorMessages: nextPageToken ? page.priorMessages : undefined,
          error: repeated ? "The provider repeated a page. Refresh the inbox to check for more mail." : undefined };
      });
      return nextPageToken;
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof InboxReadError && (error.status === 401 || (error.status === 409 && isVerifiedGmail(mailbox)))) {
        expireMailbox(mailbox);
      } else if (pageToken && isVerifiedGmail(mailbox) && error instanceof InboxReadError && error.status === 400) {
        restart.current.add(accountId);
        patch(page => ({ ...page, loading: false, nextPageToken: undefined, error: "This Gmail page expired. Retry to check from the latest mail." }));
      } else {
        patch(page => ({ ...page, loading: false, error: error instanceof Error ? error.message : "Couldn’t read this inbox." }));
      }
    } finally {
      requests.delete(accountId);
    }
  }, [expireMailbox]);

  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    pending.current = new Set();
    revoked.current = new Set();
    completedCursors.current = new Map();
    const { signal } = controller;
    void readJson<{ mailboxes: WorkEmailMailbox[] }>(endpoint, signal).then(result => {
      if (signal.aborted) return;
      if (!Array.isArray(result.mailboxes)) throw new Error("Mailbox status could not be verified. Refresh to try again.");
      setAccounts(result.mailboxes);
      setPages(result.mailboxes.map(mailbox => ({ mailbox, messages: [], loading: true })));
      for (const mailbox of result.mailboxes) void load(mailbox, signal);
    }).catch(error => {
      if (!signal.aborted) setAccountsError(error instanceof Error ? error.message : "Couldn’t read your mailbox connections.");
    });
    window.addEventListener("work-email-accounts-changed", refresh);
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("work-email-accounts") : null;
    if (channel) channel.onmessage = event => { if (event.data === "changed") refresh(); };
    return () => {
      controller.abort();
      window.removeEventListener("work-email-accounts-changed", refresh);
      channel?.close();
    };
  }, [load, revision, refresh]);

  function loadPage(page: MailboxPage) {
    if (session.current) void load(page.mailbox, session.current.signal, page.nextPageToken);
  }

  async function loadHistory(scope: MailboxPage[]) {
    if (!session.current || historyRun.current || scope.some(page => page.loading)) return;
    const { signal } = session.current;
    if (signal.aborted) return;
    const queue = scope.filter(page => page.nextPageToken && !page.error);
    if (!queue.length) return;
    const run = new AbortController();
    historyRun.current = run;
    setHistoryState("running");
    async function readMailbox() {
      while (!run.signal.aborted && !signal.aborted) {
        const page = queue.shift();
        if (!page) return;
        let cursor = page.nextPageToken;
        while (cursor && !run.signal.aborted && !signal.aborted) {
          cursor = await load(page.mailbox, signal, cursor);
        }
      }
    }
    try {
      await Promise.all([readMailbox(), readMailbox()]);
    } finally {
      if (historyRun.current === run && !signal.aborted) {
        historyRun.current = null;
        setHistoryState("idle");
      }
    }
  }

  function pauseHistory() {
    historyRun.current?.abort();
    setHistoryState("pausing");
  }

  async function scanBodies(scope: MailboxPage[], all = false) {
    const parent = session.current;
    if (!parent || parent.signal.aborted || scanRun.current) return;
    // Interleave mailboxes, then retry failures after unseen mail.
    const candidates = scope.flatMap(({ mailbox, messages }) => messages
      .filter(message => !message.localPlan && !message.scanUnavailable).map((message, index) => ({ mailbox, message, index })));
    candidates.sort((a, b) => Number(Boolean(a.message.scanFailed)) - Number(Boolean(b.message.scanFailed)) || a.index - b.index);
    // A fixed snapshot means a failed item gets at most one attempt per click.
    const queue = all ? candidates : candidates.slice(0, scanLimit);
    if (!queue.length) return;
    const run = new AbortController();
    scanRun.current = run;
    const signal = AbortSignal.any([parent.signal, run.signal]);
    setScanning(true);
    setScanStatus("Checking message text on this device…");
    type ScanResult = Partial<FullMailPlan> & { scanFailed?: boolean; scanTruncated?: boolean; scanUnavailable?: boolean };
    let results = new Map<string, Map<string, ScanResult>>();
    const limited = new Set<string>();
    let checked = 0, failed = 0, partial = 0;
    function flush() {
      if (!results.size || scanRun.current !== run || parent!.signal.aborted) return;
      const batch = results;
      results = new Map();
      setPages(current => current.map(page => {
        const updates = batch.get(page.mailbox.accountId);
        if (!updates) return page;
        return { ...page, messages: page.messages.map(message => {
          const change = updates.get(message.id);
          return change ? { ...message, ...change } : message;
        }) };
      }));
    }
    try {
      for (const { mailbox, message } of queue) {
        if (signal.aborted) break;
        if (revoked.current.has(mailbox.accountId) || limited.has(mailbox.accountId)) continue;
        const updates = results.get(mailbox.accountId) ?? new Map<string, ScanResult>();
        results.set(mailbox.accountId, updates);
        try {
          const body = await readJson<{ message: WorkEmailMessage }>(mailboxPath(mailbox, { id: message.id }), signal);
          if (signal.aborted) break;
          if (revoked.current.has(mailbox.accountId)) continue;
          if (body?.message?.id !== message.id || typeof body.message.body !== "string") throw new Error("Unreadable message");
          updates.set(message.id, { ...triageWorkEmailBody(message, body.message.body),
            scanFailed: false, scanUnavailable: false, scanTruncated: body.message.truncated === true });
          checked++;
          if (body.message.truncated) partial++;
        } catch (error) {
          if (signal.aborted) break;
          if (error instanceof InboxReadError && error.status === 401) expireMailbox(mailbox);
          else {
            if (error instanceof InboxReadError && error.status === 429) limited.add(mailbox.accountId);
            updates.set(message.id, { scanFailed: true });
          }
          failed++;
        }
        if ((checked + failed) % scanLimit === 0) {
          flush();
          setScanStatus(`${checked} checked · ${failed} couldn’t be read · ${queue.length} selected.`);
        }
      }
    } finally {
      if (scanRun.current === run && !parent.signal.aborted) {
        flush();
        const parts = [run.signal.aborted ? "Scan paused." : "Scan complete.", `${checked} checked.`];
        if (partial) parts.push(`${partial} had shortened text from the provider.`);
        if (failed) parts.push(`${failed} couldn’t be read.`);
        if (limited.size) parts.push("Provider rate limit reached. Scan again later for the remaining mail.");
        setScanStatus(parts.join(" "));
        setScanning(false);
        scanRun.current = null;
      }
    }
  }

  function pauseScan() { scanRun.current?.abort(); }
  function refreshInbox() {
    // An explicit refresh also recovers from a Gmail cursor that expired between visits.
    // Re-check older pages on demand, reusing previous plans as their live previews match.
    for (const page of pages) if (isVerifiedGmail(page.mailbox)) restart.current.add(page.mailbox.accountId);
    refresh();
  }
  return { accounts, pages, setPages, expireMailbox, getSessionSignal, accountsError, expired, refresh: refreshInbox, loadPage, loadHistory, pauseHistory, historyState,
    scanBodies, pauseScan, scanning, scanStatus, scanLimit };
}
