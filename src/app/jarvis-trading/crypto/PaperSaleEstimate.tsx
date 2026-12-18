"use client";

import { LocalAnchor } from "@/LocalLink";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CryptoClockCheck, CryptoPaperValuation, CryptoResearchDecision } from "@/lib/codexforge/trading-research/crypto-research-view";
import { hasPaperPosition } from "@/lib/codexforge/trading-research/crypto-research-view";
import styles from "./WholeMarketResearch.module.css";

const endpoint = "/api/codexforge/trading-research/crypto-valuation";
const sterling = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const price = new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 10 });
const seconds = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 });
const time = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  second: "2-digit", timeZone: "Europe/London", timeZoneName: "short",
});
const money = (pence: number) => sterling.format(pence / 100);
const dated = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const positive = (value: unknown) => typeof value === "string" && Number.isFinite(Number(value)) && Number(value) > 0;
const pence = (value: number) => Number.isSafeInteger(value) && value >= 0;

function Timestamp({ date }: { date: string }) {
  return <time dateTime={date}>{time.format(new Date(date))}</time>;
}

export function ClockReading({ check }: { check: CryptoClockCheck }) {
  const valid = check && ["verified", "skewed", "unavailable"].includes(check.status) && typeof check.message === "string";
  const offset = check?.offsetSeconds;
  const offsetText = Number.isFinite(offset) && offset !== null
    ? seconds.format(Math.abs(offset)) + " s " + (offset >= 0 ? "ahead of" : "behind") + " Vivienne" : null;
  const label = valid && check.status === "verified" ? "Within tolerance" :
    valid && check.status === "skewed" ? "Outside tolerance" : "Unverified";
  return <div className={styles.clock}>
    <p><strong>{label}</strong>{valid && offsetText && <> · Exchange clock {offsetText}</>}</p>
    {valid && <p className={styles.muted}>{check.message}</p>}
    {valid && check.status === "skewed" && <p>Check automatic time sync on this PC, then check the exchange clock again.</p>}
    {valid && dated(check.receivedAt) && <p className={styles.muted}>Checked <Timestamp date={check.receivedAt} /></p>}
  </div>;
}

function validValuation(value: CryptoPaperValuation, decision: CryptoResearchDecision): boolean {
  if (!value || !dated(value.checkedAt) || typeof value.reason !== "string" ||
    !["cash", "valued", "blocked", "clock"].includes(value.status)) return false;
  if (value.cashPence !== undefined && value.cashPence !== decision.cashPence) return false;
  if (value.status === "cash") return !hasPaperPosition(decision) && pence(value.cashPence ?? -1);
  if (value.asset !== undefined && value.asset !== decision.asset) return false;
  if (value.quantity !== undefined && value.quantity !== decision.quantity) return false;
  if (value.status !== "valued") return true;
  return hasPaperPosition(decision) && !!value.asset && positive(value.quantity) &&
    value.clockCheck?.status === "verified" && dated(value.expiresAt) &&
    Date.parse(value.expiresAt) > Date.parse(value.checkedAt) &&
    Date.parse(value.expiresAt) <= Date.parse(value.checkedAt) + 60_000 &&
    [value.grossPence, value.cashPence, value.sellFeePence, value.netProceedsPence, value.totalPence].every(pence) &&
    value.grossPence - value.sellFeePence === value.netProceedsPence &&
    value.netProceedsPence + value.cashPence === value.totalPence && value.totalPence - 10000 === value.pnlPence &&
    Number.isFinite(value.slippageBps) && pence(value.feePerFillPence) && [1, 2].includes(value.fillCount) &&
    value.sellFeePence === value.feePerFillPence * value.fillCount && Array.isArray(value.quotes) && value.quotes.length === value.fillCount &&
    value.quotes.every(q => q && typeof q.baseCurrency === "string" && typeof q.quoteCurrency === "string" &&
      q.product === q.baseCurrency + "-" + q.quoteCurrency && ["bid", "ask"].includes(q.side) &&
      [q.bid, q.ask, q.bidSize, q.askSize].every(positive) && dated(q.observedAt) && dated(q.receivedAt));
}

function SaleReceipt({ value }: { value: Extract<CryptoPaperValuation, {status: "valued"}> }) {
  const outcome = value.pnlPence === 0 ? "Even with the starting £100" :
    money(Math.abs(value.pnlPence)) + (value.pnlPence > 0 ? " gain" : " loss") + " against the starting £100";
  return <>
    <p className={styles.estimateTotal}>{money(value.totalPence)} <span>estimated account value</span></p>
    <p>{outcome}</p>
    <dl className={styles.metrics}>
      <div><dt>Sale proceeds after slippage</dt><dd>{money(value.grossPence)}</dd></div>
      <div><dt>Total sale fees</dt><dd>{money(value.sellFeePence)}</dd></div>
      <div><dt>Net proceeds from sale</dt><dd>{money(value.netProceedsPence)}</dd></div>
      <div><dt>Cash already in account</dt><dd>{money(value.cashPence)}</dd></div>
    </dl>
    <p className={styles.muted}>Estimate expires <Timestamp date={value.expiresAt} />.</p>
    <details>
      <summary>Prices, quantities and costs</summary>
      <p>{value.quotes.length === 2 ? "The coin sale and sterling conversion would each" : "The coin sale would"} incur {money(value.feePerFillPence)} in fees and {value.slippageBps} basis points of modelled slippage. {value.fxMethod}</p>
      {positive(value.conversionDust) && value.conversionDustCurrency &&
        <p>{value.conversionDust} {value.conversionDustCurrency} would be left below the conversion increment. The sterling total excludes this amount.</p>}
      {value.breakEvenBid && value.breakEvenQuote && <p>The break-even bid at this exchange rate and depth is {value.breakEvenBid} {value.breakEvenQuote} per {value.asset}.</p>}
      <ul className={styles.quotes}>{value.quotes.map(q =>
        <li key={q.product + q.side}>
          <strong>{q.product}</strong> · {q.side === "bid" ? "sell at the bid" : "buy at the ask"}
          <p>Bid {price.format(Number(q.bid))} {q.quoteCurrency} for {q.bidSize} {q.baseCurrency} · Ask {price.format(Number(q.ask))} {q.quoteCurrency} for {q.askSize} {q.baseCurrency}</p>
          <p className={styles.muted}>Observed <Timestamp date={q.observedAt} /> · Received <Timestamp date={q.receivedAt} /></p>
          {q.sourceUrl === "https://api.exchange.coinbase.com/products/" + encodeURIComponent(q.product) + "/book?level=1" &&
            <LocalAnchor href={q.sourceUrl} target="_blank" rel="noreferrer">Current {q.product} order book</LocalAnchor>}
        </li>)}</ul>
    </details>
  </>;
}

export function PaperSaleEstimate({ decision }: { decision: CryptoResearchDecision }) {
  const [value, setValue] = useState<CryptoPaperValuation | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"saved" | "refresh" | null>("saved");
  const [assessedAt, setAssessedAt] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const read = useCallback(async (refresh: boolean) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    if (refresh) {
      setMode("refresh");
      setValue(null);
      setError("");
    }
    try {
      const response = await fetch(endpoint, {
        ...(refresh && { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
        cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!data || !Object.hasOwn(data, "valuation") || (refresh && data.valuation === null) ||
        (data.valuation !== null && !validValuation(data.valuation, decision))) throw new Error();
      if (!controller.signal.aborted) {
        setAssessedAt(Date.now());
        setValue(data.valuation);
      }
    } catch {
      if (!controller.signal.aborted) {
        setValue(null);
        setError(refresh ? "The quote check failed. Refresh to try again." : "The saved quote check could not be verified for this account.");
      }
    } finally {
      if (!controller.signal.aborted) setMode(null);
    }
  }, [decision]);
  useEffect(() => {
    void read(false);
    return () => pending.current?.abort();
  }, [read]);

  const expiry = value?.status === "valued" ? Date.parse(value.expiresAt) : 0;
  useEffect(() => {
    if (!expiry) return;
    const assess = () => setAssessedAt(Date.now());
    const timer = window.setTimeout(assess, Math.max(0, expiry - Date.now()));
    window.addEventListener("pageshow", assess);
    window.addEventListener("focus", assess);
    document.addEventListener("visibilitychange", assess);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", assess);
      window.removeEventListener("focus", assess);
      document.removeEventListener("visibilitychange", assess);
    };
  }, [expiry]);

  const expired = value?.status === "valued" && assessedAt >= expiry;
  const hasPosition = hasPaperPosition(decision);
  return <section className={styles.valuation} aria-labelledby="paper-sale-title">
    <h2 id="paper-sale-title">If I sold now</h2>
    {!hasPosition && <p>The account holds {money(decision.cashPence)} in cash. There’s no coin to sell.</p>}
    {hasPosition && <p className={styles.muted}>Estimated value of {decision.quantity} {decision.asset} plus the pounds already in the paper account.</p>}
    <div aria-live="polite" aria-atomic="true">
      {mode === "refresh" && <p>Checking the exchange clock{hasPosition ? " and sale prices" : ""}…</p>}
      {error && <p>{error}</p>}
      {value?.status === "valued" && (expired
        ? <p>The saved quote expired at <Timestamp date={value.expiresAt} />. Refresh to get a current estimate.</p>
        : <SaleReceipt value={value} />)}
      {value?.status === "blocked" && <p><strong>Estimate unavailable.</strong> {value.reason}</p>}
      {hasPosition && !value && !error && !mode && <p>Refresh the quote to estimate this paper sale.</p>}
      {value?.clockCheck && <div className={styles.clockDetail}><h3>Clock at valuation</h3><ClockReading check={value.clockCheck} /></div>}
    </div>
    <button type="button" className={styles.refresh} disabled={mode === "refresh"} onClick={() => void read(true)}>
      {hasPosition ? "Refresh quote and clock" : "Check exchange clock"}
    </button>
  </section>;
}
