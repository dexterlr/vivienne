"use client";

import Link from "@/LocalLink";
import { useDeferredValue, useMemo, useState } from "react";
import { recallProjectMemory, selectedDecisionHistory, withoutRecalledMemory, type ProjectMemoryEntry } from "../../brain/learning/project-learning";
import type { useProjectMemory } from "../../brain/learning/use-project-memory";
import { summarizeDecisionOutcomes } from "../../brain/learning/decision-outcome-summary";
import { DecisionHistorySearch } from "../../brain/learning/components/DecisionHistorySearch";
import { composerResultHistory, decisionAnswer, decisionChoices, decisionSubject, resultAnswer, resultSubject } from "./local-brain-answer";
import { ResultHistory } from "../../brain/learning/components/ResultHistory";
import { ReportSource } from "../../brain/learning/components/ReportSource";
import { canKeepReport } from "../../brain/learning/report-copy";
import { JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS } from "../jarvis-chat-policy";
import { REVIEW_QUESTION_LIMIT } from "../../chatgpt/expert-review";
import styles from "./JarvisChatPanel.module.css";

const labels = {
  decision: "Decision",
  worked: "Worked",
  "did-not-work": "Didn’t work",
};

function citation(entry: ProjectMemoryEntry) {
  const source = { creator: "Creator evidence", jarvis: "Vivienne operator", "project-note": "Project notes", "codex-chat": "Codex project chat", "brain-review": "Brain review" }[entry.sourceType];
  return `${labels[entry.kind]} · ${source} · ${entry.sourceLabel} · ${entry.at.slice(0, 10)}`;
}

type SuggestionProps = {
  memory: ReturnType<typeof useProjectMemory>;
  draft: string;
  onUse: (draft: string) => void;
};

function AddToDraft({ draft, quote, onUse, previous = "" }: Pick<SuggestionProps, "draft"> & {
  quote: string; onUse: (value: string, block: string) => void; previous?: string;
}) {
  const block = "[Brain memory]\n" + quote + "\n[/Brain memory]";
  const added = draft.includes(block);
  const replace = previous !== "" && draft.includes(previous);
  const next = replace ? draft.replace(previous, () => block) : draft.trimEnd() + "\n\n" + block;
  const tooLong = next.length > JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS;
  return <button type="button" className={styles.textButton} disabled={added || tooLong} onClick={() => onUse(next, block)}>
    {added ? "Added to draft" : tooLong ? "Shorten draft to add memory" : replace ? "Replace in draft" : "Add to draft"}
  </button>;
}

type CompactAnswerProps = {
  answer: string; draft: string; previous: string; onUse: (next: string, block: string) => void;
};

function CompactAnswer({ answer, draft, previous, onUse }: CompactAnswerProps) {
  return <>
    <h4 className={styles.sectionTitle}>Local Brain answer</h4>
    <p style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{answer}</p>
    <AddToDraft draft={draft} quote={answer.split("\n").map(line => "> " + line).join("\n")} previous={previous} onUse={onUse} />
  </>;
}

function HistorySuggestion({ memory, choices, draft, previous, onUse }: Pick<SuggestionProps, "memory" | "draft"> &
  Pick<CompactAnswerProps, "previous" | "onUse"> & { choices: ProjectMemoryEntry[][] }) {
  const [selectedId, select] = useState("");
  const versions = selectedDecisionHistory(choices, selectedId);
  const answer = useMemo(() => versions.length ? decisionAnswer(versions, memory.entries, memory.repeats) : "",
    [versions, memory.entries, memory.repeats]);
  return <section className={styles.memorySuggestions} aria-label="Related Brain memory">
    {choices.length > 1 && <label>Which decision did you mean?{" "}
      <select value={versions[0]?.id ?? ""} onChange={event => select(event.target.value)}>
        <option value="">Choose a decision</option>
        {choices.map(([decision]) => <option key={decision.id} value={decision.id}>{decision.text}
          {choices.some(([other]) => other.id !== decision.id && other.text === decision.text) && " · " + citation(decision) + " · " + decision.id}
        </option>)}
      </select>
    </label>}
    {versions.length > 0 && <>
      <CompactAnswer answer={answer} draft={draft} previous={previous} onUse={onUse} />
      <details key={versions[0].id}><summary>Review full history and sources</summary>
        <DecisionHistorySearch entries={memory.entries} choices={[versions]} versions={versions} repeats={memory.repeats} onSelect={select} />
      </details>
    </>}
    <Link href="/brain">Open Brain</Link>
  </section>;
}

export function JarvisMemorySuggestions({ memory, draft, onUse }: SuggestionProps) {
  const { entries, status, refresh } = memory;
  const question = withoutRecalledMemory(draft).trim();
  const query = useDeferredValue(question);
  const [inserted, setInserted] = useState("");
  const subject = decisionSubject(query);
  const resultName = resultSubject(query);
  const histories = useMemo(() => resultName === null ? decisionChoices(entries, query, subject) : [], [entries, query, subject, resultName]);
  const resultHistory = useMemo(() => histories.length || subject !== null ? undefined : composerResultHistory(entries, query, resultName, memory.repeats),
    [entries, query, subject, resultName, memory.repeats, histories]);
  function useAnswer(next: string, block: string) { setInserted(block); onUse(next); }

  const current = useMemo(() => {
    const inactive = new Set(entries.filter(entry => entry.supersededByDecisionId || entry.unresolvedDecisionChange)
      .map(entry => entry.id));
    return entries.filter(entry => !inactive.has(entry.relatedDecisionId ?? entry.id));
  }, [entries]);
  const summaries = useMemo(() => summarizeDecisionOutcomes(current), [current]);
  const matches = useMemo(() => {
    const byId = new Map(current.map(entry => [entry.id, entry]));
    const groups = new Map<string, { root: ProjectMemoryEntry; success?: ProjectMemoryEntry; failure?: ProjectMemoryEntry }>();
    for (const match of recallProjectMemory(current, query, 4)) {
      const decision = match.relatedDecisionId ? byId.get(match.relatedDecisionId) : match;
      const root = decision ?? match;
      const group = groups.get(root.id) ?? { root };
      if (match.kind === "worked") group.success ??= match;
      if (match.kind === "did-not-work") group.failure ??= match;
      groups.set(root.id, group);
    }
    return [...groups.values()].map(({ root, success, failure }) => {
      const summary = summaries.get(root.id);
      // Prefer reports matching the draft. Fill an absent side with this same decision's latest evidence.
      const positive = success ?? summary?.latestWorked;
      const negative = failure ?? summary?.latestDidNotWork;
      const evidence = [root];
      if (positive && positive !== root) evidence.push(positive);
      if (negative && negative !== root) evidence.push(negative);
      return evidence;
    });
  }, [current, summaries, query]);
  if (status === "error") {
    return <p className={styles.fieldHelp}>Related Brain memory is unavailable.{" "}
      <button type="button" className={styles.textButton} onClick={refresh}>Try again</button>
    </p>;
  }
  if (query !== question) return null;
  if (histories.length) return <HistorySuggestion key={query} memory={memory} choices={histories} draft={draft} previous={inserted} onUse={useAnswer} />;
  if (resultHistory) {
    return <section className={styles.memorySuggestions} aria-label="Related Brain memory">
      <CompactAnswer answer={resultAnswer(resultHistory)} draft={draft} previous={inserted} onUse={useAnswer} />
      <details key={query}><summary>Review full history and sources</summary><ResultHistory history={resultHistory} /></details>
      <Link href="/brain">Open Brain</Link>
    </section>;
  }
  if (subject !== null || resultName !== null) {
    let notice = "No single result history matched. Try a more specific check name.";
    if (subject !== null) notice = subject ? "No saved decision matched this lookup. Try its name as recorded in Brain." : "Enter a topic after “Decision history for”.";
    if (status === "loading") notice = "Looking up local Brain memory…";
    return <p className={styles.fieldHelp} role="status">
      {notice}{" "}<Link href="/brain">Open Brain</Link>
      {status !== "loading" && (subject || resultName) && draft.length <= REVIEW_QUESTION_LIMIT
        ? " or choose Open in expert review below." : null}
    </p>;
  }
  if (!matches.length) return null;

  return (
    <section className={styles.memorySuggestions} aria-label="Related Brain memory">
      <h4 className={styles.sectionTitle}>Related Brain memory</h4>
      <p className={styles.fieldHelp}>Choose a memory to include in your message. <Link href="/brain">Open Brain</Link></p>
      {matches.map((evidence) => {
        const quote = evidence.map((item) => `> ${citation(item)}\n> ${item.text}`).join("\n");
        return (
          <div key={evidence[0].id} className={styles.memorySuggestion}>
            {evidence.map(item => <div key={item.id}>
              <small>{citation(item)}</small>
              <p>{item.text}</p>
              {canKeepReport(item) && <ReportSource entry={item} />}
            </div>)}
            <AddToDraft draft={draft} quote={quote} onUse={onUse} />
          </div>
        );
      })}
    </section>
  );
}
