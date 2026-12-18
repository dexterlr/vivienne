import Link from "@/LocalLink";
import { codingTrialLinks } from "../../jarvis-chat/jarvis-coding-trial";
import type { HomeResumeWork } from "../home-resume";
import home from "./HomeResumePanel.module.css";
import styles from "./SavedProposalList.module.css";

export const startJarvisProposal = { label: "Start a proposal in Vivienne", href: "/jarvis?new=1" } as const;

const sections = {
  review: {
    id: "pending-reviews", title: "Pending reviews", href: "/patch-preview-workbench",
    empty: "No pending reviews. In a Vivienne chat with a saved message, select Choose a project file to propose a change.",
    unavailable: "Couldn’t load pending reviews.",
  },
  ready: {
    id: "ready-to-check", title: "Ready to check", href: "/validation",
    empty: "No applied changes are waiting for a check.",
    unavailable: "Couldn’t load changes ready to check.",
  },
  saved: {
    id: "saved-checks", title: "Saved checks", href: "/validation",
    empty: "No saved checks yet.",
    unavailable: "Couldn’t load saved checks.",
  },
} as const;

const pendingActions = {
  proposed: ["Awaiting approval", "Review exact change"],
  approved: ["Ready to apply", "Open approved change"],
  applying: ["Apply pending", "Open pending change"],
  applied: ["Ready to check", "Open file check"],
} as const;

const checkDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London",
});

export function SavedProposalList({ kind, items }:
  | { kind: "review" | "ready"; items: HomeResumeWork["pendingReviews"] }
  | { kind: "saved"; items: HomeResumeWork["savedChecks"] }
) {
  const section = sections[kind];
  const headingId = `${section.id}-title`;

  return (
    <section id={section.id} aria-labelledby={headingId} className={home.panel} tabIndex={-1}>
      <h2 id={headingId}>{section.title}</h2>
      {items === null ? (
        <form action={section.href} className={styles.recovery}>
          <p className={home.empty}>{section.unavailable}</p>
          <button type="submit" className={home.reload} aria-describedby={headingId}>Try again</button>
        </form>
      ) : items.length === 0 ? (
        <p className={home.empty}>{section.empty}</p>
      ) : (
        <ul className={styles.list} role="list">
          {items.map(item => {
            const links = codingTrialLinks({ conversationId: item.conversationId, turnId: item.proposalId });
            const href = kind === "review" ? links.review : links.validation;
            const [status, action] = "stage" in item ? pendingActions[item.stage] : [
              item.passed ? "Passed" : item.ran ? "Failed" : "Check blocked", "Open saved result",
            ];
            const tone = "stage" in item ? "action" : item.passed ? "success" : item.ran ? "danger" : "action";
            return (
              <li key={href}>
                <Link className={`${home.item} ${styles.row}`} href={href} prefetch={false}>
                  <span className={home.itemCopy}>
                    <strong>{item.filePath}</strong>
                    <span className={home.detail}>From chat “{item.conversationTitle}”</span>
                    <span className={home.detail}>
                      <span className={home.status} data-tone={tone}>{status}</span>
                      {"checkedAt" in item && <> · <time dateTime={item.checkedAt}>{checkDate.format(new Date(item.checkedAt))}</time></>}
                    </span>
                  </span>
                  <span className={styles.action}>{action}<span aria-hidden="true"> →</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
