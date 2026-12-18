"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useRef, useState } from "react";
import { replayCrypto, type CryptoProduct, type CryptoReplayMark } from "@/lib/codexforge/trading-research/crypto-paper";
import { newsBriefHref } from "@/lib/codexforge/trading-research/daily-brief-types";
import type { ReplaySelection } from "./replay-selection";
import styles from "./CryptoPaperReplay.module.css";

type PriceSource = {
  name: string;
  href: string;
  fxName: string;
  fxHref: string;
  conversionSources?: { name: string; href: string }[];
};
type Basis = CryptoReplayMark["basis"];
const pounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const price = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const fractionalPrice = new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 8 });
const unitPrice = (value: number) => value < 1 ? fractionalPrice.format(value) : price.format(value);
const rate = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 8 });
const moment = new Intl.DateTimeFormat("en-GB", {
  year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  second: "2-digit", fractionalSecondDigits: 3, timeZone: "UTC", hourCycle: "h23",
});
const calendarDay = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const stamp = (value: string) => moment.format(new Date(value)) + " UTC";
const day = (value: string) => calendarDay.format(new Date(value));
const money = (pence: number) => pounds.format(pence / 100);
const markId = (mark: CryptoReplayMark) => mark.basis === "saved-brief" ? mark.briefId : mark.spotAt;
const markLabel = (mark: CryptoReplayMark) => mark.basis === "saved-brief" ? stamp(mark.capturedAt) : day(mark.fxDate);

function selectReplay(href: string) {
  window.history.replaceState(null, "", href);
}

function unavailablePriceMessage(asset: string, basis: Basis, buyIndex: number, sellIndex: number) {
  const history = basis === "saved-brief" ? "these saved briefs" : "the historical daily closes";
  if (buyIndex < 0 && sellIndex < 0) return `Both selected prices are unavailable for ${asset} in ${history}.`;
  if (buyIndex < 0) return `The selected buy price is unavailable for ${asset} in ${history}.`;
  if (sellIndex < 0) return `The selected sell price is unavailable for ${asset} in ${history}.`;
  if (sellIndex <= buyIndex) return "The selected sale must come after the purchase. Choose a later sale.";
  return null;
}

function CaptureEvidence({ mark, side, source }: { mark: CryptoReplayMark; side: "Buy" | "Sell"; source: PriceSource }) {
  const saved = mark.basis === "saved-brief";
  return <section className={styles.evidenceCard} aria-label={side + " price evidence"}>
    <div className={styles.evidenceHead}>
      <h3>{side} reference price</h3>
      {saved ? <Link href={newsBriefHref(mark.briefId)} prefetch={false}>{side} brief</Link> :
        <LocalAnchor href={source.href} target="_blank" rel="noreferrer">{side} price source</LocalAnchor>}
    </div>
    <p className={styles.reference}>£{unitPrice(mark.gbpPerUnit)} <span>per {mark.asset}</span></p>
    <dl className={styles.sources}>
      <dt>{saved ? "Coinbase last trade" : "USD value at the daily close, " + day(mark.fxDate) + " UTC"}</dt>
      <dd>${unitPrice(mark.spotUsd)} per {mark.asset} · {saved ? "" : "Period ended "}
        <time dateTime={mark.spotAt}>{stamp(mark.spotAt)}</time></dd>
      <dt>ECB dollar rate</dt>
      <dd>{rate.format(mark.usdPerGbp)} USD per £1 · <time dateTime={mark.fxDate}>{day(mark.fxDate)}</time></dd>
    </dl>
  </section>;
}

function ReplayComparison({ marks, buy, sell, hrefForPair, source, product }: {
  marks: CryptoReplayMark[]; buy: CryptoReplayMark; sell: CryptoReplayMark;
  hrefForPair: (buy: CryptoReplayMark, sell: CryptoReplayMark) => string;
  source: PriceSource; product: CryptoProduct;
}) {
  const buys = marks.slice(0, -1);
  const sells = marks.slice(marks.indexOf(buy) + 1);
  let receipt: ReturnType<typeof replayCrypto> | undefined;
  try {
    receipt = replayCrypto(buy, sell);
  } catch {
    // Leave date selection available when this particular pair cannot fund a round trip.
  }
  return <>
    <section className={styles.ticket} aria-label="Replay dates">
      <div className={styles.field}>
        <label htmlFor="crypto-buy">Buy capture</label>
        <select id="crypto-buy" value={markId(buy)} onChange={event => {
          const index = event.target.selectedIndex;
          selectReplay(hrefForPair(buys[index], index < marks.indexOf(sell) ? sell : marks[marks.length - 1]));
        }}>
          {buys.map(mark => <option key={markId(mark)} value={markId(mark)}>{markLabel(mark)}</option>)}
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor="crypto-sell">Sell capture</label>
        <select id="crypto-sell" value={markId(sell)} onChange={event => selectReplay(hrefForPair(buy, sells[event.target.selectedIndex]))}>
          {sells.map(mark => <option key={markId(mark)} value={markId(mark)}>{markLabel(mark)}</option>)}
        </select>
      </div>
    </section>
    <section className={styles.result} aria-label="Replay result">
      {receipt ? <>
        <div className={styles.balance} aria-live="polite" aria-atomic="true">
          <h2>Cash after sale</h2>
          <p className={styles.total}>{money(receipt.endingPence)}</p>
          <p>Compared with keeping £100</p>
          <strong className={receipt.pnlPence < 0 ? styles.loss : receipt.pnlPence > 0 ? styles.gain : undefined}>
            {receipt.pnlPence === 0 ? "Even with cash" : money(Math.abs(receipt.pnlPence)) + (receipt.pnlPence > 0 ? " ahead" : " behind")}
          </strong>
          <LocalAnchor className={styles.replayLink} href={hrefForPair(buy, sell)}>Link to this replay</LocalAnchor>
        </div>
        <div className={styles.receipt}>
          <h3>Paper trade receipt</h3>
          <dl>
            <dt>Starting cash</dt><dd>{money(receipt.startingPence)}</dd>
            <dt>{product.name} bought</dt><dd>{receipt.quantityText} {buy.asset}</dd>
            <dt>Spent on {buy.asset}</dt><dd>{money(receipt.buyPence)}</dd>
            <dt>Buy fee</dt><dd>{money(receipt.buyFeePence)}</dd>
            <dt>Sterling left after purchase</dt><dd>{money(receipt.remainingPence)}</dd>
            <dt>Sale proceeds before fee</dt><dd>{money(receipt.sellPence)}</dd>
            <dt>Sell fee</dt><dd>{money(receipt.sellFeePence)}</dd>
          </dl>
        </div>
      </> : <p role="status">These prices cannot produce an affordable, valid round trip. Choose another pair of captures.</p>}
    </section>
    <div className={styles.evidence}>
      <CaptureEvidence side="Buy" mark={buy} source={source} />
      <CaptureEvidence side="Sell" mark={sell} source={source} />
    </div>
  </>;
}

export function CryptoPaperReplay({ selection, invalidSelection, products, hrefFor, asOf, marks, historicalMarks, historicalSource, historicalIssue, unavailableCount, storageUnavailable }: {
  selection: ReplaySelection;
  invalidSelection: boolean;
  products: CryptoProduct[];
  hrefFor: (selection: ReplaySelection) => string;
  asOf: string | null;
  marks: CryptoReplayMark[];
  historicalMarks: CryptoReplayMark[];
  historicalSource: PriceSource;
  historicalIssue?: string;
  unavailableCount: number;
  storageUnavailable: boolean;
}) {
  const { asset, pair } = selection;
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const product = products.find(item => item.code === asset);
  const normalized = query.trim().toLowerCase();
  const words = normalized.split(/\s+/);
  const matches = normalized ? products.filter(item => {
    const label = (item.code + " " + item.name + " " + item.symbol).toLowerCase();
    return words.every(word => label.includes(word));
  }).sort((a, b) => Number(b.code.toLowerCase() === normalized) - Number(a.code.toLowerCase() === normalized)) : products;
  const includesSelection = matches.some(item => item.code === asset);
  const savedMarks = marks.filter(m => m.asset === asset && m.basis === "saved-brief").slice(-6);
  const history = historicalMarks.filter(m => m.asset === asset && m.basis === "historical-close");
  const basis = selection.basis ?? ((storageUnavailable || savedMarks.length < 2) && (history.length >= 2 || !!historicalIssue) ? "historical-close" : "saved-brief");
  const saved = basis === "saved-brief";
  const selected = saved ? savedMarks : history;
  const buyIndex = pair ? selected.findIndex(mark => markId(mark) === pair.buy) : 0;
  const sellIndex = pair ? selected.findIndex(mark => markId(mark) === pair.sell) : selected.length - 1;
  let unavailable: string | null = null;
  if (invalidSelection) unavailable = "This link needs a valid coin, price history and pair of captures.";
  else if (pair && saved && storageUnavailable) unavailable = "The saved market briefs could not be read. Reload to retry.";
  else if (pair) unavailable = unavailablePriceMessage(asset, basis, buyIndex, sellIndex);
  const cutoff = asOf ?? pair?.asOf;
  const remainingSide = pair && !invalidSelection && !storageUnavailable && saved && (buyIndex < 0) !== (sellIndex < 0)
    ? (buyIndex < 0 ? "Sell" : "Buy") : null;
  function hrefForPair(buy: CryptoReplayMark, sell: CryptoReplayMark) {
    return hrefFor({ asset, basis: buy.basis, pair: { buy: markId(buy), sell: markId(sell),
      ...(buy.basis === "saved-brief" && asOf ? { asOf } : {}) } });
  }
  const source: PriceSource = saved && product ? {
    name: "Coinbase " + product.symbol + " feed", href: product.sourceUrl,
    fxName: "ECB reference rates", fxHref: "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
  } : historicalSource;
  return <section className={styles.page} id="coin-replay" aria-labelledby="crypto-replay-title" tabIndex={-1}>
    <nav aria-label="Trading navigation" className={styles.nav}>
      <Link href="/jarvis-trading" prefetch={false}>Back to Trader Builder</Link>
      <Link href="/jarvis-trading/simulator" prefetch={false}>Share simulator</Link>
      <LocalAnchor href="#whole-market">Whole-market paper test</LocalAnchor>
    </nav>
    <header className={styles.header}>
      <h2 id="crypto-replay-title">Crypto paper replay</h2>
      <p>Choose a coin and two dates to see what a virtual £100 would have returned after costs.</p>
    </header>
    <section className={styles.ticket} aria-label="Market selection">
      <div className={styles.catalogSearch}>
        <label htmlFor="replay-search">Search coins
          <input id="replay-search" type="search" ref={search} value={query}
            placeholder="Coin name or symbol" onChange={event => setQuery(event.target.value)} />
        </label>
        {query && <button type="button" onClick={() => { setQuery(""); search.current?.focus(); }}>Clear search</button>}
      </div>
      <div className={styles.field}>
        <label htmlFor="replay-asset">Crypto asset</label>
        <select id="replay-asset" value={includesSelection ? asset : ""} disabled={!matches.length}
          onChange={event => selectReplay(hrefFor({ asset: event.target.value }))}>
          {!includesSelection && <option value="" disabled>{matches.length ? "Choose a matching coin" : "No matching coins"}</option>}
          {matches.map(item => <option key={item.code} value={item.code}>
            {item.name === item.code ? item.code : item.name + " (" + item.code + ")"}
          </option>)}
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor="replay-source">Price history</label>
        <select id="replay-source" value={basis} onChange={event => {
          const next = event.target.value as Basis;
          const choices = next === "saved-brief" ? savedMarks : history;
          selectReplay(choices.length >= 2 ? hrefForPair(choices[0], choices[choices.length - 1]) : hrefFor({ asset, basis: next }));
        }}>
          <option value="saved-brief">Saved market briefs</option>
          <option value="historical-close">Historical daily closes</option>
        </select>
      </div>
      <p className={styles.matchCount} role="status">
        {normalized ? (matches.length ? matches.length + " of " + products.length + " coins match." :
          "No coins match this search. Try another name or symbol, or clear your search.") : products.length + " coins in the Coinbase Exchange catalog."}
        {" "}{normalized && !includesSelection && product && "The current replay shows " + product.name + "."}
      </p>
    </section>
    {saved && !invalidSelection && cutoff && Number.isFinite(Date.parse(cutoff)) && <p className={styles.coverage}>
      {storageUnavailable ? "Requested saved brief cutoff" : "This replay checks up to six market briefs saved by"}{" "}
      <time dateTime={cutoff}>{stamp(cutoff)}</time>.
    </p>}
    {!unavailable && !saved && history.length >= 2 && (storageUnavailable || savedMarks.length < 2) && <p className={styles.coverage}>
      {storageUnavailable ? "Saved briefs are unavailable." :
        savedMarks.length === 1 ? "One usable " + asset + " capture is available in saved briefs." :
          "No usable " + asset + " captures are available in saved briefs."} This replay uses historical daily closes.
    </p>}
    {!saved && history.length >= 2 && historicalIssue && <p className={styles.coverage}>{historicalIssue}</p>}
    {unavailable ? <section className={styles.notice} aria-label="Replay selection unavailable">
      <h2>Replay selection unavailable</h2>
      <p>{unavailable}</p>
      {remainingSide && <CaptureEvidence side={remainingSide}
        mark={selected[remainingSide === "Buy" ? buyIndex : sellIndex]} source={source} />}
      <LocalAnchor href={hrefFor({ asset })}>Reset replay selection</LocalAnchor>
    </section> : !product ? <section className={styles.notice} aria-label="Asset unavailable">
      <h2>Choose an available coin</h2>
      <p>A replay needs a coin from the current exchange catalog.</p>
    </section> : saved && storageUnavailable ? <section className={styles.notice} aria-label="Capture storage unavailable">
      <h2>Saved captures unavailable</h2>
      <p>Vivienne couldn’t open the saved market briefs. Choose historical daily closes or reload to try again.</p>
    </section> : selected.length >= 2 ? <ReplayComparison marks={selected} buy={selected[buyIndex]} sell={selected[sellIndex]}
      hrefForPair={hrefForPair} source={source} product={product} /> :
      <section className={styles.notice} aria-label="Waiting for captures">
        <h2>{selected.length === 1 ? "One usable capture" : "No usable captures"}</h2>
        <p>{saved ? "A replay needs two saved briefs with distinct, fresh " + asset + " observations and usable sterling exchange rates." :
          historicalIssue || "The archive has fewer than two dated closes with matching exchange rates for " + asset + "."}</p>
        {saved && history.length >= 2 && <p>Choose historical daily closes to try this coin now.</p>}
        {selected.length === 1 && <CaptureEvidence side="Buy" mark={selected[0]} source={source} />}
      </section>}
    {saved && unavailableCount > 0 && <p className={styles.coverage}>{unavailableCount} {unavailableCount === 1 ? "capture was" : "captures were"} excluded because a price was missing, stale, repeated or inconsistent.</p>}
    <section className={styles.method} aria-label="Price sources and modelled costs">
      <h2>Prices and costs</h2>
      <p>The sterling price divides the {asset} price in dollars by the ECB’s USD per £1 rate.
        {" "}The replay makes the buy price 0.25% higher and the sell price 0.25% lower to model spread, slippage and conversion costs together.
        {" "}It charges 25p for each trade and includes any leftover sterling in the result.</p>
      <div className={styles.links}>
        <LocalAnchor href={source.href} target="_blank" rel="noreferrer">{source.name}</LocalAnchor>
        {source.conversionSources?.map(leg => <LocalAnchor key={leg.href} href={leg.href} target="_blank" rel="noreferrer">{leg.name}</LocalAnchor>)}
        <LocalAnchor href={source.fxHref} target="_blank" rel="noreferrer">{source.fxName}</LocalAnchor>
      </div>
    </section>
  </section>;
}
