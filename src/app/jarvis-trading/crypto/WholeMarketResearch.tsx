"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useEffect, useState } from "react";
import type {
  CryptoResearchCandidate, CryptoResearchDecision, CryptoResearchView,
} from "@/lib/codexforge/trading-research/crypto-research-view";
import { hasPaperPosition } from "@/lib/codexforge/trading-research/crypto-research-view";
import styles from "./WholeMarketResearch.module.css";
import { ClockReading, PaperSaleEstimate } from "./PaperSaleEstimate";
import { DailyPaperComparison } from "./DailyPaperComparison";

const number = new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 8 });
const pct = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const change = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const turnover = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", notation: "compact", maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat("en-GB", {
  year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short", timeZone: "Europe/London",
});

function stamp(iso: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : time.format(new Date(iso));
}
const money = (pence: number) => gbp.format(pence / 100);
const replayLink = (code: string) => "/jarvis-trading/crypto?" + new URLSearchParams({ asset: code }) + "#coin-replay";

function publicUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function readable(data: CryptoResearchView | null): data is CryptoResearchView {
  const decision = data?.decision;
  const validPence = (value: number) => Number.isSafeInteger(value) && value >= 0;
  return Boolean(data && decision && typeof data.rule === "string" && Number.isFinite(Date.parse(data.asOf))
    && [data.universe, data.liquid, data.analysed, data.matches, decision.cashPence].every(validPence)
    && (decision.action === "cash" || (decision.action === "paper-sell" && !!decision.sale &&
      typeof decision.sale.asset === "string" && typeof decision.sale.quantity === "string" &&
      validPence(decision.sale.proceedsPence) && validPence(decision.sale.feePence) && Number.isSafeInteger(decision.sale.realisedPnlPence))
      || (hasPaperPosition(decision) && typeof decision.asset === "string" && !!decision.asset))
    && (decision.spentPence === undefined || validPence(decision.spentPence))
    && (decision.feePence === undefined || validPence(decision.feePence))
    && (decision.priceGbp === undefined || Number.isFinite(decision.priceGbp) && decision.priceGbp > 0)
    && (decision.quantity === undefined || typeof decision.quantity === "string")
    && typeof decision.reason === "string" && (!decision.asOf || Number.isFinite(Date.parse(decision.asOf)))
    && (data.method === undefined || typeof data.method === "string")
    && Array.isArray(data.candidates) && data.candidates.every(c => c && [c.code, c.name, c.reason, c.pair, c.quote].every(v => typeof v === "string")
      && [c.price, c.low, c.high, c.rangePct, c.threeDayPct, c.sevenDayPct, c.relativeVolume, c.turnoverGbp].every(Number.isFinite)
      && (c.spreadPct === null || Number.isFinite(c.spreadPct)))
    && (data.coverageNotes === undefined || (Array.isArray(data.coverageNotes) && data.coverageNotes.every(v => typeof v === "string")))
    && (decision.researchSources === undefined || (Array.isArray(decision.researchSources) && decision.researchSources.every(s => s && typeof s.name === "string"))));
}

function PaperDecision({ decision }: { decision: CryptoResearchDecision }) {
  const hasPosition = hasPaperPosition(decision);
  const heading = decision.action === "cash" ? "Keep " + money(decision.cashPence) + " in cash" :
    decision.action === "paper-sell" ? "Paper sale · " + decision.sale?.asset :
    (decision.action === "held" ? "Hold · " : "Paper buy · ") + decision.asset;
  const sources = decision.researchSources?.filter(s => publicUrl(s.href)) ?? [];
  return <section className={styles.decision} aria-label="Paper decision">
    <p className={styles.account}>£100 paper account</p>
    <h2>{heading}</h2>
    {decision.asOf && <p className={styles.muted}>Decision recorded <time dateTime={decision.asOf}>{stamp(decision.asOf)}</time></p>}
    <p>{decision.reason}</p>
    {decision.action === "paper-sell" && decision.sale && <dl className={styles.metrics}>
      <div><dt>Quantity sold</dt><dd>{decision.sale.quantity} {decision.sale.asset}</dd></div>
      <div><dt>Net sale proceeds</dt><dd>{money(decision.sale.proceedsPence)}</dd></div>
      <div><dt>Sale fees</dt><dd>{money(decision.sale.feePence)}</dd></div>
      <div><dt>Realised gain or loss</dt><dd>{money(decision.sale.realisedPnlPence)}</dd></div>
      <div><dt>Sterling balance</dt><dd>{money(decision.cashPence)}</dd></div>
    </dl>}
    {hasPosition && <dl className={styles.metrics}>
      {decision.quantity !== undefined && <div><dt>{decision.action === "held" ? "Quantity held" : "Quantity bought"}</dt><dd>{decision.quantity} {decision.asset}</dd></div>}
      {decision.priceGbp !== undefined && <div><dt>Paper entry price</dt><dd>£{number.format(decision.priceGbp)} per {decision.asset}</dd></div>}
      {decision.spentPence !== undefined && <div><dt>Amount invested</dt><dd>{money(decision.spentPence)}</dd></div>}
      {decision.feePence !== undefined && <div><dt>Buy fee</dt><dd>{money(decision.feePence)}</dd></div>}
      <div><dt>Sterling left</dt><dd>{money(decision.cashPence)}</dd></div>
    </dl>}
    {sources.length > 0 && <div className={styles.sourceList}>
      <h3>Original research sources</h3>
      <ul>{sources.map(s => <li key={s.href}><LocalAnchor href={publicUrl(s.href)} target="_blank" rel="noreferrer">{s.name}</LocalAnchor></li>)}</ul>
    </div>}
  </section>;
}

function Candidate({ item }: { item: CryptoResearchCandidate }) {
  const source = publicUrl(item.sourceUrl);
  return <li className={styles.candidate}>
    <div className={styles.candidateHead}>
      <h3>{item.name === item.code ? item.code : item.name + " (" + item.code + ")"}</h3>
      <Link prefetch={false} href={replayLink(item.code)}>Replay {item.code}</Link>
    </div>
    <p>{item.reason}</p>
    <p className={styles.muted}>{pct.format(item.rangePct)}% up the 30-day price range · 7-day change {change.format(item.sevenDayPct)}%</p>
    <details>
      <summary>Prices and trading activity for {item.code}</summary>
      <dl className={styles.metrics}>
        <div><dt>Last completed daily close ({item.pair})</dt><dd>{number.format(item.price)} {item.quote}</dd></div>
        <div><dt>30-day low</dt><dd>{number.format(item.low)} {item.quote}</dd></div>
        <div><dt>30-day high</dt><dd>{number.format(item.high)} {item.quote}</dd></div>
        <div><dt>3-day change</dt><dd>{change.format(item.threeDayPct)}%</dd></div>
        <div><dt>Relative volume</dt><dd>{pct.format(item.relativeVolume)}×</dd></div>
        <div><dt>Turnover in sterling</dt><dd>{turnover.format(item.turnoverGbp)}</dd></div>
        <div><dt>Quoted spread</dt><dd>{item.spreadPct === null ? "Not available in this scan" : pct.format(item.spreadPct) + "%"}</dd></div>
      </dl>
      {source && <LocalAnchor href={source} target="_blank" rel="noreferrer">{item.pair} market data</LocalAnchor>}
    </details>
  </li>;
}

export function WholeMarketResearch() {
  const [data, setData] = useState<CryptoResearchView | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/codexforge/trading-research/crypto-research", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Research unavailable");
        const view = await response.json();
        if (!readable(view)) throw new Error("Invalid research snapshot");
        if (!controller.signal.aborted) setData(view);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  return <section className={styles.panel} id="whole-market" aria-labelledby="whole-market-title" tabIndex={-1}>
    <nav className={styles.links} aria-label="Crypto research navigation">
      <Link href="/jarvis-trading" prefetch={false}>Back to Trader Builder</Link>
      <LocalAnchor href="#daily-comparison">Compare with Bitcoin and cash</LocalAnchor>
      <LocalAnchor href="#coin-replay">Replay an individual coin</LocalAnchor>
    </nav>
    <header>
      <h1 id="whole-market-title">Whole-market paper test</h1>
      <p>This trial starts with £100 virtual cash. The research rule can select one coin or keep the pounds.</p>
      {data && <p className={styles.muted}>Market observations · <time dateTime={data.asOf}>{stamp(data.asOf)}</time></p>}
    </header>
    <DailyPaperComparison />
    {data ? <>
      <div className={styles.overview}>
        <PaperDecision decision={data.decision} />
        <section className={styles.coverage} aria-label="Market coverage">
          <h2>Market coverage</h2>
          <dl>
            <dt>Coins with an active pair</dt><dd>{data.universe}</dd>
            <dt>Passed liquidity check</dt><dd>{data.liquid}</dd>
            <dt>Analysed</dt><dd>{data.analysed}</dd>
            <dt>Matched the rule</dt><dd>{data.matches}</dd>
          </dl>
          {data.unverifiedQuotes !== undefined && data.unverifiedQuotes > 0 && <p className={styles.coverageIssue}>
            {data.finalistsBeforeQuotes !== undefined && <>{data.finalistsBeforeQuotes} passed the price and volume checks. </>}
            Vivienne could not verify quotes for {data.unverifiedQuotes} {data.unverifiedQuotes === 1 ? "coin" : "coins"}.
          </p>}
          <h3>Clock before scan</h3>
          {data.clockCheck ? <ClockReading check={data.clockCheck} /> :
            <p className={styles.muted}>This saved scan predates the clock check.</p>}
          {data.coverageNotes && data.coverageNotes.length > 0 && <details>
            <summary>Coverage details</summary>
            <ul>{data.coverageNotes.map(note => <li key={note}>{note}</li>)}</ul>
          </details>}
        </section>
      </div>
      <PaperSaleEstimate key={data.asOf + (data.decision.asOf ?? "")} decision={data.decision} />
      <section className={styles.findings} aria-label="Coin research">
        <h2>Coin research</h2>
        {data.method && <p>{data.method}</p>}
        <p>{data.rule}</p>
        <p className={styles.muted}>A coin at 0% of its 30-day range is at its recent low. At 100%, it is at its recent high. This measures price history. Assessing fundamental value takes separate evidence.</p>
        {data.candidates.length ? <>
          <ul className={styles.candidates}>{data.candidates.slice(0, 3).map(c => <Candidate item={c} key={c.code} />)}</ul>
          {data.candidates.length > 3 && <details className={styles.more}>
            <summary>Show {data.candidates.length - 3} more research {data.candidates.length === 4 ? "candidate" : "candidates"}</summary>
            <ul className={styles.candidates}>{data.candidates.slice(3).map(c => <Candidate item={c} key={c.code} />)}</ul>
          </details>}
        </> : <p className={styles.empty}>{data.analysed === 0 ? "This snapshot contains no analysed coins." :
          data.unverifiedQuotes ? "Some candidates reached the quote check. Their entry prices could not be verified." :
          data.matches === 0 ? "No analysed coin matched the research rule." : "Individual candidate details are unavailable in this snapshot."}</p>}
      </section>
    </> : failed ? <div className={styles.empty}>
      <p role="alert">The saved market research could not be opened. The paper decision is unavailable.</p>
      <button type="button" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>Retry loading research</button>
    </div> : <p role="status">Opening the saved market research…</p>}
  </section>;
}
