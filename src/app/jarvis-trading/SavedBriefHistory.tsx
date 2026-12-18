"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "@/LocalLink";
import { useSearchParams } from "next/navigation";
import { newsBriefHref, tradingConversationParam, type BriefHistory, type BriefHistoryEntry } from "@/lib/codexforge/trading-research/daily-brief-types";
import chat from "@/lib/codexforge/jarvis-chat/components/JarvisChatPanel.module.css";
import styles from "./TradingMarketScan.module.css";

const stamp = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "long" });
const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "medium" });

function calendarDate(day: string) {
  return dateLabel.format(new Date(day + "T12:00:00Z"));
}

export function SavedBriefHistory() {
  const conversationId = tradingConversationParam(useSearchParams());
  const [history, setHistory] = useState<BriefHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const load = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setFailed(false);
    setHistory(null);
    try {
      const response = await fetch("/api/codexforge/trading-research/briefs", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error();
      const result: BriefHistory = await response.json();
      if (!controller.signal.aborted) setHistory(result);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, []);
  useEffect(() => {
    const element = details.current;
    if (!element) return;
    let wasOpen = false;
    function onToggle() {
      if (!element || element.open === wasOpen) return;
      wasOpen = element.open;
      if (wasOpen) void load();
      else pending.current?.abort();
    }
    element.addEventListener("toggle", onToggle);
    onToggle(); // The native disclosure may already have opened before hydration.
    return () => { element.removeEventListener("toggle", onToggle); pending.current?.abort(); };
  }, [load]);
  function savedLink(brief: BriefHistoryEntry, label: string) {
    return <Link className={styles.source} prefetch={false} href={newsBriefHref(brief.id, conversationId)}>{label}</Link>;
  }

  const latest = history?.recent[0];
  return <details className={styles.history} ref={details}>
    <summary>Saved briefs</summary>
    <div className={styles.historyBody}>
    {failed ? <p role="alert">Saved brief storage is unavailable. Coverage for today and yesterday is unknown.</p> :
      !history ? <p role="status">Reading saved briefs…</p> : <>
        <p className={chat.fieldHelp}>Checked {stamp.format(new Date(history.checkedAt))} · London time</p>
        <p><strong>Last saved capture</strong>{" "}{latest ? stamp.format(new Date(latest.capturedAt)) : "No saved captures."}</p>
        <dl className={styles.historyDays}>
          <div><dt>Today · {calendarDate(history.today)}</dt><dd>{history.latestToday ?
            savedLink(history.latestToday, "Open today’s latest brief") : history.beforeScheduledTime ?
              "No brief yet. The scheduled capture is due at 08:00." : "No saved brief since the 08:00 scheduled time."}</dd></div>
          <div><dt>Yesterday · {calendarDate(history.yesterday)}</dt><dd>{history.latestYesterday ?
            savedLink(history.latestYesterday, "Open yesterday’s latest brief") : "No saved brief for this date."}</dd></div>
        </dl>
        {latest && <ul className={styles.historyList} aria-label="Recent captures">
          {history.recent.map(brief => <li key={brief.id}>
            {savedLink(brief, stamp.format(new Date(brief.capturedAt)))}{brief.scheduled && " · Scheduled capture"}
            {!brief.hasCoverage ? <span>No source coverage in this capture.</span> : brief.missingSources.length > 0 &&
              <span>Coverage gaps · {brief.missingSources.join(", ")}</span>}
          </li>)}
        </ul>}
      </>}
    {(history || failed) && <button type="button" className={chat.secondaryButton} onClick={() => void load()}>
      {failed ? "Retry history" : "Refresh history"}</button>}
    </div>
  </details>;
}
