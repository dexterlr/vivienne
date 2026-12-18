import Link from "@/LocalLink";
import { codingTrialLinks } from "../../jarvis-chat/jarvis-coding-trial";
import type { HomeAttentionItem } from "../home-resume";
import styles from "./HomeResumePanel.module.css";

const nextAction = {
  proposed: { status: "Awaiting approval", label: "Review exact change", route: "review", tone: "action" },
  approved: { status: "Approved", label: "Open approved change", route: "review", tone: "action" },
  applying: { status: "Apply pending", label: "Open pending change", route: "review", tone: "action" },
  applied: { status: "Ready to check", label: "Run file check", route: "validation", tone: "action" },
  failed: { status: "Check failed", label: "Open failed result", route: "validation", tone: "danger" },
  blocked: { status: "Check blocked", label: "Open blocked result", route: "validation", tone: "action" },
} as const;

export function HomeAttentionPanel({ items }: { items: readonly HomeAttentionItem[] | null }) {
  return (
    <section id="needs-your-attention" className={`${styles.panel} ${styles.attention}`} aria-labelledby="home-attention-title">
      <h3 id="home-attention-title">Needs your attention</h3>
      {items === null ? (
        <form className={styles.attentionError} action="/">
          <p className={styles.empty}>Couldn’t load changes and checks.</p>
          <button className={styles.reload} type="submit">Reload Home</button>
        </form>
      ) : items.length === 0 ? (
        <p className={styles.empty}>No changes or checks need your attention.</p>
      ) : (
        <>
          <ul className={`${styles.groups} ${styles.attentionList}`} role="list">
            {items.map(({ conversationId, proposalId, filePath, conversationTitle, kind }) => {
              const { label, route, status, tone } = nextAction[kind];
              const links = codingTrialLinks({ conversationId, turnId: proposalId });
              const fileId = `home-attention-file-${proposalId}`;
              return (
                <li key={proposalId} className={styles.attentionItem} data-tone={tone}>
                  <div className={styles.attentionCopy}>
                    <span className={styles.attentionStatus}>{status}</span>
                    <strong id={fileId}>{conversationTitle}</strong>
                    <p className={styles.detail}>{filePath}</p>
                  </div>
                  <Link href={links[route]} prefetch={false} className={styles.attentionAction} aria-describedby={fileId}>
                    {label}<span aria-hidden="true">→</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
