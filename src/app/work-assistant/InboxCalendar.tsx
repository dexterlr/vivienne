"use client";

import { useId, useRef, type KeyboardEvent } from "react";
import { localDay, type MailEvent } from "./work-inbox-tracking";
import styles from "./InboxPlanner.module.css";

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const dateAtNoon = (day: string) => new Date(day + "T12:00:00");

function EventList({ events, onSelect }: { events: MailEvent[]; onSelect: (key: string) => void }) {
  return <ul className={styles.agenda}>{events.map(({ item, type, day, time }) =>
    <li key={item.key + type}>
      <span className={styles.eventKind}>{type}</span>
      {time ? <time dateTime={day + "T" + time}>{time}</time> :
        type !== "Received" && <span className={styles.muted}>Time unspecified</span>}
      <button type="button" data-message-key={item.key} data-event={type} onClick={() => onSelect(item.key)}>{(type !== "Received" && item.actionTitle) || item.message.subject || "(No subject)"}</button>
      <span className={styles.muted}>{item.mailbox.label}{type !== "Received" && item.actionTitle && " · " + (item.message.subject || "(No subject)")}</span>
    </li>)}</ul>;
}

export function InboxTimeline({ events, onSelect }: { events: MailEvent[]; onSelect: (key: string) => void }) {
  const dates = new Map<string, MailEvent[]>();
  for (const event of events) {
    const day = dates.get(event.day);
    if (day) day.push(event);
    else dates.set(event.day, [event]);
  }
  return <section aria-label="Email timeline" className={styles.timeline}>
    {events.length === 0 && <p className={styles.empty}>No activity matches this view.</p>}
    {[...dates].map(([day, list]) => <section key={day}>
      <h4>{day ? dayFormat.format(dateAtNoon(day)) : "Date unavailable"}</h4>
      <EventList events={list.toSorted((a, b) => (b.time ?? "").localeCompare(a.time ?? ""))} onSelect={onSelect} />
    </section>)}
  </section>;
}

export type CalendarFilter = "Scheduled" | "Received" | "All activity";

export function InboxCalendar({ events, day, setDay, filter, setFilter, onSelect }: {
  events: MailEvent[]; day: string; setDay: (day: string) => void;
  filter: CalendarFilter; setFilter: (filter: CalendarFilter) => void; onSelect: (key: string) => void;
}) {
  const today = localDay(new Date());
  const calendar = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const selected = dateAtNoon(day);
  const first = new Date(selected.getFullYear(), selected.getMonth(), 1, 12);
  const monthDays = new Date(selected.getFullYear(), selected.getMonth() + 1, 0).getDate();
  const blanks = (first.getDay() + 6) % 7;
  const byDay = new Map<string, MailEvent[]>();
  for (const event of events) {
    if (filter === "Scheduled" && event.type === "Received") continue;
    if (filter === "Received" && event.type !== "Received") continue;
    const existing = byDay.get(event.day);
    if (existing) existing.push(event);
    else byDay.set(event.day, [event]);
  }
  const dailyEvents = (byDay.get(day) ?? []).toSorted((a, b) => (a.time ?? "24:00").localeCompare(b.time ?? "24:00"));
  const scheduled = dailyEvents.filter(entry => entry.type !== "Received");
  const received = dailyEvents.filter(entry => entry.type === "Received");
  function changeMonth(delta: number) {
    setDay(localDay(new Date(first.getFullYear(), first.getMonth() + delta, 1, 12)));
  }
  function move(event: KeyboardEvent<HTMLButtonElement>) {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!(event.key in offsets)) return;
    event.preventDefault();
    const next = new Date(selected);
    next.setDate(next.getDate() + offsets[event.key]);
    const value = localDay(next);
    setDay(value);
    requestAnimationFrame(() => calendar.current?.querySelector<HTMLButtonElement>('[data-day="' + value + '"]')?.focus());
  }
  return <section className={styles.calendar} aria-label="Mail calendar">
    <div className={styles.switcher} role="group" aria-label="Calendar items">
      {(["Scheduled", "Received", "All activity"] as const).map(choice => <button type="button" key={choice}
        aria-pressed={filter === choice} onClick={() => setFilter(choice)}>
        {choice !== "All activity" && <span aria-hidden="true">{choice === "Scheduled" ? "◆ " : "○ "}</span>}{choice}
      </button>)}
    </div>
    <div className={styles.monthBar}>
      <h4 id={labelId} aria-live="polite">{monthFormat.format(first)}</h4>
      <button type="button" className={styles.control} onClick={() => setDay(today)}>Today</button>
      <button type="button" className={styles.square} aria-label="Previous month" onClick={() => changeMonth(-1)}>‹</button>
      <button type="button" className={styles.square} aria-label="Next month" onClick={() => changeMonth(1)}>›</button>
    </div>
    <div ref={calendar} className={styles.month} role="group" aria-labelledby={labelId}>
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(label => <span className={styles.weekday} key={label}>{label}</span>)}
      {Array.from({ length: blanks }, (_, pos) => <span aria-hidden="true" key={"pad" + pos} />)}
      {Array.from({ length: monthDays }, (_, i) => {
        const date = new Date(first.getFullYear(), first.getMonth(), i + 1, 12);
        const value = localDay(date);
        const items = byDay.get(value) ?? [];
        const receiptCount = items.filter(item => item.type === "Received").length;
        const scheduledCount = items.length - receiptCount;
        return <button type="button" key={value} data-day={value}
          aria-label={dayFormat.format(date) + ", " + [filter !== "Received" && scheduledCount + " scheduled",
            filter !== "Scheduled" && receiptCount + " received"].filter(Boolean).join(", ")}
          aria-pressed={day === value} aria-current={today === value ? "date" : undefined}
          tabIndex={day === value ? 0 : -1} onClick={() => setDay(value)} onKeyDown={move}>
          {i + 1}{items.length > 0 && <small aria-hidden="true">{scheduledCount > 0 && "◆"}{receiptCount > 0 && "○"}</small>}
        </button>;
      })}
    </div>
    <h4>{dayFormat.format(selected)}</h4>
    {scheduled.length > 0 && <section aria-label="Scheduled work for selected date">
      <h5>Scheduled work</h5>
      <EventList events={scheduled} onSelect={onSelect} />
    </section>}
    {received.length > 0 && <section aria-label="Email received on selected date">
      <h5>Email received</h5>
      <EventList events={received} onSelect={onSelect} />
    </section>}
    {dailyEvents.length === 0 && <p className={styles.muted}>{filter === "Scheduled"
      ? "No deadlines, events or follow-ups on this date in the current view."
      : filter === "Received" ? "No email received on this date in the current view."
      : "No mail or scheduled work on this date in the current view."}</p>}
  </section>;
}
