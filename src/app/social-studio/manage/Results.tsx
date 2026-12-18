"use client";

import { LocalAnchor } from "@/LocalLink";
import { useRef, useState } from "react";
import { METRIC_NAMES, type MetricName, type MetricValues } from "@/lib/codexforge/social-manager/metrics";
import type { ManagerCollection, ManagerItem } from "@/lib/codexforge/social-manager/types";
import { platformLabel } from "../studio-client";
import s from "./Manager.module.css";

export function measurementSource(source: "manual" | "provider") {
  return source === "provider" ? "Platform reported" : "Manually entered";
}
export function localTime(value: string) { return new Date(value).toLocaleString(); }
export function postTitle(item: ManagerItem) {
  return item.source.kind === "production" ? item.source.title || "Untitled production" : "Repost · " + item.payload.caption.slice(0, 55);
}
function RecordMetrics({ item, record }: {item: ManagerItem; record: (item: ManagerItem, body: object) => Promise<void>}) {
  const [when,setWhen] = useState("");
  const [values,setValues] = useState<Partial<Record<MetricName,string>>>({});
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  async function submit() {
    if (lock.current) return;
    setMessage(""); setError("");
    const measured: MetricValues = {};
    for (const name of METRIC_NAMES) if (values[name]) measured[name] = Number(values[name]);
    if (!Object.keys(measured).length) { setError("Enter at least one count from this post’s analytics. Leave unknown counts blank."); return; }
    const observed = new Date(when).getTime();
    if (!Number.isFinite(observed) || observed < Date.parse(item.publication!.publishedAt) || observed > Date.now()) {
      setError("Choose an observation time between publication and now."); return;
    }
    lock.current = true; setBusy(true);
    try {
      await record(item, { action:"record_metrics", observedAt:new Date(observed).toISOString(), values:measured });
      setValues({}); setWhen(""); setMessage("Measurement saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the measurement."); }
    finally { lock.current = false; setBusy(false); }
  }
  return <details><summary className={s.disclosure}>Add a measurement</summary>
    <form onSubmit={e => {e.preventDefault(); void submit();}}><fieldset disabled={busy} className={s.stack}>
      <p className={s.muted}>Use totals shown for this specific post on {platformLabel(item.payload.platform)}. Leave counts you cannot see blank. Zero means you actually measured zero.</p>
      <label className={s.field}>Measured at (local time)<input type="datetime-local" required value={when} onChange={e => setWhen(e.target.value)} /></label>
      <div className={s.split}>{METRIC_NAMES.map(name => <label key={name} className={s.field}>{name[0].toUpperCase()+name.slice(1)}
        <input type="number" min="0" max="1000000000000" step="1" value={values[name] ?? ""} onChange={e => setValues({...values,[name]:e.target.value})} /></label>)}</div>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
      <div><button className={s.secondary} type="submit">{busy ? "Saving…" : "Save measurement"}</button></div>
    </fieldset></form>
  </details>;
}

export function Results({ data, record }: {data: ManagerCollection; record: (item: ManagerItem, body: object) => Promise<void>}) {
  const published = data.items.filter(p => p.publication);
  return <div className={s.stack}>
    <section className={s.panel} aria-labelledby="result-title"><h2 id="result-title">Post results</h2>
      <p className={s.muted}>The latest count for each metric, with its source and observation time. Counts from different platforms are not added together.</p>
      {!published.length ? <p>No published posts recorded yet. After publishing, record the post in Drafts / Queue to start tracking its results.</p> :
        <ul className={s.list}>{published.map(item => <li className={s.item} key={item.id} tabIndex={-1} id={"result-"+item.id}>
          <div className={s.eyebrow}>{platformLabel(item.payload.platform)} · {item.payload.accountId}</div>
          <h3>{postTitle(item)}</h3>
          <p className={s.muted}>{item.publication!.source === "manual" ? "Publication recorded manually" : "Publication confirmed by platform"} · {localTime(item.publication!.publishedAt)}</p>
          {Object.keys(item.latestMetrics).length ? <dl className={s.numbers}>{METRIC_NAMES.map(name => {
            const row = item.latestMetrics[name]; if (!row) return null;
            return <div key={name}><dt>{name[0].toUpperCase()+name.slice(1)}</dt><dd>{row.value.toLocaleString()}</dd>
              <dd className={s.attribution}>{measurementSource(row.source)} · <time dateTime={row.observedAt}>{localTime(row.observedAt)}</time></dd></div>;
          })}</dl> : <p>No measurements yet for this post.</p>}
          <RecordMetrics item={item} record={record} />
        </li>)}</ul>}
    </section>
    <section className={s.panel} aria-labelledby="learning"><h2 id="learning">What’s getting traction?</h2>
      {data.suggestions.length ? <ul className={s.list}>{data.suggestions.map(suggestion => <li className={s.item} key={[suggestion.platform,suggestion.accountId,suggestion.kind,suggestion.metric].join("/")}>
        <span className={s.eyebrow}>{platformLabel(suggestion.platform)} · {suggestion.accountId} · {suggestion.cohortSize} posts</span>
        <h3>{suggestion.title}</h3><p>{suggestion.reason}</p>
        <p className={s.muted}>{measurementSource(suggestion.source)} · Compared at about {suggestion.ageWindowHours} hours after publication.</p>
        <ul>{suggestion.evidence.map(point => {
          const post = published.find(p => p.id === point.postId);
          if (!post) return null;
          return <li key={post.id}><LocalAnchor className={s.link} href={"#result-"+post.id}>{postTitle(post)}</LocalAnchor>
            {" · "}{point.value.toLocaleString()} {suggestion.metric} at {point.ageHours} hours</li>;
        })}</ul>
      </li>)}</ul> : <p className={s.muted}>No clear comparison yet. Record the same metric at similar post ages for at least three originals or three reposts on one account. A difference in counts does not prove what caused it.</p>}
    </section>
  </div>;
}
