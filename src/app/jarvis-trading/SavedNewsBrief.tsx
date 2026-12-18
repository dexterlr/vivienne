"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { isNewsBriefId, newsBriefHref, tradingConversationParam, tradingWorkspaceHref, type DailyBrief, type DailyBriefQuote } from "@/lib/codexforge/trading-research/daily-brief-types";
import chat from "@/lib/codexforge/jarvis-chat/components/JarvisChatPanel.module.css";
import styles from "./TradingMarketScan.module.css";
import text from "./TradingText.module.css";
import { BriefResearch } from "./BriefResearch";

const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });
const londonTime: Intl.DateTimeFormatOptions = {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
  timeZone: "Europe/London", timeZoneName: "short",
};
const instant = new Intl.DateTimeFormat("en-GB", londonTime);
const preciseInstant = new Intl.DateTimeFormat("en-GB", { ...londonTime, fractionalSecondDigits: 3 });
const price = new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 9 });
const signed = new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 4, signDisplay: "exceptZero" });
const headlineStatus = { new: "New to this comparison", seen: "Also in the previous brief", unknown: "No comparison for this source" };
const feedLabels = { stocks: "Stock prices", fx: "Exchange rates", crypto: "Crypto prices", news: "News feeds" };

function SourceTime({ value, dateOnly = false }: { value: string; dateOnly?: boolean }) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return <>Date unavailable</>;
  const clock = parsed % 1000 === 0 ? instant : preciseInstant;
  const formatter = dateOnly || /^\d{4}-\d{2}-\d{2}$/.test(value) ? day : clock;
  return <time dateTime={value}>{formatter.format(parsed)}</time>;
}

function quoteChange(quote: DailyBriefQuote, baseline: DailyBrief["baselineStatus"]) {
  if (quote.changeStatus === "same-observation") return "The source repeated the previous observation.";
  if (quote.changeStatus === "unchanged") return "A newer observation has the same price.";
  if (quote.changeStatus === "changed" && quote.change !== null && quote.changePercent !== null) {
    return `${signed.format(quote.change)} ${quote.unit} (${signed.format(quote.changePercent)}%) since the previous observation.`;
  }
  if (baseline !== "compared") return "No previous-day brief to compare.";
  if (!quote.previous) return "No matching observation in the previous brief.";
  if (quote.stale || quote.previous.stale) return "Price change unavailable because the comparison includes stale data.";
  return "The saved observations could not be compared.";
}

export function SavedBriefContents({ brief, conversationId }: { brief: DailyBrief; conversationId: string | null }) {
  const previousDay = day.format(new Date(brief.previousDate));
  return <>
    <p className={chat.panelSummary}>Capture started <SourceTime value={brief.capturedAt} />.</p>
    {brief.baselineStatus === "compared" && brief.previousBriefId ? (
      <p>Compared with the last saved brief on the previous London calendar day,{" "}
        <Link className={styles.source} href={newsBriefHref(brief.previousBriefId, conversationId)} prefetch={false}>{previousDay}</Link>.</p>
    ) : (
      <p>{brief.baselineStatus === "first" ? "First saved brief." : "Gap in saved briefs."} There is no brief for {previousDay}, the previous London calendar day. This capture provides a starting point for a later comparison.</p>
    )}
    {brief.issues.length > 0 && <section className={styles.issues}>
      <h4 className={chat.sectionTitle}>Coverage gaps</h4>
      <ul>{brief.issues.map(issue => <li key={issue.feed}><strong>{feedLabels[issue.feed]}</strong> · {issue.message}</li>)}</ul>
    </section>}
    <BriefResearch key={brief.id} brief={brief} />
    <section>
      <h4 className={chat.sectionTitle}>Central-bank headlines</h4>
      <p className={chat.fieldHelp}>Up to three recent releases per source. “New to this comparison” means the headline was absent from the previous brief.</p>
      {brief.coverage.map(feed => {
        if (feed.current === "missing") return <p className={chat.fieldHelp} key={feed.source}>{feed.source} was unavailable during this capture.</p>;
        if (feed.previous === "missing") return <p className={chat.fieldHelp} key={feed.source}>{feed.source} was unavailable in the previous brief. Its headlines have no baseline.</p>;
        return null;
      })}
      {brief.headlines.length === 0 ? <p>{brief.coverage.some(feed => feed.current === "available")
        ? "The available feeds returned no eligible releases from the past 30 days."
        : "No headlines were saved."}</p> :
        <ul className={styles.headlines}>{brief.headlines.map(item => (
          <li key={item.url}>
            <LocalAnchor className={styles.source} href={item.url} target="_blank" rel="noreferrer">{item.title}</LocalAnchor>
            <p>{item.source} · Published <SourceTime value={item.publishedAt} /> · {headlineStatus[item.comparison]}
              {item.titleTruncated && " · Title shortened. Open the original for the full title."}</p>
          </li>
        ))}</ul>}
    </section>
    <section>
      <h4 className={chat.sectionTitle}>Market observations</h4>
      {brief.quotes.length === 0 ? <p>No market observations were saved in this brief.</p> : <ul className={styles.quotes}>{brief.quotes.map(quote => (
        <li className={styles.quote} key={quote.symbol}>
          <strong>{quote.label}</strong>
          <p>{price.format(quote.value)} {quote.unit}</p>
          <p>{quoteChange(quote, brief.baselineStatus)}</p>
          <p>{quote.precision === "day" ? "Source date" : "Observed"} <SourceTime value={quote.observedAt} dateOnly={quote.precision === "day"} />
            {quote.stale && <strong className={styles.stale}> · Stale at capture</strong>}</p>
          {quote.previous && <p>Previous {quote.previous.precision === "day" ? "source date" : "observation"}{" "}
            <SourceTime value={quote.previous.observedAt} dateOnly={quote.previous.precision === "day"} />
            {quote.previous.stale && <strong className={styles.stale}> · Stale at previous capture</strong>}</p>}
          <LocalAnchor className={styles.source} href={quote.sourceUrl} target="_blank" rel="noreferrer">{quote.source}</LocalAnchor>
        </li>
      ))}</ul>}
    </section>
  </>;
}

export function SavedNewsBrief({ id, canAddToDraft, onAddToDraft }: {
  id: string; canAddToDraft: boolean; onAddToDraft: (brief: DailyBrief) => void;
}) {
  const conversationId = tradingConversationParam(useSearchParams());
  const [brief, setBrief] = useState<DailyBrief | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        if (!isNewsBriefId(id)) throw new Error("This saved brief link is invalid.");
        const res = await fetch(`/api/codexforge/trading-research/briefs/${id}`, { cache: "no-store", signal: controller.signal });
        if (res.status === 404) throw new Error("This brief could not be found in local storage.");
        if (!res.ok) throw new Error("The saved brief could not be opened. Reload the page to try again.");
        const result = await res.json();
        if (result.brief?.id !== id) throw new Error("The saved brief did not match this link.");
        if (!controller.signal.aborted) setBrief(result.brief);
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "The saved brief could not be opened.");
      }
    }
    void load();
    return () => controller.abort();
  }, [id]);
  return <section id="news-brief" aria-label="Market news brief" className={`${chat.panel} ${text.reading}`} tabIndex={-1}>
    <h3 className={chat.panelTitle}>Market news brief{brief && <> · <time dateTime={brief.date}>{day.format(new Date(brief.date))}</time></>}</h3>
    {error ? <p role="alert" className={chat.errorNotice}>{error}</p>
      : brief ? <SavedBriefContents brief={brief} conversationId={conversationId} /> : <p role="status">Opening the saved brief…</p>}
    {brief && <button type="button" className={chat.secondaryButton} disabled={!canAddToDraft}
      onClick={() => onAddToDraft(brief)}>Add brief to chat draft</button>}
    <Link href={tradingWorkspaceHref(conversationId)} className={styles.source}>Open the trading workspace</Link>
  </section>;
}
