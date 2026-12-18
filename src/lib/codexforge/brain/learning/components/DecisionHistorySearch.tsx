"use client";

import { useMemo } from "react";
import { ReportSource } from "./ReportSource";
import { formatDecisionOutcomeCounts, summarizeDecisionOutcomes } from "../decision-outcome-summary";
import { outcomeReportId, type RepeatedOutcome } from "../outcome-identity";
import type { ProjectMemoryEntry } from "../project-learning";
import styles from "./ProjectMemoryPanel.module.css";

export function DecisionHistorySearch({ entries, choices, versions, onSelect, repeats }: {
  entries: readonly ProjectMemoryEntry[]; choices: readonly ProjectMemoryEntry[][]; versions: readonly ProjectMemoryEntry[];
  onSelect: (decisionId: string) => void; repeats?: readonly RepeatedOutcome[];
}) {
  const summaries = useMemo(() => summarizeDecisionOutcomes(entries, true), [entries]);
  if (!choices.length) return null;
  return <section className={styles.group} aria-label="Decision change and evidence">
    <h3>Decision change and evidence</h3>
    {choices.length > 1 && <label className={styles.mapPicker}>
      Which decision did you mean?
      <select value={versions[0]?.id ?? ""} onChange={event => onSelect(event.target.value)}>
        <option value="">Choose a decision</option>
        {choices.map(([decision]) => <option key={decision.id} value={decision.id}>
          {decision.text}{choices.some(([other]) => other.id !== decision.id && other.text === decision.text)
            ? " · " + decision.sourceLabel + " · " + decision.at : ""}
        </option>)}
      </select>
    </label>}
    {versions.map((version, index) => {
      const outcomes = entries.filter(entry => entry.relatedDecisionId === version.id && entry.kind !== "decision");
      const ids = new Set(outcomes.map(entry => entry.id));
      const recaps = new Map(repeats?.filter(pair => ids.has(pair.original.id)).map(({ repeat }) => [outcomeReportId(repeat), repeat]));
      const summary = summaries.get(version.id);
      return <section key={version.id} aria-label={index ? "Earlier decision" : "Current decision"}>
        <h4>{index ? "Earlier decision" : "Current decision"}</h4>
        <p>{version.text}</p>
        <ReportSource entry={version} />
        {summary && <p>{formatDecisionOutcomeCounts(summary)}</p>}
        {outcomes.length > 0 && <ul>{outcomes.map(entry =>
          <li key={entry.id}><strong>{entry.kind === "worked" ? "Passed" : "Failed"}</strong> · {entry.text}<ReportSource entry={entry} /></li>
        )}</ul>}
        {recaps.size > 0 && <details><summary>{recaps.size} repeated {recaps.size === 1 ? "report" : "reports"} · 0 additional checks</summary>
          {[...recaps.values()].map(entry => <ReportSource key={entry.id} entry={entry} />)}
        </details>}
      </section>;
    })}
  </section>;
}
