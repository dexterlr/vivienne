import { findSimilarWork, requestsDecisionComparison, type SimilarWorkReminder } from "../../brain/learning/similar-work";
import type { ProjectMemoryEntry } from "../../brain/learning/project-learning";
import type { JarvisChatConversation } from "../jarvis-chat-types";
import styles from "./JarvisChatPanel.module.css";

function reminderKey({ decision, repair }: SimilarWorkReminder) {
  return repair ? JSON.stringify(repair.outcomes.map(step => step.entry.id)) : decision.id;
}

export function remindersForJarvisTurns(conversation: JarvisChatConversation | null, entries: readonly ProjectMemoryEntry[]) {
  const reminders = new Map<string, SimilarWorkReminder[]>();
  if (!conversation || !entries.length) return reminders;
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const shown = new Set<string>();
  for (const turn of conversation.turns) {
    const at = turn.userMessage.createdAt;
    // Replay the decision versions that were current when this turn was sent.
    const prior = entries.filter(entry => entry.at < at).map(entry => {
      const replacement = entry.supersededByDecisionId ? byId.get(entry.supersededByDecisionId) : undefined;
      return replacement && replacement.at >= at ? { ...entry, supersededByDecisionId: undefined } : entry;
    });
    const candidates = findSimilarWork(prior, turn.userMessage.text, conversation.conversationId);
    const comparison = requestsDecisionComparison(turn.userMessage.text, candidates);
    const matches = candidates.filter(match => comparison || !shown.has(reminderKey(match)));
    if (!matches.length) continue;
    for (const match of matches) shown.add(reminderKey(match));
    reminders.set(turn.turnId, matches);
  }
  return reminders;
}

export function JarvisWorkReminder({ reminders }: { reminders?: readonly SimilarWorkReminder[] }) {
  if (!reminders?.length) return null;
  return (
    <aside className={styles.workReminder} aria-label="Lessons from similar work">
      <h4>Lessons from similar work</h4>
      {reminders.map(reminder => {
        const { decision, outcomes, repair } = reminder;
        return <div key={reminderKey(reminder)}>
          {decision.kind === "decision" && <p><strong>Decision</strong> · {decision.text}</p>}
          <ul>
            {outcomes.map(({ entry, decision: tried, related }) => (
              <li key={entry.id}>
                <strong>{related && "Related work · "}{repair?.outcomes.find(step => step.entry.id === entry.id)?.role ??
                  (entry.kind === "worked" ? "Worked" : "Failed")}</strong> · {entry.text}
                {tried.kind === "decision" && tried.id !== decision.id && (
                  <small>{related ? "Related decision" : "Earlier decision"} · {tried.text}</small>
                )}
                <small>{entry.sourceLabel} · {entry.at.slice(0, 10)}</small>
              </li>
            ))}
          </ul>
        </div>;
      })}
    </aside>
  );
}
