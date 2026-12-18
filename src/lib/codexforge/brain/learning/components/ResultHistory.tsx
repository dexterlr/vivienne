"use client";

import type { ResultObservation } from "../similar-work";
import { isExecutedReport } from "../outcome-recap";
import { ReportSource } from "./ReportSource";
import styles from "./ProjectMemoryPanel.module.css";

export function ResultHistory({ history }: { history: ResultObservation[] }) {
  return <section className={styles.group} aria-label="Result history">
    <h3>Result history</h3>
    <ol>{history.map(({ label, entry }) => <li key={entry.id}>
      <strong>{label}</strong> · <time dateTime={entry.at}>{new Date(entry.at).toISOString().replace("T", " ").slice(0, 19)} UTC</time>
      <p>{entry.text}</p>
      {isExecutedReport(entry) && <small>Run ID · {entry.outcomeRunId}</small>}
      <ReportSource entry={entry} />
    </li>)}</ol>
  </section>;
}
