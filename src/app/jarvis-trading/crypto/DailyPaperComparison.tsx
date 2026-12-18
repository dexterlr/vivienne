"use client";

import { useEffect, useState } from "react";
import { isCryptoDailyScore, type CryptoDailyBalances, type CryptoDailyRun, type CryptoDailyScore } from "@/lib/codexforge/trading-research/crypto-daily-score";
import styles from "./WholeMarketResearch.module.css";

const sterling = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const money = (pence: number) => sterling.format(pence / 100);
const london = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London", timeZoneName: "short",
});
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const londonDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });
const runNames = { completed: "Completed", blocked: "Blocked", missed: "Missed", failed: "Failed" };
const actionNames = { cash: "In pounds", held: "Held coin", "paper-buy": "Paper buy", "paper-sell": "Paper sale" };

function timestamp(value: string) {
  return <time dateTime={value}>{london.format(new Date(value))}</time>;
}

function margin(value: number, comparator: number, name: string) {
  const delta = value - comparator;
  if (!delta) return "Level with " + name;
  return money(Math.abs(delta)) + (delta > 0 ? " ahead of " : " behind ") + name;
}

function Balances({ scores }: { scores: CryptoDailyBalances }) {
  return <>
    <p>{scores.startedAt ? <>Each path started with £100 on {timestamp(scores.startedAt)}.</>
      : "The comparison will start at the first verified Bitcoin entry quote. The paper account stays in pounds until then."}</p>
    <p className={styles.muted}>Saved valuation · {timestamp(scores.asOf)}</p>
    <dl className={styles.scoreBalances}>
      <div><dt>Vivienne strategy</dt><dd>{scores.strategyPence === null ? "Awaiting quote" : money(scores.strategyPence)}</dd></div>
      <div><dt>Hold Bitcoin</dt><dd>{scores.bitcoinPence === null ? "Awaiting quote" : money(scores.bitcoinPence)}</dd></div>
      <div><dt>Keep pounds</dt><dd>{money(scores.cashPence)}</dd></div>
    </dl>
    {scores.startedAt && scores.strategyPence !== null && <p className={styles.margin}>
      {scores.bitcoinPence !== null && <>{margin(scores.strategyPence, scores.bitcoinPence, "holding Bitcoin")} · </>}
      {margin(scores.strategyPence, scores.cashPence, "cash")}
    </p>}
    {scores.strategyPence === null && <p>Vivienne strategy · {scores.strategyReason}</p>}
    {scores.bitcoinPence === null && <p>Bitcoin · {scores.bitcoinReason}</p>}
    {scores.startedAt && <details>
      <summary>Valuation details</summary>
      {scores.bitcoinEntryAt && <p>Bitcoin entry · {timestamp(scores.bitcoinEntryAt)}{scores.bitcoinQuantity && <> · {scores.bitcoinQuantity} BTC</>}{scores.bitcoinEntryFeePence !== null && <> · {money(scores.bitcoinEntryFeePence)} buy fee</>}</p>}
      {scores.bitcoinMarkAt && <p>Bitcoin valued · {timestamp(scores.bitcoinMarkAt)}</p>}
      {scores.strategyMarkAt && <p>Strategy valued · {timestamp(scores.strategyMarkAt)}</p>}
      {scores.strategyPence !== null && <p>{scores.strategyReason}</p>}
      {scores.bitcoinPence !== null && <p>{scores.bitcoinReason}</p>}
    </details>}
  </>;
}

function ScanHistory({ runs }: { runs: CryptoDailyRun[] }) {
  const sorted = [...runs].sort((a, b) => b.date.localeCompare(a.date));
  const latest = sorted[0];
  if (!latest) return <p>The first daily scan has yet to be saved.</p>;
  const stale = latest.date < londonDay.format(new Date());
  return <div className={styles.dailyHistory}>
    <h3>Daily scans</h3>
    <p>Latest · {day.format(new Date(latest.date))} · {runNames[latest.status]}{latest.action && <> · {actionNames[latest.action]}</>}
      {latest.scanned !== null && <> · {latest.scanned} active coins</>}</p>
    <p>{latest.reason}</p>
    {stale && <p className={styles.muted}>There is no saved scan for today yet.</p>}
    {latest.exitDueAt && <p>Earliest paper sale · {timestamp(latest.exitDueAt)}</p>}
    {sorted.length > 1 && <details><summary>Earlier scans ({sorted.length - 1})</summary>
      <ul>{sorted.slice(1).map(r => <li key={r.date}>
        <strong>{day.format(new Date(r.date))} · {runNames[r.status]}</strong>{r.action && <> · {actionNames[r.action]}</>}
        {r.scanned !== null && <> · {r.scanned} active coins</>}
        <p>{r.reason}</p>
        {r.scores?.startedAt && <p className={styles.muted}>
          Vivienne {r.scores.strategyPence === null ? "awaiting quote" : money(r.scores.strategyPence)} · Bitcoin {r.scores.bitcoinPence === null ? "awaiting quote" : money(r.scores.bitcoinPence)} · Pounds {money(r.scores.cashPence)}
        </p>}
      </li>)}</ul></details>}
  </div>;
}

export function DailyPaperComparison() {
  const [score, setScore] = useState<CryptoDailyScore | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function open() {
      try {
        const response = await fetch("/api/codexforge/trading-research/crypto-daily-score", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!data || (data.score !== null && !isCryptoDailyScore(data.score))) throw new Error();
        if (!controller.signal.aborted) { setScore(data.score); setState("ready"); }
      } catch { if (!controller.signal.aborted) setState("error"); }
    }
    void open();
    return () => controller.abort();
  }, [attempt]);
  return <section id="daily-comparison" className={styles.valuation} aria-labelledby="paper-comparison-title">
    <h2 id="paper-comparison-title">Daily £100 comparison</h2>
    {state === "loading" && <p role="status">Opening the saved comparison…</p>}
    {state === "error" && <div><p role="alert">The saved comparison could not be verified.</p>
      <button className={styles.refresh} onClick={() => { setState("loading"); setAttempt(n => n + 1); }}>Retry comparison</button></div>}
    {state === "ready" && (score ? <>
      {score.scores ? <Balances scores={score.scores} /> : <p>Daily balances are unavailable for this run.</p>}
      <ScanHistory runs={score.runs} />
    </> : <p>The first daily comparison has yet to be saved.</p>)}
    <details><summary>Paper sell rule and costs</summary>
      <p>Vivienne checks the held coin once per daily scan. It sells the entire position at the first verified sale quote at least seven full days after purchase. A missing or stale quote delays the sale until a later scan.</p>
      <p>Coin values include cash left over and estimated proceeds after selling. The model uses the quoted spread, 0.05% adverse slippage and a 25p fee per fill. A separate currency conversion adds another fill. Pounds earn 0% interest.</p>
    </details>
  </section>;
}
