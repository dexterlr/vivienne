"use client";

import Link from "@/LocalLink";
import { useEffect, useState } from "react";
import type { EfficiencyReport } from "@/lib/codexforge/model-checks/efficiency.server";
import { tokenCount, usageSummary } from "@/lib/codexforge/model-checks/efficiency";
import { models, cases } from "@/lib/codexforge/model-checks/samples";
import s from "./efficiency.module.css";
import TokenComparison from "./TokenComparison";

const format = new Intl.NumberFormat("en-GB");
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const count = (n: number | null) => n === null ? "Unknown" : format.format(n);
const subtotal = (sum: number, missing: number) => missing ? (sum ? count(sum) + "+" : "Unknown") : count(sum);

function Budget({ plan }: Pick<EfficiencyReport, "plan">) {
  if (!plan) return <section className={s.card}><h2>Today’s GPT allowance</h2><p>Usage is unavailable for this account.</p></section>;
  const unconfirmed = plan.used - plan.confirmed;
  return <section className={s.card}>
    <h2>Today’s GPT allowance</h2>
    <div className={s.big}>{plan.enabled ? plan.remaining : "Off"} <span>{plan.enabled ? "of " + plan.limit + " left" : "for this account"}</span></div>
    <div className={s.slots} aria-hidden="true">
      {Array.from({ length: Math.max(plan.limit, plan.used) }, (_, i) =>
        <span key={i} data-state={i < plan.confirmed ? "confirmed" : i < plan.used ? "used" : "left"} />)}
    </div>
    <p>{plan.confirmed} confirmed · {unconfirmed} unconfirmed</p>
    <p className={s.muted}>Vivienne’s limit for the selected account includes tests. It resets at midnight UTC.</p>
  </section>;
}

const duration = (ms: number | null) => ms == null ? "—" : ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(1) + " s";

function Weekly({ weekly, scores }: Pick<EfficiencyReport,"weekly"|"scores">) {
  if (!weekly) return null;
  const {current,previous} = weekly;
  const rate = (week:typeof current) => week.replies ? Math.round(week.onDevice / week.replies * 100) + "%" : "—";
  const metrics = [
    ["Saved replies",current.replies,previous.replies],
    ["Entirely on this PC",rate(current),rate(previous)],
    ["Used verified memory", current.memory,previous.memory],
    ["Median reply time",duration(current.medianMs),duration(previous.medianMs)],
    ["Possible GPT requests saved","≤ " + current.potential,"≤ " + previous.potential],
  ];
  return <section className={s.card} aria-labelledby="weekly-title">
    <h2 id="weekly-title">Weekly intelligence report</h2>
    <table className={s.week}>
      <thead><tr><th scope="col">Activity</th><th scope="col">Last 7 days</th><th scope="col">Previous 7</th></tr></thead>
      <tbody>{metrics.map(([label,a,b])=><tr key={label}><th scope="row">{label}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
    </table>
    <p className={s.muted}>Eligible saved replies on this PC. Timed {current.timed} this week and {previous.timed} last week, including waiting time.
      Each verified reuse with GPT selected could avoid one request.</p>
    <div className={s.scores}>
      {models.map((id,i)=>{
        const score = scores?.[id];
        return <div key={id}><span>{["Local 120B","GPT Sol","GPT Astra"][i]}</span>
          <strong>{score ? score.correct + " / " + cases.length + " correct" : "No verified score"}</strong>
          {score && <small>{duration(score.ms)} for the batch</small>}</div>;
      })}
    </div>
    <p className={s.muted}>Scores cover eight sample tasks from the latest comparison within 14 days. They don’t measure the accuracy of your personal chats.</p>
  </section>;
}

function Activity({ rows, plan, weekly, scores, trial }: EfficiencyReport) {
  const summary = usageSummary(rows ?? []);
  const partial = rows && summary.fullyMeasured !== rows.length;
  return <>
    <div className={s.grid}>
      <Budget plan={plan} />
      <section className={s.card}>
        <h2>Who answered</h2>
        {rows?.length ? <>
          <p className={s.muted}>Last {rows.length} saved chat replies</p>
          {summary.sources.map(([name, n]) => <div className={s.source} key={name}>
            <div><span>{name}</span><strong>{n}</strong></div>
            <div className={s.track}><span style={{ width: (100 * n / rows.length) + "%" }} /></div>
          </div>)}
        </> : <p>{rows ? "No eligible replies yet." : "Chat usage is unavailable."}</p>}
      </section>
      <section className={s.card}>
        <h2>Estimated GPT requests saved</h2>
        {rows?.length ? <>
          <div className={s.big}>{summary.potential ? "≤ " : ""}{summary.potential} <span>in this sample</span></div>
          <p>Brain helped with {summary.memory} of {rows.length} replies.</p>
          <p className={s.muted}>At most one request per memory answer or verified method with GPT selected. Local-only chats add no savings.</p>
        </> : <p>Waiting for saved replies.</p>}
      </section>
    </div>
    {trial && <TokenComparison trial={trial} />}
    <Weekly weekly={weekly} scores={scores} />
    {rows && rows.length > 0 && <section className={s.card}>
      <div className={s.heading}><h2>Recorded tokens</h2>
        <span className={s.muted}>{summary.fullyMeasured} of {rows.length} fully measured</span></div>
      <div className={s.numbers}>
        <div><strong>{subtotal(summary.local, summary.localMissing)}</strong> on this PC</div>
        <div><strong>{subtotal(summary.outside, summary.outsideMissing)}</strong> with external models</div>
      </div>
      {partial && <p>Partial totals only. Missing token counts are excluded.</p>}
      <p className={s.muted}>Chat history on this PC excludes linked emails, tool results and benchmark tests. External tokens include model reviews.</p>
      <details>
        <summary>See each reply and its token counts</summary>
        <ol className={s.list}>
          {rows.map((row, index) => <li key={index}>
            <div><strong>{row.source}</strong>{row.assisted && <span> · {row.assisted}</span>}
              <time dateTime={row.at}>{date.format(new Date(row.at))} UK · {duration(row.elapsedMs)}</time></div>
            <div>Local · {count(tokenCount(row.local))}<small>In {count(row.local.input)} · Out {count(row.local.output)}</small></div>
            <div>External · {count(tokenCount(row.outside))}<small>In {count(row.outside.input)} · Out {count(row.outside.output)}</small></div>
          </li>)}
        </ol>
      </details>
    </section>}
  </>;
}

export default function EfficiencyPanel() {
  const [report, setReport] = useState<EfficiencyReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(true);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    fetch("/api/codexforge/ai-efficiency", { cache: "no-store", mode: "same-origin", signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const data: EfficiencyReport = await response.json();
        if (!signal.aborted) setReport(data);
      }).catch(() => { if (!signal.aborted) setFailed(true); })
      .finally(() => { if (!signal.aborted) setPending(false); });
    return () => controller.abort();
  }, [request]);

  return <>
    <header className={s.heading}>
      <div><p className={s.eyebrow}>Vivienne · Usage</p><h1>AI efficiency</h1></div>
      <button type="button" disabled={pending} onClick={() => {
        setFailed(false); setPending(true); setReport(null); setRequest(request + 1);
      }}>{pending ? "Checking…" : "Refresh"}</button>
    </header>
    {pending && <p role="status">Reading saved usage on this PC…</p>}
    {failed && <p role="alert">Couldn’t read usage. Refresh to try again.</p>}
    {report && <Activity {...report} />}
    <aside className={s.compare}>
      <div><h2>Could 120B handle the same task?</h2>
        <p>Compare speed, accuracy, plan usage and estimated electricity cost on eight fixed tasks.</p></div>
      <Link href="/model-checks">Local models <span aria-hidden="true">→</span></Link>
    </aside>
    <footer><Link href="/">Home</Link><Link href="/local-jobs">Local jobs</Link><Link href="/agent-progress">Specialist progress</Link></footer>
  </>;
}
