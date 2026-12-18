import { LocalAnchor } from "@/LocalLink";
import { useEffect, useMemo, useRef } from "react";
import type { AgentProgress } from "@/lib/codexforge/agents/runtime/agent-progress";
import { specialistPerformance } from "@/lib/codexforge/agents/runtime/specialist-performance";
import { resultHash } from "@/lib/codexforge/agents/runtime/verified-results";
import styles from "./progress.module.css";

export function PerformancePanel({ progress }: { progress: AgentProgress }) {
  const rows = useMemo(() => specialistPerformance(progress), [progress]);
  const section = useRef<HTMLElement>(null);
  const missing = progress.teams.reduce((count, t) => count + t.steps.filter(s => !s.receipt).length, 0);
  useEffect(() => {
    function follow() {
      const hash = window.location.hash.slice(1);
      if (!hash.startsWith("specialist-performance")) return;
      const target = document.getElementById(hash);
      if (!target || !section.current?.contains(target)) return;
      if (target instanceof HTMLDetailsElement) target.open = true;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    }
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  return <section id="specialist-performance" className={styles.panel} aria-labelledby="performance-heading"
    tabIndex={-1} ref={section}>
    <h2 id="performance-heading">Specialist performance</h2>
    {progress.environment === "fixture" && <strong>Test data only · no live performance recorded</strong>}
    <p>Credit requires a verified producer, all local checks passing and your acceptance. Cancelled workflows earn no credit.</p>
    <p>Checks measure the local brief, not a real-world outcome. Project test runs, plans, operator ratings and practice never count as specialist wins.</p>
    {missing > 0 && <p>Excluded for missing producer receipts: {missing}.</p>}
    {rows.map(({ task, label, role, entries, passed, credited, pending, cancelled }) =>
      <details className={styles.performance} key={task} id={"specialist-performance-" + task} tabIndex={-1}>
        <summary><strong>{label}</strong>{" · "}{entries.length
          ? credited + " credited · " + passed + "/" + entries.length + " passed local checks"
          : "No verified outputs"}</summary>
        {!entries.length ? <p>No performance score yet. A specialist must produce a recorded team output first.</p> : <>
          <p>{entries.length} produced · {entries.length - passed} missed checks · {entries.filter(e => e.step.acceptedAt).length} accepted · {pending} pending · {cancelled} in cancelled workflows</p>
          <ul>{entries.map(({ team, step, receipt, passed: ok, credited: earned }) => <li key={step.episodeId}>
            <strong>{team.goal} · {earned ? "Credited" : team.status === "cancelled"
              ? "Cancelled · no credit" : !ok ? "Checks missed · no credit" : "Pending · no credit"}</strong>
            <p>Produced by {label} ({role}) · <time dateTime={new Date(step.at).toISOString()}>{new Date(step.at).toLocaleString()}</time></p>
            <p>{step.output}</p>
            <p><strong>Handoff:</strong> {step.handoff}</p>
            <p><strong>Next:</strong> {step.next}</p>
            <p>{step.acceptedAt ? "Accepted " + new Date(step.acceptedAt).toLocaleString() : "Not accepted"}</p>
            <div>{receipt.checks.map(c => <p key={c.label}><strong>{c.passed ? "Pass" : "Miss"}</strong> · {c.label}</p>)}</div>
            <div className={styles.links}>
              <LocalAnchor href={resultHash(team.sourceRevision)}>Source evidence</LocalAnchor>
              {team.comparison && <LocalAnchor href={resultHash(team.comparison)}>Earlier comparison</LocalAnchor>}
            </div>
            <details><summary>Producer receipt</summary>
              <p className={styles.citation}>Workflow <code>{team.id}</code> · input revision {receipt.revision}</p>
              <p className={styles.citation}>Episode <code>{step.episodeId}</code> · Event <code>{receipt.eventId}</code></p>
              <p className={styles.citation}>Receipt SHA-256 <code>{receipt.digest}</code></p>
            </details>
          </li>)}</ul>
        </>}
      </details>)}
  </section>;
}
