"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJarvisChatConversation } from "../../../jarvis-chat/jarvis-chat-api-client";
import { outcomeReportId } from "../outcome-identity";
import type { ProjectMemoryEntry } from "../project-learning";
import { canKeepReport, type ReportCopy, type ReportCopyInfo } from "../report-copy";
import styles from "./ProjectMemoryPanel.module.css";

const api = "/api/codexforge/brain/learning/report-copies";
const changed = "brain-report-copies-changed";
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json();
  if (!response.ok || body.ok !== true) throw new Error(body.error?.message ?? "The report could not be opened.");
  return body;
}

async function getCopy(reportId: string) {
  const { copy } = await request<{ copy: ReportCopy | null }>(api + "?reportId=" + encodeURIComponent(reportId));
  if (copy && copy.reportId !== reportId) throw new Error("The saved report ID did not match.");
  return copy;
}

async function mutate(method: "PUT" | "DELETE", body: Record<string, string>) {
  const result = await request<{ copy?: ReportCopy }>(api, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  window.dispatchEvent(new CustomEvent(changed, { detail: method === "DELETE" ? body.reportId : undefined }));
  return result;
}

async function readOriginal(entry: ProjectMemoryEntry) {
  if (entry.sourceType === "jarvis") {
    const source = await fetchJarvisChatConversation(entry.sourceId);
    return source.turns.find(turn =>
      outcomeReportId(entry) === ["jarvis", source.conversationId, turn.userMessage.messageId].join(":"))?.userMessage.text;
  }
  const body = await request<{ message: string }>("/api/codexforge/brain/learning?report=" + encodeURIComponent(entry.id));
  return body.message;
}

function CopyText({ copy }: { copy: ReportCopy }) {
  return <>
    <strong>Saved local copy</strong>
    <time dateTime={copy.savedAt}>Saved {new Date(copy.savedAt).toLocaleString()}</time>
    <blockquote className={styles.text}>{copy.message}</blockquote>
  </>;
}

export function ReportSource({ entry }: { entry: ProjectMemoryEntry }) {
  const [view, setView] = useState<{ original?: string; copy: ReportCopy | null; showCopy: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const reportId = outcomeReportId(entry);
  const eligible = canKeepReport(entry);
  useEffect(() => {
    if (!view?.copy) return;
    const onChange = (event: Event) => {
      if ((event as CustomEvent).detail !== reportId) return;
      setView(last => last?.original ? { ...last, copy: null, showCopy: false } : null);
      setNotice("Local copy removed.");
    };
    window.addEventListener(changed, onChange);
    return () => window.removeEventListener(changed, onChange);
  }, [reportId, view?.copy]);

  const citation = entry.sourceLabel + " · " + entry.at.slice(0, 10);
  if (!eligible && entry.sourceType !== "jarvis") return <small>{entry.sourceType} · {citation}</small>;
  async function read() {
    setNotice("");
    if (view) { setView(null); return; }
    setBusy(true);
    try {
      const [source, saved] = await Promise.allSettled([readOriginal(entry), eligible ? getCopy(reportId) : null]);
      const original = source.status === "fulfilled" ? source.value : undefined;
      const copy = saved.status === "fulfilled" ? saved.value : null;
      if (saved.status === "rejected") setNotice("Saved copies could not be loaded. Reopen to retry.");
      if (original || copy) setView({ original, copy, showCopy: !original });
      else if (saved.status === "fulfilled") setNotice("The original message is unavailable.");
    } finally { setBusy(false); }
  }
  async function changeCopy() {
    if (!view) return;
    setBusy(true);
    setNotice("");
    try {
      if (view.copy) {
        await mutate("DELETE", { reportId, copyId: view.copy.copyId });
      } else if (view.original) {
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(view.original));
        const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
        const { copy } = await mutate("PUT", { entryId: entry.id, digest });
        if (!copy || copy.reportId !== reportId) throw new Error("The saved report ID did not match.");
        setView({ ...view, copy, showCopy: true });
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : "The copy could not be updated."); }
    finally { setBusy(false); }
  }
  return <div className={styles.provenance}>
    <button type="button" className={styles.historyLink} onClick={read} aria-expanded={!!view} disabled={busy}>
      {view ? "Hide source" : busy ? "Loading source…" : "Read source"} · {entry.sourceType === "jarvis" ? "Vivienne" : "Codex"} · {citation}
    </button>
    {view && <>
      {view.showCopy && view.copy ? <CopyText copy={view.copy} /> : <blockquote className={styles.text}>{view.original}</blockquote>}
      <small>Report ID · {reportId}</small>
      {view.copy && view.original && <button type="button" className={styles.historyLink} disabled={busy}
        onClick={() => setView({ ...view, showCopy: !view.showCopy })}>{view.showCopy ? "Show original" : "Open saved copy"}</button>}
      {eligible && <button type="button" className={styles.historyLink} disabled={busy} onClick={changeCopy}>
        {view.copy ? "Remove local copy" : "Keep local copy"}
      </button>}
    </>}
    {notice && <span role="status">{notice}</span>}
  </div>;
}

function ReportCopyList({ query = "", showEmpty = false }: { query?: string; showEmpty?: boolean }) {
  const [copies, setCopies] = useState<ReportCopyInfo[]>([]);
  const [revision, refresh] = useState(0);
  const [active, select] = useState<ReportCopy | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const url = query ? api + "?q=" + encodeURIComponent(query) : api;
    const { signal } = controller;
    async function load() {
      try {
        const body = await request<{ copies: ReportCopyInfo[] }>(url, { signal });
        if (signal.aborted) return;
        setCopies(body.copies);
        select(value => body.copies.some(copy => copy.copyId === value?.copyId) ? value : null);
        setNotice("");
      } catch {
        if (!signal.aborted) setNotice("Saved copies could not be loaded.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    const timer = setTimeout(load, query ? 180 : 0);
    const reload = () => refresh(n => n + 1);
    window.addEventListener(changed, reload);
    return () => { clearTimeout(timer); controller.abort(); window.removeEventListener(changed, reload); };
  }, [query, revision]);
  async function inspect(info: ReportCopyInfo) {
    setBusy(true);
    setNotice("");
    try {
      const copy = await getCopy(info.reportId);
      if (!copy) { refresh(n => n + 1); return; }
      if (copy.copyId !== info.copyId) refresh(n => n + 1);
      select(copy);
    } catch { setNotice("This copy could not be opened."); }
    finally { setBusy(false); }
  }
  async function remove(copy: ReportCopy) {
    setBusy(true);
    try { await mutate("DELETE", { reportId: copy.reportId, copyId: copy.copyId }); select(null); }
    catch (error) { setNotice(error instanceof Error ? error.message : "The copy could not be removed."); }
    finally { setBusy(false); }
  }
  const results = <>
      {copies.length > 0 && <ul>{copies.map(info => <li key={info.copyId}>
        <button type="button" className={styles.historyLink} aria-current={active?.copyId === info.copyId ? "true" : undefined}
          disabled={busy} onClick={() => inspect(info)}>{info.excerpt}</button>
        <small> · {info.reportAt} · {info.reportId}</small>
        {active?.copyId === info.copyId && <div><CopyText copy={active} />
          <button type="button" className={styles.historyLink} disabled={busy} onClick={() => remove(active)}>Remove local copy</button>
        </div>}
      </li>)}</ul>}
      {notice && <p role="status">{notice} <button type="button" className={styles.button} onClick={() => refresh(n => n + 1)}>Refresh copies</button></p>}
  </>;
  if (!query) return <>{!loading && !copies.length && !notice && <p>No reports saved here yet.</p>}{results}</>;
  if (!copies.length && !notice) {
    if (!showEmpty) return null;
    return <p role="status">{loading ? "Searching saved reports…" : "No matching decisions, outcomes or saved reports."}</p>;
  }
  return <section className={styles.group} aria-label="Matching saved report copies">
    <h3>Matching saved report copies</h3>{results}
  </section>;
}

export function SavedReportCopies({ query = "", showEmpty = false }: { query?: string; showEmpty?: boolean }) {
  const [open, setOpen] = useState(false);
  const syncDisclosure = useCallback((element: HTMLDetailsElement | null) => {
    if (element) setOpen(element.open);
  }, []);
  const search = query.trim();
  if (search) return <ReportCopyList key={search} query={search} showEmpty={showEmpty} />;
  return <details ref={syncDisclosure} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Saved report copies</summary>
    {open && <ReportCopyList />}
  </details>;
}
