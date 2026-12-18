import Link from "@/LocalLink";
import { codingTrialLinks } from "../../jarvis-chat/jarvis-coding-trial";
import type { HomeResumeWork } from "../home-resume";
import styles from "./HomeResumePanel.module.css";

const reviewStatus = {
  proposed: "Awaiting approval",
  approved: "Ready to apply",
  applying: "Apply pending",
  applied: "Ready to check",
} as const;

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London",
});

type ResumeLink = {
  href: string;
  title: string;
  status?: string;
  tone?: "action" | "success" | "danger";
  date?: string;
};

function ResumeGroup({ id, heading, items, emptyMessage }: {
  id: string;
  heading: string;
  items: readonly ResumeLink[] | null;
  emptyMessage: string;
}) {
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id}>{heading}</h3>
      {items === null ? <p className={styles.empty}>Couldn’t load this list.</p> : items.length === 0 ? (
        <p className={styles.empty}>{emptyMessage}</p>
      ) : (
        <ul className={styles.list} role="list">
          {items.map(({ href, title, status, tone, date }) => (
            <li key={href}>
              <Link className={styles.item} href={href} prefetch={false}>
                <span className={styles.itemCopy}>
                  <strong>{title}</strong>
                  <span className={styles.detail}>
                    {status && <span className={styles.status} data-tone={tone}>{status}</span>}{status && date ? " · " : null}
                    {date && <time dateTime={date}>{dateFormat.format(new Date(date))}</time>}
                  </span>
                </span>
                <span className={styles.arrow} aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function HomeResumePanel({ work }: { work: HomeResumeWork }) {
  const { pendingReviews, recentChats, savedChecks } = work;
  const chats = recentChats?.map(({ conversationId, title, updatedAt }) => ({
    href: `/jarvis?conversation=${conversationId}`, title, date: updatedAt,
  })) ?? null;
  const reviews = pendingReviews?.map(({ conversationId, proposalId, filePath, stage }) => {
    const links = codingTrialLinks({ conversationId, turnId: proposalId });
    return {
      href: stage === "applied" ? links.validation : links.review,
      title: filePath,
      status: reviewStatus[stage],
      tone: "action" as const,
    };
  }) ?? null;
  const checks = savedChecks?.map(({ conversationId, proposalId, filePath, checkedAt, passed, ran }) => ({
    href: codingTrialLinks({ conversationId, turnId: proposalId }).validation,
    title: filePath,
    status: passed ? "Passed" : ran ? "Failed" : "Check blocked",
    tone: passed ? "success" as const : ran ? "danger" as const : "action" as const,
    date: checkedAt,
  })) ?? null;

  return (
    <section id="resume-work" className={styles.panel} aria-labelledby="resume-work-heading" tabIndex={-1}>
      <h2 id="resume-work-heading">Resume work</h2>
      <ResumeGroup id="home-recent-chats" heading="Recent chats" items={chats} emptyMessage="No saved chats yet." />
      <details className={styles.history}>
        <summary>Find a review or saved check</summary>
        <div className={styles.groups}>
          <ResumeGroup id="home-pending-reviews" heading="Pending reviews" items={reviews} emptyMessage="No changes waiting for review or a check." />
          <ResumeGroup id="home-saved-checks" heading="Saved checks" items={checks} emptyMessage="No file checks saved yet." />
        </div>
      </details>
      {(chats === null || reviews === null || checks === null) && (
        <form action="/">
          <button className={styles.reload} type="submit">Reload Home</button>
        </form>
      )}
    </section>
  );
}
