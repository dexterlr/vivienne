import Link from "@/LocalLink";
import type { ProductionSummary, ProductionStatus, SocialStudioCollection } from "@/lib/codexforge/social-studio/production-types";
import { platformLabel, productionHref } from "./studio-client";
import styles from "./SocialStudio.module.css";

export const statusLabels: Record<ProductionStatus, string> = {
  planned: "Draft", in_production: "In production", ready_to_review: "Clip ready",
  scheduled_locally: "Planned locally", manually_posted: "Posted manually",
};

function workTitle(work: ProductionSummary) {
  return work.title.trim() || work.characterName.trim() || "Untitled brief";
}
function WorkLink({ work, calendar = false }: { work: ProductionSummary; calendar?: boolean }) {
  return <Link className={styles.workLink} href={productionHref(work.id)} prefetch={false}>
    <strong>{workTitle(work)}</strong>
    <span className={styles.meta}>
      {calendar && work.plannedAt && <><time dateTime={work.plannedAt}>{new Date(work.plannedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time>{" · "}</>}
      {work.scheduleNeedsReview ? "Schedule needs review" : statusLabels[work.status]}
      {work.platform !== "unspecified" && " · " + platformLabel(work.platform)}
      {!calendar && work.characterName && " · " + work.characterName}
    </span>
  </Link>;
}

export function StudioLibrary({ collection }: { collection: SocialStudioCollection }) {
  const { productions, clips } = collection;
  const groups = new Map<string, ProductionSummary[]>();
  for (const p of productions.filter(item => item.plannedAt && item.status !== "manually_posted")
    .sort((a,b) => a.plannedAt!.localeCompare(b.plannedAt!))) {
    const date = new Date(p.plannedAt!).toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" });
    groups.set(date, [...(groups.get(date) ?? []), p]);
  }
  const unlinked = clips.filter(clip => !productions.some(p => p.clipId === clip.clipId));
  return <>
    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="your-work">
        <h2 id="your-work">Your work</h2>
        {productions.length ? <ul className={styles.list}>{productions.map(work =>
          <li key={work.id}><WorkLink work={work} /></li>)}</ul> :
          <p className={styles.note}>Your saved briefs will appear here. Choose a starting point above.</p>}
      </section>
      <section className={styles.panel} aria-labelledby="calendar">
        <h2 id="calendar">Calendar</h2>
        {groups.size ? <>
          <p className={styles.meta}>Planned posts in your local time. Publish on the platform yourself.</p>
          {Array.from(groups, ([day, entries]) => <div key={day}><h3>{day}</h3>
            <ul className={styles.list}>{entries.map(work => <li key={work.id}><WorkLink work={work} calendar /></li>)}</ul>
          </div>)}
        </> : <p className={styles.note}>Add a planned time to a post to see it here.</p>}
      </section>
    </div>
    {unlinked.length > 0 && <section className={styles.panel} aria-labelledby="saved-exports">
      <h2 id="saved-exports">Start from a saved clip</h2>
      <ul className={styles.list}>{unlinked.map(c => <li className={styles.row} key={c.clipId}>
        <div><strong>{c.title}</strong><p className={styles.meta}>{c.projectId} · {c.renderId}</p></div>
        <div className={styles.actions}>
          <Link className={styles.textLink} href={"/clips/" + c.clipId} prefetch={false}>Preview clip<span className="sr-only"> {c.title}</span></Link>
          <Link className={styles.secondary} href={"/social-studio?clip=" + c.clipId} prefetch={false}>Use clip<span className="sr-only"> {c.title}</span></Link>
        </div>
      </li>)}</ul>
    </section>}
  </>;
}
