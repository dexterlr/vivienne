"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { channelName, publishQueue } from "@/lib/codexforge/mission-control/queues";
import { jobs, maxBytes, type Kind, type Reply } from "@/lib/codexforge/local-jobs/analysis";
import { listResults, saveResult, type JobLabel } from "@/lib/codexforge/local-jobs/history";
import { capacity, initialQueue, LocalQueue } from "@/lib/codexforge/local-jobs/queue";
import { emptyRecovery, Recovery, type RecoveryRow } from "@/lib/codexforge/local-jobs/recovery";
import Resources from "./Resources";
import Result, { type ResultRow } from "./Result";
import s from "./jobs.module.css";

const help = {
  research: "Count words, see the ten most frequent and find up to ten matching lines.",
  csv: "Use a header and comma-separated rows. See missing values and statistics for numeric cells only. Up to 64 columns and 50,000 rows.",
  document: "Remove trailing spaces and collapse repeated blank lines. Download the cleaned text as a new file.",
  calculate: "Separate numbers with commas or line breaks. Get the sum, mean, median and range. Up to 100,000 values.",
  chart: "Enter up to 60 numbers separated by commas or line breaks. Download a bar chart as a PNG.",
};

export default function LocalJobs() {
  const [kind, setKind] = useState<Kind>("research");
  const [source, setSource] = useState<"file" | "paste">("file");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File>();
  const [search, setSearch] = useState("");
  const [view, setView] = useState(initialQueue);
  const broadcasts = useRef<ReturnType<typeof publishQueue> | null>(null);
  const { items: pending, paused, running, waiting } = view;
  const [issues, setIssues] = useState<(JobLabel & { message: string })[]>([]);
  const [results, setResults] = useState<ResultRow[]>([]);
  const [storage, setStorage] = useState<"loading" | "available" | "blocked">("loading");
  const [saving, setSaving] = useState(0);
  const [notice, setNotice] = useState("");
  const [keep, setKeep] = useState(false);
  const [saved, setSaved] = useState(emptyRecovery);
  const [recovery] = useState(() => new Recovery(capacity, setSaved));
  const [queue] = useState(() => new LocalQueue(next => {
    setView(next);
    broadcasts.current?.update(next);
  }, async (label, reply: Reply) => {
    if ("error" in reply) {
      await recovery.settle(label.id);
      setIssues(prev => [...prev, { ...label, message: reply.error }]);
      setNotice(label.title + " failed.");
      return;
    }
    const item = { ...label, summary: reply.result.summary, finished: Date.now() };
    setSaving(n => n + 1);
    try {
      await recovery.settle(label.id, () => saveResult(item, reply.result));
      setResults(prev => [item, ...prev]);
      setNotice(label.title + " saved. Open it in Results.");
    } catch {
      setResults(prev => [{ ...item, temporary: reply.result }, ...prev]);
      setNotice(label.title + " finished but could not be saved.");
    } finally {
      setSaving(n => n - 1);
    }
  }, id => recovery.settle(id)));

  useEffect(() => {
    let active = true;
    try {
      broadcasts.current = publishQueue(new BroadcastChannel(channelName), queue);
      broadcasts.current.update(initialQueue);
    } catch { broadcasts.current = null; }
    // Closing a tab need not unmount React. Withdraw it immediately. The
    // dashboard's expiry also covers a crashed or suspended browser.
    const leaving = () => {
      active = false;
      queue.dispose();
      recovery.dispose();
      broadcasts.current?.close();
      broadcasts.current = null;
    };
    const returning = (event: PageTransitionEvent) => {
      // A back/forward cache restore must not revive stale queue state or locks.
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pagehide", leaving);
    window.addEventListener("pageshow", returning);
    queueMicrotask(() => { if (active) void queue.refresh(); });
    listResults().then(items => {
      if (!active) return;
      setResults(items.sort((a, b) => b.finished - a.finished));
      setStorage("available");
      void recovery.refresh();
    }, () => { if (active) setStorage("blocked"); });
    return () => {
      window.removeEventListener("pagehide", leaving);
      window.removeEventListener("pageshow", returning);
      leaving();
    };
  }, [queue, recovery]);

  const input = source === "file" ? file : text;
  const invalid = file && (!/\.(txt|csv|md)$/i.test(file.name) || file.size > maxBytes || !file.size);
  const full = pending.length >= capacity;
  const ready = storage !== "loading" && !full && !saved.busy && (!keep || saved.available) &&
    (source === "file" ? file && !invalid : text.trim());

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!ready || !input) return;
    const title = typeof input === "string" ? jobs[kind] + " · pasted text" : input.name;
    const label = { id: crypto.randomUUID(), title, kind };
    setNotice("");
    const start = { label, input: { source: input, kind, search: kind === "research" ? search : "" } };
    if (!keep) return void queue.add(start);
    setKeep(false);
    if (await recovery.act({start}, entry => queue.add(entry))) {
      setNotice("Saved for recovery: " + title + ".");
    }
  }

  async function recover(row: RecoveryRow, discard: boolean) {
    setNotice("");
    if (await recovery.act(discard ? {discard:row} : {resume:row}, entry => queue.add(entry))) {
      setNotice(discard ? "Saved input discarded." : "Recovered job added to this queue.");
    }
  }

  return <div className={s.page}>
    <header>
      <div className={s.row}>
        <span className={s.eyebrow}>On this PC</span>
        <Link prefetch={false} href="/">Home</Link>
      </div>
      <h1>Local jobs</h1>
      <p>Work through text and numbers in the background. No uploads or AI requests.</p>
      {saved.available && saved.rows.length > 0 && <LocalAnchor href="#recovered-jobs">
        Review {saved.rows.length} interrupted {saved.rows.length === 1 ? "job" : "jobs"} ↓
      </LocalAnchor>}
    </header>
    <div className={s.layout}>
      <form className={s.card} onSubmit={submit}>
        <h2>New job</h2>
        <label htmlFor="job-kind">What do you want to do?</label>
        <select id="job-kind" disabled={storage === "loading"} value={kind} onChange={e => setKind(e.target.value as Kind)} aria-describedby="job-help">
          {Object.entries(jobs).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <p id="job-help">{help[kind]}</p>
        <fieldset disabled={storage === "loading"}>
          <legend>Source</legend>
          <div className={s.segments}>
            <label><input type="radio" name="source" checked={source === "file"}
              onChange={() => setSource("file")} />Local file</label>
            <label><input type="radio" name="source" checked={source === "paste"}
              onChange={() => setSource("paste")} />Paste text</label>
          </div>
        </fieldset>
        <div hidden={source !== "file"}>
          <label htmlFor="job-file">Choose a file</label>
          <input type="file" id="job-file" disabled={storage === "loading"} accept=".txt,.md,.csv" aria-describedby="job-limits"
            onChange={event => setFile(event.target.files?.[0])} />
          {file && <p>{file.name} · {file.size.toLocaleString()} bytes</p>}
          {invalid && <p role="alert">Choose a non-empty .txt, .md or .csv file up to 1 MiB.</p>}
        </div>
        {source === "paste" && <div>
          <label htmlFor="job-text">{kind === "calculate" || kind === "chart" ? "Numbers" : "Text or CSV"}</label>
          <textarea id="job-text" rows={5} value={text} spellCheck={false} autoComplete="off"
            aria-describedby="job-limits" onChange={e => setText(e.target.value)}
            placeholder={kind === "chart" || kind === "calculate" ? "12, 18, 0, -4" :
              kind === "csv" ? "Month,Count\nApril,12\nMay,18" : "Paste your notes here…"} />
        </div>}
        <p id="job-limits">TXT, Markdown or CSV · UTF-8 · up to 1 MiB.</p>
        <div>
          <label className={s.optIn}>
            <input type="checkbox" checked={keep} disabled={(!saved.available && !keep) || saved.busy}
              autoComplete="off"
              aria-describedby="recovery-help" onChange={e => setKeep(e.target.checked)} />
            Save input to resume this job later
          </label>
          <p id="recovery-help">{saved.available
            ? "On a trusted PC only. Keeps a copy of the text, file name and search in this browser until the job finishes, you cancel it or you discard it."
            : storage === "loading" || saved.busy ? "Checking recovery…" : "Recovery needs local storage and browser locks. You can still run jobs without it."}</p>
        </div>
        {kind === "research" && <div>
          <label htmlFor="job-search">Find a phrase (optional)</label>
          <input id="job-search" disabled={storage === "loading"} type="text" value={search} maxLength={120} autoComplete="off" spellCheck={false}
            onChange={e => setSearch(e.target.value)} />
        </div>}
        <button className={s.primary} disabled={!ready}>{pending.length || paused ? "Add to queue" : "Start local job"}</button>
        {full && <p role="alert">Queue full. Wait for a job to finish or cancel one.</p>}
        <p>Results and file names are saved in this browser. Results can include your text. Original files stay unchanged.</p>
      </form>
      <div className={s.stack}>
        <section className={s.card} aria-labelledby="jobs-queue">
          <div className={s.row}>
            <h2 id="jobs-queue">Queue</h2>
            <strong className={s.eyebrow}>{paused ? "Paused" : waiting ? "Waiting" : running ? "Running" : saving ? "Saving…" : "Idle"}</strong>
          </div>
          <p>One job at a time. Leaving stops unfinished work. Pause keeps the input and restarts the current job from the beginning on resume.</p>
          <div className={s.controls}>
            <button type="button" onClick={() => {
              setNotice("");
              if (paused) queue.resume(); else queue.pause();
            }}>{paused ? "Resume queue" : "Pause queue"}</button>
            <button type="button" disabled={!pending.length || saved.busy} onClick={async () => {
              setNotice("Stopping jobs…");
              await queue.stop();
              setNotice("Stopped all unfinished jobs in this tab.");
            }}>Stop all in this tab</button>
          </div>
          <div role="status" aria-atomic="true">
            {saved.busy && "Checking saved inputs… "}
            {paused && "Paused. "}
            {waiting && <span>{waiting}. The queue will recheck automatically. </span>}
            {running && <span>{pending[0].title} running. </span>}
            {pending.length > 0 && <span>{pending.length - Number(running)} queued. </span>}
            {saving > 0 && "Saving… "}{notice}
          </div>
          {saved.warning && <p role="alert">{saved.warning}</p>}
          {pending.length > 0 && <ol>
            {pending.map((item, i) => <li key={item.id} className={s.row}>
              <div className={s.info}><h3>{item.title}</h3>
                <span>{i ? "Queued" : paused ? "Paused" : running ? "Running" : "Waiting"} · {jobs[item.kind]}</span>
              </div>
              <button type="button" aria-label={"Cancel " + item.title} onClick={async () => {
                setNotice("Cancelling…");
                if (await queue.cancel(item.id)) setNotice(item.title + " cancelled.");
              }}>Cancel</button>
            </li>)}
          </ol>}
          {issues.map(issue => <div key={issue.id} className={s.row}>
            <div className={s.info} role="alert"><strong>{issue.title}</strong><p>{issue.message}</p></div>
            <button type="button" onClick={() => setIssues(prev => prev.filter(i => i.id !== issue.id))}>Dismiss</button>
          </div>)}
        </section>
        {saved.available && <section className={s.card} aria-labelledby="recovered-jobs">
          <div className={s.row}>
            <h2 id="recovered-jobs" tabIndex={-1}>Recovered jobs ({saved.rows.length})</h2>
            <button type="button" disabled={saved.busy} onClick={() => void recovery.refresh()}>Check again</button>
          </div>
          {!saved.rows.length ? <p>No interrupted jobs here. Close other tabs using a saved job before checking again.</p> :
            <><p>Nothing starts automatically. Resume restarts a job from its saved input. Discard removes that copy.</p>
              <ul>{saved.rows.map((row, i) => {
                const invalid = "invalid" in row;
                const title = invalid ? "Unreadable job " + (i + 1) : row.title;
                return <li key={row.id} className={s.row}>
                  <div className={s.info}>
                    <h3>{title}</h3>
                    <p>{invalid ? "Couldn’t verify this saved input. It can only be discarded."
                      : jobs[row.kind] + " · " + new Date(row.savedAt).toLocaleString()}</p>
                  </div>
                  <div className={s.controls}>
                    {!invalid && <button type="button" aria-label={"Resume " + title} disabled={full || saved.busy}
                      onClick={() => void recover(row, false)}>Resume</button>}
                    <button type="button" aria-label={"Discard " + title} disabled={saved.busy}
                      onClick={() => void recover(row, true)}>Discard</button>
                  </div>
                </li>;
              })}</ul></>}
        </section>}
        <Resources view={view} onRefresh={() => void queue.refresh()} />
        <section className={s.card} aria-labelledby="job-results">
          <h2 id="job-results">Results</h2>
          {storage === "loading" && <p>Checking this browser…</p>}
          {storage === "blocked" && <p role="alert">Can’t access saved results. Download any new output before leaving.</p>}
          {storage === "available" && !results.length && <p>No saved results yet. Finished jobs will appear here.</p>}
          {results.length > 0 && <ul>
            {results.map(item => <Result key={item.id} item={item}
              onRemove={() => {
                setResults(prev => prev.filter(row => row.id !== item.id));
                setNotice(item.title + " removed.");
              }} />)}
          </ul>}
        </section>
        <aside className={s.render}>
          <h2>Rendering a scene?</h2>
          <p>This queue draws charts. Full renders need separate review and approval.</p>
          <Link prefetch={false} href="/unreal">Review render approvals in Unreal →</Link>
        </aside>
      </div>
    </div>
  </div>;
}
