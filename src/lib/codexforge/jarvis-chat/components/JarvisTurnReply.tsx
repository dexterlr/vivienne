import Link from "@/LocalLink";
import type { JarvisChatTurn } from "../jarvis-chat-types";
import { codingTrialLinks } from "../jarvis-coding-trial";
import { SavedNewsBriefReply } from "./SavedNewsBriefReply";
import { WorkReplyText } from "./WorkReplyText";
import styles from "./JarvisChatPanel.module.css";

export function JarvisTurnReply({ turn, conversationId }: { turn: JarvisChatTurn; conversationId: string }) {
  const text = turn.assistantMessage?.text;
  if (!text) return null;
  if (turn.newsBriefId) return <SavedNewsBriefReply text={text} briefId={turn.newsBriefId} />;
  if (!turn.codingProposalId) return <WorkReplyText text={text} />;
  const links = codingTrialLinks({ conversationId, turnId: turn.turnId });
  const summary = text.slice(0, -(links.review.length + links.validation.length + 2));
  return <>
    <p>{summary}</p>
    <div className={styles.messageActions}>
      <Link className={styles.messageAction} prefetch={false} href={links.review}>Open Patch Review</Link>
      <Link className={styles.messageAction} prefetch={false} href={links.validation}>Open Validation</Link>
    </div>
  </>;
}
