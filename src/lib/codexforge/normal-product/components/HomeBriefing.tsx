"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { agendaCounts, briefingMailboxIds, savedBriefingAgenda, type SavedAgenda } from "../home-briefing-agenda";
import styles from "./HomeTodayPanel.module.css";

const londonDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" });
const checkedLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
function clockSubscribe(update: () => void) {
  const interval = window.setInterval(update, 30_000);
  window.addEventListener("focus", update);
  return () => { window.clearInterval(interval); window.removeEventListener("focus", update); };
}
const minute = () => Math.floor(Date.now() / 60_000) * 60_000;
const noTime = () => 0;

export function BriefingFreshness({ checkedAt }: { checkedAt?: string }) {
  const current = useSyncExternalStore(clockSubscribe, minute, noTime);
  const checked = Date.parse(checkedAt ?? "");
  if (!Number.isFinite(checked)) return <p>Local snapshot time unavailable.</p>;
  const clockMismatch = current > 0 && checked > current + 5 * 60_000;
  const earlier = current > checked && (londonDay.format(current) !== londonDay.format(checked) || current - checked >= 6 * 3_600_000);
  return <p>{clockMismatch ? "Snapshot ahead of browser clock" : earlier ? "Earlier snapshot" : "Local snapshot"} · <time dateTime={checkedAt}>{checkedLabel.format(checked)} London time</time>
    {(earlier || clockMismatch) && <> · <button type="button" onClick={() => window.location.reload()}>Refresh briefing</button></>}</p>;
}

type ReadState = "closed" | "loading" | "disconnected" | "unavailable" | SavedAgenda;

export function BriefingAgenda() {
  const [read, setRead] = useState<ReadState>("closed");
  const pending = useRef<AbortController | null>(null);
  const current = useSyncExternalStore(clockSubscribe, minute, noTime);
  function close() {
    pending.current?.abort();
    setRead("closed");
  }
  useEffect(() => {
    const onHide = () => { if (document.hidden) close(); };
    window.addEventListener("storage", close);
    window.addEventListener("blur", close);
    window.addEventListener("pagehide", close);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      pending.current?.abort();
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("storage", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("pagehide", close);
    };
  }, []);
  async function show() {
    const request = new AbortController();
    pending.current = request;
    setRead("loading");
    try {
      const response = await fetch("/api/codexforge/work-email", {
        method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal: request.signal,
      });
      if (!response.ok) throw new Error();
      const ids = briefingMailboxIds(await response.json());
      if (!request.signal.aborted) setRead(ids.length ? savedBriefingAgenda(window.localStorage, ids) : "disconnected");
    } catch {
      if (!request.signal.aborted) setRead("unavailable");
    }
  }
  const agenda = typeof read === "object" ? agendaCounts(read.slots, new Date(current)) : null;
  const expanded = read !== "closed";
  return <section className={styles.agenda} aria-labelledby="home-agenda-heading">
    <h3 id="home-agenda-heading">Saved follow-ups</h3>
    <p>Dates you saved in Work Assistant on this browser.</p>
    <button type="button" aria-expanded={expanded} aria-controls="home-agenda-summary" onClick={expanded ? close : show}>
      {expanded ? "Hide follow-ups" : "Show saved follow-ups"}
    </button>
    <div id="home-agenda-summary" aria-live="polite">
      {read === "loading" && <p>Checking local mailbox connections…</p>}
      {read === "disconnected" && <p>No identified mailbox is connected. Follow-ups are unavailable.</p>}
      {read === "unavailable" && <p>Saved follow-ups couldn’t be read. <button type="button" onClick={show}>Try again</button></p>}
      {typeof read === "object" && agenda && <>
        {read.slots.length ? <p><strong>{agenda.overdue} overdue · {agenda.dueToday} still due today</strong>
          {agenda.next && <><br />Next follow-up · {dayLabel.format(new Date(agenda.next.day + "T12:00:00Z"))}{agenda.next.time && " at " + agenda.next.time}</>}</p>
          : <p>{read.partial ? "No readable dated follow-ups." : "No open dated follow-ups saved for these mailboxes."}</p>}
        <p>{read.partial && "Some saved records couldn’t be read. "}Last save time unavailable.{agenda.next?.time && " Follow-up times use this browser’s time zone."}</p>
      </>}
    </div>
    {expanded && <LocalAnchor href="/work-assistant?view=agenda#work-inbox-title">Open Work Assistant agenda <span aria-hidden="true">→</span></LocalAnchor>}
  </section>;
}
