"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { GmailMessageSource } from "@/lib/codexforge/work-email/work-email-types";
import { ReadMessage } from "./WorkEmailPanel";
import { InboxCalendar, InboxTimeline, type CalendarFilter } from "./InboxCalendar";
import { InboxAgenda, useAgendaClock } from "./InboxAgenda";
import { pastAgendaDate } from "./work-agenda";
import { agendaConversations } from "./agenda-conversations";
import { mailboxPath, useWorkInbox } from "./useWorkInbox";
import { GmailScanCheckpoint } from "./GmailScanCheckpoint";
import { isVerifiedGmail, type GmailCheckpointPage } from "./gmail-scan-checkpoint";
import { FullInboxScanControl } from "./FullInboxScanControl";
import { applyFullScanBodies, applyFullScanPage } from "./work-full-inbox-scan";
import { bucketLabels, localDay, localTime, mailEvents, plannerMessages, readTracking, saveTracking, trackingPrefix,
  type MailFilter, type TrackedMessage, type TrackingStatus } from "./work-inbox-tracking";
import styles from "./InboxPlanner.module.css";

type DraftProps = { hasDraft: boolean; unavailable: boolean; onPrepare: (text: string, source?: GmailMessageSource) => void };
type View = "Overview" | "Agenda" | "Timeline" | "Calendar";
const pageSize = 25;
const buckets = Object.keys(bucketLabels) as TrackingStatus[];
const matches = (item: TrackedMessage, filter: MailFilter) => filter === "inbox"
  ? item.status !== "done" && item.status !== "low" : filter === "all" || item.status === filter;
const filterLabel = (filter: MailFilter) => filter === "inbox" ? "Inbox" : filter === "all" ? "All mail" : bucketLabels[filter];
const fmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
function shortDate(value: string) {
  const date = new Date(value.length === 10 ? value + "T12:00:00" : value);
  return Number.isFinite(date.getTime()) ? fmt.format(date) : "Date unavailable";
}

function briefingCoverage(pages: GmailCheckpointPage[], missingMailbox: boolean, storageError: boolean) {
  if (!pages.length && !missingMailbox) return "Connect a mailbox to see a briefing from its loaded mail.";
  const notes = ["Based on loaded mail and saved follow-ups in this view."];
  if (pages.some(page => page.loading)) notes.push("Inbox mail is loading.");
  if (missingMailbox || pages.some(page => page.error)) notes.push("Some inbox mail is unavailable.");
  if (pages.some(page => page.nextPageToken)) notes.push("Older mail is available.");
  if (pages.some(page => page.messages.some(message => !message.localPlan || message.scanTruncated))) {
    notes.push("Some messages have only a preview or partial text.");
  }
  if (storageError) notes.push("Saved tracking could not be read.");
  return notes.join(" ");
}

function MessageDetail({ item, onBack, onSave, onForget, onCalendar, ...draft }: DraftProps & {
  item: TrackedMessage; onBack: () => void; onSave: (status: TrackingStatus, date: string | null, time: string | null) => void;
  onForget: () => void; onCalendar: (day: string) => void;
}) {
  const [sourceOpen, setSourceOpen] = useState(false);
  const [status, setStatus] = useState(item.status);
  const [day, setDay] = useState(item.followUp ?? "");
  const [time, setTime] = useState(item.time ?? "");
  const [feedback, setFeedback] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const read = useRef<HTMLButtonElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  return <article className={styles.detail}>
    <button type="button" className={styles.textButton} onClick={onBack}>← Back to planner</button>
    <h3 ref={heading} tabIndex={-1}>{item.actionTitle || item.message.subject || "(No subject)"}</h3>
    {item.actionTitle && <p className={styles.muted}>From email · {item.message.subject || "(No subject)"}</p>}
    <p className={styles.muted}>{item.message.from || "Unknown sender"} · {item.mailbox.label} · {shortDate(item.message.date)}</p>
    {item.summary && item.summary !== item.message.subject && item.summary !== item.actionTitle && <p className={styles.summary}>{item.summary}</p>}
    <p className={styles.reason}>{item.saved ? "You set this tracking status." : item.reason}</p>
    {item.dateEvidence && !item.saved && <p className={styles.muted}>Date mentioned in the email · “{item.dateEvidence}”</p>}
    {sourceOpen ? <ReadMessage path={mailboxPath(item.mailbox, { id: item.message.id })} {...draft}
      onBack={() => { setSourceOpen(false); requestAnimationFrame(() => read.current?.focus()); }} />
      : <button type="button" className={styles.control} ref={read} onClick={() => setSourceOpen(true)}>Read original email</button>}
    <form className={styles.tracking} onSubmit={event => {
      event.preventDefault();
      try { onSave(status, day || null, day && time ? time : null); setFeedback("Tracking saved on this device."); }
      catch { setFeedback("Couldn’t save tracking. Check the date and allow browser storage, then try again."); }
    }}>
      <label>Tracking status<select value={status} onChange={event => { setStatus(event.target.value as TrackingStatus); setFeedback(""); }}>
        {buckets.map(bucket => <option key={bucket} value={bucket}>{bucketLabels[bucket]}</option>)}
      </select></label>
      <label>Follow-up date<input type="date" value={day} onChange={event => {
        setDay(event.target.value);
        if (!event.target.value) setTime("");
        setFeedback("");
      }} /></label>
      {day && <label>Follow-up time<input type="time" value={time} onChange={event => { setTime(event.target.value); setFeedback(""); }} /></label>}
      <button className={styles.primary} type="submit">Save tracking</button>
    </form>
    <p className={styles.muted}>Your browser saves the sender, subject, {item.actionTitle && "action text, "}status and dates.</p>
    <div className={styles.tools}>
      {item.followUp && item.status !== "done" && <button type="button" className={styles.textButton} onClick={() => onCalendar(item.followUp!)}>Show on calendar</button>}
      {item.saved && <button type="button" className={styles.textButton} onClick={() => {
        try { onForget(); onBack(); } catch { setFeedback("Couldn’t remove the saved tracking. Try again."); }
      }}>Remove saved tracking</button>}
    </div>
    <span role="status">{feedback}</span>
  </article>;
}

function loadSavedTracking(): { saved: ReturnType<typeof readTracking>; storageError: boolean } {
  if (typeof window === "undefined") return { saved: [], storageError: false };
  try { return { saved: readTracking(), storageError: false }; }
  catch { return { saved: [], storageError: true }; }
}

export function InboxPlanner({ onAccounts, openAgenda, ...draft }: DraftProps & { onAccounts: () => void; openAgenda?: boolean }) {
  const { accounts, pages, accountsError, expired, refresh, loadPage, loadHistory, pauseHistory, historyState,
    scanBodies, pauseScan, scanning, scanStatus, scanLimit, setPages, expireMailbox, getSessionSignal } = useWorkInbox();
  const [fullScanBusy, setFullScanBusy] = useState(false);
  const [{ saved, storageError }, setTracking] = useState(loadSavedTracking);
  const [accountId, setAccountId] = useState("");
  const [filter, setFilter] = useState<MailFilter>("inbox");
  const [view, setView] = useState<View>(openAgenda ? "Agenda" : "Overview");
  const [separateMessages, setSeparateMessages] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [calendarDay, setCalendarDay] = useState<string>();
  const [calendarFilter, setCalendarFilter] = useState<CalendarFilter>("Scheduled");
  const [query, setQuery] = useState("");
  const [overviewPage, setOverviewPage] = useState({ scope: "", limit: pageSize });
  const [agendaPage, setAgendaPage] = useState<{ scope: string; limits: Record<string, number> }>({ scope: "", limits: {} });
  const listHeading = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const returnedTo = useRef<HTMLButtonElement | null>(null);
  function refreshTracking() {
    setTracking(loadSavedTracking());
  }
  useEffect(() => {
    function changed(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(trackingPrefix)) refreshTracking();
    }
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  const items = useMemo(() => plannerMessages(pages, saved), [pages, saved]);
  const activeAccount = accounts?.some(a => a.accountId === accountId) ? accountId : "";
  const scoped = useMemo(() => activeAccount ? items.filter(item => item.mailbox.accountId === activeAccount) : items, [items, activeAccount]);
  const search = query.trim().toLocaleLowerCase();
  const conversations = useMemo(() => view === "Agenda" ? agendaConversations(scoped) : null, [view, scoped]);
  const grouped = !search && !separateMessages ? conversations : null;
  const displayItems = grouped?.rows ?? scoped;
  const inView = (item: TrackedMessage) => matches(item, filter) && (!search ||
    [item.message.subject, item.message.from, item.summary, item.mailbox.label].some(text => text.toLocaleLowerCase().includes(search)));
  const visible = displayItems.filter(inView);
  const current = scoped.find(item => item.key === selected);
  const scope = JSON.stringify([activeAccount, filter, search]);
  const visibleLimit = overviewPage.scope === scope ? overviewPage.limit : pageSize;
  const events = view === "Timeline" || view === "Calendar" ? mailEvents(visible) : [];
  const connected = Boolean(accounts?.length);
  const busy = pages.some(page => page.loading);
  const totals = useMemo(() => {
    const result: Record<MailFilter, number> = { inbox: 0, all: displayItems.length, reply: 0, waiting: 0, task: 0, updates: 0, low: 0, done: 0 };
    for (const item of displayItems) {
      result[item.status]++;
      if (matches(item, "inbox")) result.inbox++;
    }
    return result;
  }, [displayItems]);
  const relevantPages = pages.filter(page => !activeAccount || page.mailbox.accountId === activeAccount);
  const fullPage = relevantPages.length === 1 && isVerifiedGmail(relevantPages[0].mailbox) ? relevantPages[0] : undefined;
  const remainingToScan = relevantPages.reduce((count, page) => count +
    page.messages.filter(message => !message.localPlan && !message.scanUnavailable).length, 0);
  function choose(key: string, opener?: HTMLButtonElement) {
    returnedTo.current = opener ?? (document.activeElement instanceof HTMLButtonElement ? document.activeElement : null);
    setSelected(key);
  }
  function back() {
    const eventKind = returnedTo.current?.dataset.event;
    setSelected(undefined);
    requestAnimationFrame(() => {
      const buttons = content.current?.querySelectorAll<HTMLButtonElement>("button[data-message-key]");
      const target = Array.from(buttons ?? []).find(button => button.dataset.messageKey === selected && button.dataset.event === eventKind);
      (target ?? listHeading.current)?.focus();
    });
  }
  return <section className={styles.planner} aria-labelledby="work-inbox-title">
    <div className={styles.header}>
      <div><h2 id="work-inbox-title">Inbox planner</h2>
        <p className={styles.muted}>{connected ? accounts!.length + (accounts!.length === 1 ? " connected mailbox" : " connected mailboxes") + " · Recent inbox mail and saved follow-ups"
          : accounts && !accountsError ? "No mailboxes connected" : "Replies, tasks and follow-ups from your mail."}</p></div>
      <button type="button" className={styles.control} disabled={fullScanBusy} onClick={refresh}>Refresh inbox</button>
    </div>
    {expired.length > 0 && <p className={styles.notice} role="alert">Reconnect {expired.join(", ")} in Email accounts to see its mail.</p>}
    {accountsError ? <div className={styles.notice} role="alert">{accountsError} <button type="button" className={styles.textButton} onClick={refresh}>Try again</button></div>
      : !accounts ? <p className={styles.empty} role="status">Checking mailbox connections…</p>
      : <>
        {!connected && <div className={styles.connect}>
          <div><h3>Bring your inboxes together</h3><p className={styles.muted}>Connect a mailbox to fill your agenda, to-do list and calendar from your email.</p></div>
          <button type="button" className={styles.primary} onClick={onAccounts}>Connect a mailbox</button>
        </div>}
        <div className={styles.toolbar}>
          <div className={styles.switcher} role="group" aria-label="Planner view">{(["Overview", "Agenda", "Timeline", "Calendar"] as const).map(mode =>
            <button type="button" key={mode} aria-pressed={view === mode} onClick={() => { setView(mode); setSelected(undefined); }}>{mode}</button>)}</div>
          {connected && <label className={styles.accountSelect}>Mailbox<select value={activeAccount} disabled={fullScanBusy} onChange={event => { pauseScan(); setAccountId(event.target.value); setSelected(undefined); }}>
            <option value="">All mailboxes</option>{accounts.map(account => <option key={account.accountId} value={account.accountId}>{account.label}</option>)}
          </select></label>}
        </div>
        {connected && <GmailScanCheckpoint pages={pages} activeAccount={activeAccount} />}
        {fullPage && <FullInboxScanControl key={fullPage.mailbox.accountId} page={fullPage}
          disabled={fullPage.loading || Boolean(fullPage.error) || historyState !== "idle" || scanning}
          onBusyChange={setFullScanBusy} getSessionSignal={getSessionSignal} onExpire={expireMailbox}
          onPage={(mailbox, fetched, cursor) => setPages(current =>
            current.map(page => applyFullScanPage(page, mailbox, fetched, cursor)))}
          onBodies={(mailbox, updates) => setPages(current =>
            current.map(page => applyFullScanBodies(page, mailbox, updates)))} />}
        {connected && !fullScanBusy && <div className={styles.tools}>
          <span className={styles.muted} role="status">{relevantPages.reduce((count, page) => count + page.messages.length, 0)} inbox messages loaded</span>
          {historyState !== "idle" ? <button type="button" className={styles.control} disabled={historyState === "pausing"} onClick={pauseHistory}>
            {historyState === "pausing" ? "Finishing current pages…" : "Pause import"}
          </button> : relevantPages.some(page => page.nextPageToken && !page.error) &&
            <button type="button" className={styles.control} disabled={relevantPages.some(page => page.loading)}
              onClick={() => void loadHistory(relevantPages)}>Load all older inbox mail</button>}
          {scanning ? <button type="button" className={styles.control} onClick={pauseScan}>Pause message scan</button>
            : remainingToScan > 0 && <button type="button" className={styles.control}
              onClick={() => void scanBodies(relevantPages)}>Scan message text ({Math.min(remainingToScan, scanLimit)})</button>}
          {!scanning && remainingToScan > scanLimit && <button type="button" className={styles.control}
            onClick={() => void scanBodies(relevantPages, true)}>Scan all loaded messages ({remainingToScan})</button>}
          {scanStatus && <span className={styles.muted} role="status">{scanStatus}</span>}
        </div>}
        {relevantPages.filter(page => page.error).map(page => <div key={page.mailbox.accountId} role="alert" className={styles.notice}>
          <strong>{page.mailbox.label}</strong> · {page.error} <button type="button" className={styles.textButton} disabled={fullScanBusy || historyState !== "idle"} onClick={() => loadPage(page)}>Retry mailbox</button>
        </div>)}
        {storageError && <p className={styles.notice} role="status">Browser storage is unavailable. Saved follow-ups couldn’t be loaded.</p>}
        <div className={styles.columns} data-agenda={connected && view === "Overview" && !current}>
          <nav className={styles.filters} aria-label="Filter mail">
            {(["inbox", ...buckets, "all"] as const).map(bucket => <button key={bucket} type="button" aria-pressed={filter === bucket}
              onClick={() => { setFilter(bucket); setSelected(undefined); }}>
              <span>{filterLabel(bucket)}</span><span className={styles.count}>{totals[bucket]}</span>
            </button>)}
          </nav>
          <label className={styles.mobileFilter}>Filter mail
            <select value={filter} onChange={event => { setFilter(event.target.value as MailFilter); setSelected(undefined); }}>
              {(["inbox", ...buckets, "all"] as const).map(bucket => <option key={bucket} value={bucket}>{filterLabel(bucket)} ({totals[bucket]})</option>)}
            </select>
          </label>
          <div className={styles.content} ref={content}>
            {current ? <MessageDetail key={current.key} item={current} {...draft} onBack={back}
              onSave={(status, day, time) => { saveTracking(current, status, day, time); refreshTracking(); }}
              onForget={() => { localStorage.removeItem(trackingPrefix + current.key); refreshTracking(); }}
              onCalendar={day => {
                setCalendarDay(day); setCalendarFilter("Scheduled"); setFilter(current.status);
                setQuery(""); setSelected(undefined); setView("Calendar");
                requestAnimationFrame(() => listHeading.current?.focus());
              }} /> : <>
              <div className={styles.listHeading}><h3 ref={listHeading} tabIndex={-1}>{view === "Overview" ? filterLabel(filter) : view}</h3>
                {connected && <input type="search" aria-label="Search loaded mail" placeholder="Search loaded mail" value={query} onChange={event => setQuery(event.target.value)} />}</div>
              {connected && filter === "inbox" && <p className={styles.muted}>{activeAccount ? "In this mailbox" : "Across your inboxes"} · {totals.reply} to reply to · {totals.waiting} waiting · {totals.task} to do</p>}
              {conversations && !search && (separateMessages || conversations.rows.length < scoped.length) &&
                <div className={styles.tools}>
                  <button type="button" className={styles.control} onClick={() => setSeparateMessages(value => !value)}>
                    {separateMessages ? "Group conversations" : "Show messages separately"}
                  </button>
                  {grouped && <span className={styles.muted}>
                    {scoped.length - grouped.rows.length} earlier requests grouped
                    {grouped.settled > 0 && " · " + grouped.settled + " with a later resolution"}.
                    {" "}Saved actions and separate dates stay visible.
                  </span>}
                </div>}
              {view === "Agenda" ? <InboxAgenda items={visible} onSelect={choose} earlier={grouped?.earlier} filter={filter}
                  briefingItems={conversations && !grouped ? conversations.rows.filter(inView) : visible}
                  coverage={briefingCoverage(relevantPages, !activeAccount && expired.length > 0, storageError)}
                  limits={agendaPage.scope === scope ? agendaPage.limits : {}} pageSize={pageSize}
                  onMore={(group, limit) => setAgendaPage(previous => ({
                    scope, limits: { ...(previous.scope === scope ? previous.limits : {}), [group]: limit },
                  }))} />
                : view === "Calendar" ? <InboxCalendar day={calendarDay ?? localDay(new Date())} setDay={setCalendarDay}
                    filter={calendarFilter} setFilter={setCalendarFilter} events={events} onSelect={choose} />
                : view === "Timeline" ? <InboxTimeline events={events} onSelect={choose} />
                : visible.length > 0 ? <ul className={styles.messages}>{visible.slice(0, visibleLimit).map(item => <li key={item.key}>
                  <button type="button" data-message-key={item.key} aria-label={item.actionTitle || item.message.subject || "(No subject)"} onClick={() => choose(item.key)}>
                    <span className={styles.mailMeta}>{item.message.from || "Unknown sender"} · {item.mailbox.label}</span>
                    <strong>{item.actionTitle || item.message.subject || "(No subject)"}</strong>
                    {item.actionTitle ? <span className={styles.excerpt}>From email · {item.message.subject || "(No subject)"}</span>
                      : item.summary !== item.message.subject && item.summary && <span className={styles.excerpt}>{item.summary}</span>}
                    <span className={styles.mailFooter}><span className={styles.status} data-action={["waiting","task","reply"].includes(item.status)}>{bucketLabels[item.status]}</span>
                      {item.followUp && item.status !== "done" && <span>{item.saved ? "Follow-up" : "Date in email"} · {shortDate(item.followUp)}{item.time && " · " + item.time}</span>}
                      <time dateTime={item.message.date || undefined}>{shortDate(item.message.date)}</time></span>
                  </button></li>)}</ul>
                  : <p className={styles.empty}>{busy ? "Reading recent mail…" : search ? "No matching mail. Try another sender or subject." : "No messages in this view."}</p>}
              {busy && <span className={styles.muted} role="status">Loading inbox messages…</span>}
              {view === "Overview" && visible.length > visibleLimit && <button className={styles.control} type="button" onClick={() => {
                setOverviewPage({ scope, limit: visibleLimit + pageSize });
                requestAnimationFrame(() => content.current?.querySelectorAll<HTMLButtonElement>("button[data-message-key]")[visibleLimit]?.focus());
              }}>Show more {visible.some(item => item.actionTitle) ? "items" : "emails"} ({visibleLimit} of {visible.length})</button>}
              {relevantPages.filter(page => page.nextPageToken && !page.error).map(page =>
                <button key={page.mailbox.accountId} type="button" className={styles.control} disabled={fullScanBusy || page.loading || historyState !== "idle"} onClick={() => loadPage(page)}>Load older mail · {page.mailbox.label}</button>)}
            </>}
          </div>
          {connected && view === "Overview" && !current && <DatesToWatch items={visible} onOpen={item => {
            if (item.followUp) setCalendarDay(item.followUp);
            setCalendarFilter("Scheduled");
            setView("Calendar");
            requestAnimationFrame(() => listHeading.current?.focus());
          }} />}
        </div>
      </>}
  </section>;
}

function DatesToWatch({ items, onOpen }: { items: TrackedMessage[]; onOpen: (item: TrackedMessage) => void }) {
  const dated = items.filter(item => item.followUp !== null && item.status !== "done");
  const now = useAgendaClock();
  const today = localDay(now);
  const time = localTime(now);
  const sorted = dated.sort((a, b) => a.followUp!.localeCompare(b.followUp!) || (a.time ?? "24:00").localeCompare(b.time ?? "24:00"));
  const overdue = sorted.filter(item => pastAgendaDate(item, today, time)).reverse();
  const upcoming = sorted.filter(item => !pastAgendaDate(item, today, time));
  return <aside className={styles.watch} aria-label="Dates to watch">
    <h3>Dates to watch</h3>
    {[{ title: "Past dates", rows: overdue }, { title: "Coming up", rows: upcoming }].filter(group => group.rows.length > 0).map(group =>
      <section key={group.title}><h4>{group.title}</h4><ul>{group.rows.slice(0, 3).map(item => <li key={item.key}>
        <button type="button" onClick={() => onOpen(item)} aria-label={"Show on calendar: " + (item.actionTitle || item.message.subject)}>
          <time dateTime={item.followUp!}>{shortDate(item.followUp!)}{item.time && " · " + item.time}</time>
          <strong>{item.actionTitle || item.message.subject || "(No subject)"}</strong>
          <span>{item.saved ? "Saved follow-up" : "Date in email"}</span>
        </button></li>)}</ul></section>)}
    {!dated.length && <p className={styles.muted}>Follow-up dates you save and dates mentioned in mail will appear here.</p>}
  </aside>;
}
