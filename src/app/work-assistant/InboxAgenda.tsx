"use client";

import { useEffect, useState } from "react";
import { bucketLabels, localDay, type TrackedMessage, type MailFilter } from "./work-inbox-tracking";
import { agendaGroups, dailyPriorities, type GroupName } from "./work-agenda";
import styles from "./InboxPlanner.module.css";

const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

export function useAgendaClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function ReceivedAt({ value }: { value: string }) {
  const received = new Date(value.length === 10 ? value + "T12:00:00" : value);
  return Number.isFinite(received.getTime()) ? <> · Received <time dateTime={value}>{dateFormat.format(received)}</time></> : null;
}

function DailyBriefing({ priorities, now, coverage, onSelect }: {
  priorities: ReturnType<typeof dailyPriorities>; now: Date; coverage: string; onSelect: (key: string, opener: HTMLButtonElement) => void;
}) {
  const { rows, total } = priorities;
  return <section className={styles.briefing} aria-labelledby="work-daily-briefing">
    <div className={styles.briefingHeader}>
      <h4 id="work-daily-briefing">Daily briefing</h4>
      <time dateTime={localDay(now)}>{dateFormat.format(now)}</time>
    </div>
    <p className={styles.muted}>{total > rows.length && `Top ${rows.length} of ${total} priorities. `}{coverage}</p>
    {rows.length ? <ol className={styles.briefingList}>{rows.map(({ item, label }, index) => {
      const title = item.actionTitle || item.message.subject || "(No subject)";
      const sender = item.message.from || "Unknown sender";
      const id = "work-briefing-" + index;
      return <li key={item.key}>
        <button type="button" className={styles.briefingRow} data-message-key={item.key} data-event="briefing"
          aria-label={`Open ${title} from ${sender} in ${item.mailbox.label}`} aria-describedby={`${id}-rank ${id}-reason`}
          onClick={event => onSelect(item.key, event.currentTarget)}>
          <span className={styles.briefingRank} id={id + "-rank"}>{label}</span>
          <strong>{title}</strong>
          <span className={styles.briefingMeta}>{sender} · {item.mailbox.label}</span>
          <span className={styles.briefingWhy} id={id + "-reason"}>{item.followUp ? <>
            {label !== bucketLabels[item.status] && item.status !== "updates" && bucketLabels[item.status] + " · "}
            {item.saved ? "Your follow-up" : "Date in email"} · <time dateTime={item.followUp + (item.time ? "T" + item.time : "")}>
              {dateFormat.format(new Date(item.followUp + "T12:00:00"))}{item.time && " · " + item.time}
            </time>{!item.saved && item.dateEvidence && <> · “{item.dateEvidence}”</>}
          </> : item.saved ? "You marked this message for " + (item.status === "reply" ? "a reply." : "action.") : item.reason}</span>
        </button>
      </li>;
    })}</ol> : <p>No open priorities match this view in the loaded mail.</p>}
  </section>;
}

export function InboxAgenda({ items, briefingItems, coverage, onSelect, earlier, filter = "inbox", limits, pageSize, onMore }: {
  items: TrackedMessage[]; briefingItems: TrackedMessage[]; coverage: string;
  onSelect: (key: string, opener: HTMLButtonElement) => void; earlier?: ReadonlyMap<string, number>; filter?: MailFilter;
  limits: Readonly<Record<string, number>>; pageSize: number; onMore: (group: GroupName, limit: number) => void;
}) {
  const now = useAgendaClock();
  const groups = agendaGroups(items, now, filter);
  const priorities = dailyPriorities(briefingItems === items ? groups : agendaGroups(briefingItems, now, filter), now);
  const nonempty = [...groups].filter(([, rows]) => rows.length > 0);
  return <><DailyBriefing priorities={priorities} now={now} coverage={coverage} onSelect={onSelect} />
    <section aria-label="Email agenda" className={styles.dayPlan}>
    {nonempty.length === 0 && <p className={styles.empty}>No scheduled dates or open actions match this view.</p>}
    {nonempty.map(([group, rows]) => {
      const limit = limits[group] ?? pageSize;
      return <section key={group} className={styles.agendaGroup} aria-label={group}>
        <h4>{group} <span>{rows.length}</span></h4>
        {group === "Overdue" && rows.some(item => !item.saved) &&
          <p className={styles.muted}>Check the original requests. Replies sent outside this inbox can change what’s still due.</p>}
        <ul>{rows.slice(0, limit).map(item => <li key={item.key}>
          {item.followUp && <time className={styles.agendaWhen} dateTime={item.followUp + (item.time ? "T" + item.time : "")}>
            <strong>{item.time ?? "Time unspecified"}</strong>
            <span>{dateFormat.format(new Date(item.followUp + "T12:00:00"))}</span>
          </time>}
          <div className={styles.agendaSource}>
            <button className={styles.agendaSubject} data-message-key={item.key} data-event="agenda" type="button" onClick={event => onSelect(item.key, event.currentTarget)}>
              {item.actionTitle || item.message.subject || "(No subject)"}
            </button>
            {!item.actionTitle && item.summary && item.summary !== item.message.subject &&
              <span className={styles.excerpt}>{item.summary}</span>}
            <span>{bucketLabels[item.status]}{item.followUp && (item.saved ? " · Follow-up" : " · Date in email")} · {item.mailbox.label}{item.actionTitle && " · " + (item.message.subject || "(No subject)")}</span>
            <span>{item.message.from || "Unknown sender"}{!item.followUp && <ReceivedAt value={item.message.date} />}</span>
            {earlier?.has(item.key) && <span className={styles.threadCount}>
              {earlier.get(item.key)} earlier {earlier.get(item.key) === 1 ? "request" : "requests"} grouped
            </span>}
          </div>
        </li>)}</ul>
        {rows.length > limit && <button type="button" className={styles.control} onClick={event => {
          const section = event.currentTarget.closest("section");
          onMore(group, limit + pageSize);
          requestAnimationFrame(() => section?.querySelectorAll<HTMLButtonElement>("button[data-message-key]")[limit]?.focus());
        }}>Show more {group.toLowerCase()} ({limit} of {rows.length})</button>}
      </section>;
    })}
  </section></>;
}
