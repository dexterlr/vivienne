import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import type { HomeAttentionItem } from "../home-resume";
import type { HomeToday } from "../home-today";
import { HomeTodayPanelSuggestions } from "./HomeTodayPanelSuggestions";
import { HomeAttentionPanel } from "./HomeAttentionPanel";
import { BriefingAgenda, BriefingFreshness } from "./HomeBriefing";
import styles from "./HomeTodayPanel.module.css";

function TodayList({ items }: { items: HomeToday["due"] }) {
  return (
    <ul className={styles.list} role="list">
      {items.map(item => (
        <li key={item.href}>
          <Link href={item.href} prefetch={false}>
            <span><strong>{item.title}</strong><small>{item.detail}</small></span>
            <span aria-hidden="true">→</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function TodayGroup({ id, title, items, empty }: { id: string; title: string; items: HomeToday["due"]; empty: string }) {
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {items.length ? <TodayList items={items.slice(0, 3)} /> : <p>{empty}</p>}
      {items.length > 3 && (
        <details>
          <summary>Show {items.length - 3} more</summary>
          <TodayList items={items.slice(3)} />
        </details>
      )}
    </section>
  );
}

function BriefingApprovals({ approvals }: { approvals: HomeToday["approvals"] }) {
  if (!approvals) return <p className={styles.approvals}>Pending approvals unavailable.</p>;
  if (!approvals.count && !approvals.partial) return <p className={styles.approvals}>No proposals awaiting approval.</p>;
  return <>
    {approvals.count > 0 && <details className={styles.approvals}>
      <summary>{approvals.count} {approvals.count === 1 ? "proposal awaits" : "proposals await"} your approval</summary>
      <TodayList items={approvals.links} />
      {approvals.count > approvals.links.length && <LocalAnchor href="/patch-preview-workbench">See all pending reviews</LocalAnchor>}
    </details>}
    {approvals.partial && <p className={styles.notice}>Approval list incomplete. A linked proposal record is missing.</p>}
  </>;
}

export function HomeTodayPanel({ today, attention }: { today?: HomeToday; attention: readonly HomeAttentionItem[] | null }) {
  const missing = today?.missing ?? { notes: true, social: true, websites: true };
  const directorUnavailable = today?.missing.director !== false;
  const unavailable = [missing.notes && "saved note actions", missing.social && "Social Studio", missing.websites && "Website Creator",
    directorUnavailable && "Creative Director"].filter(Boolean);
  return (
    <section className={styles.panel} aria-labelledby="home-today-title">
      <header><h2 id="home-today-title">Today</h2>{today && <span>{today.dayLabel}</span>}</header>
      <section id="morning-briefing" aria-labelledby="home-briefing-title" className={styles.briefing}>
        <header className={styles.briefingHeader}><h3 id="home-briefing-title">Morning briefing</h3>
          <BriefingFreshness checkedAt={today?.checkedAt} />
        </header>
        {unavailable.length > 0 && <p className={styles.notice}>Couldn’t load all records from {unavailable.join(", ")}.</p>}
        {today && <HomeTodayPanelSuggestions items={today.suggestions} day={today.day}
          partial={unavailable.length > 0 || attention === null || Boolean(today.approvals?.partial)} />}
        <div className={styles.columns}>
          <TodayGroup id="home-due-title" title="Due and overdue" items={today?.due ?? []}
            empty={missing.notes || missing.social ? "No due items to show from the available records." : "No saved note actions or posts due today or earlier."} />
          <BriefingAgenda />
        </div>
        <BriefingApprovals approvals={today?.approvals} />
      </section>
      <div className={styles.columns}>
        <TodayGroup id="home-projects-title" title="Unfinished projects" items={today?.projects ?? []}
          empty={missing.social || missing.websites || directorUnavailable ? "No projects to show from the available records." : "No other unfinished projects or creative plans."} />
      </div>
      <HomeAttentionPanel items={today?.approvals?.partial && !attention?.length ? null : attention} />
    </section>
  );
}
