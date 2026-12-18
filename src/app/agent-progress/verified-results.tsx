import { LocalAnchor } from "@/LocalLink";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AgentProgress } from "@/lib/codexforge/agents/runtime/agent-progress";
import { checkPreview, groupResults, resultHash } from "@/lib/codexforge/agents/runtime/verified-results";
import styles from "./progress.module.css";

type Memory = AgentProgress["memory"];
const currentHash = () => window.location.hash;
const initialHash = () => "";
function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

function Receipt({ run, history }: { run: Memory[number]; history: Memory }) {
  const preview = checkPreview(run.check);
  const command = run.reportId.startsWith(run.sourceId + ":");
  return <div className={styles.proposal} id={resultHash(run.revision).slice(1)}>
    <h3>Execution evidence</h3>
    <strong>{run.check}</strong>
    <p><time dateTime={run.at}>{new Date(run.at).toLocaleString()}</time> · {run.passedAssertions} assertions passed</p>
    <p>{command ? "Retained command result" : "Measured command attached to a retained report"}</p>
    <p className={styles.citation}>Execution source <code>{run.sourceId}</code></p>
    <p className={styles.citation}>Retained report <code>{run.reportId}</code></p>
    <p className={styles.citation}>Evidence revision <code>{run.revision}</code></p>
    <div className={styles.links}>
      {preview && <LocalAnchor href={preview}>Inspect current check file</LocalAnchor>}
      <LocalAnchor href="/brain#project-memory-heading">Open project memory</LocalAnchor>
      <LocalAnchor href="#verified-results">All results</LocalAnchor>
    </div>
    <p className={styles.citation}>{preview
      ? "Project Files shows the current file, which may differ from the version that ran."
      : "This file cannot be previewed here. Use the source and report IDs above."}</p>
    {history.length > 1 && <details>
      <summary>Compare all {history.length} executions of this check</summary>
      <ul className={styles.runList}>{history.map(item => <li key={item.revision}>
        <LocalAnchor href={resultHash(item.revision)} aria-current={item.revision === run.revision ? "true" : undefined}>
          {new Date(item.at).toLocaleString()} · {item.passedAssertions} passed · {item.sourceId.split(":").at(-1)}
        </LocalAnchor>
      </li>)}</ul>
    </details>}
  </div>;
}

export function VerifiedResults({ memory, fixture }: { memory: Memory; fixture: boolean }) {
  const hash = useSyncExternalStore(subscribe, currentHash, initialHash);
  const section = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(4);
  const groups = useMemo(() => groupResults(memory), [memory]);
  const requested = hash.startsWith("#verified-results-");
  const history = requested ? groups.find(group => group.some(run => resultHash(run.revision) === hash)) : undefined;
  const selected = history?.find(run => resultHash(run.revision) === hash);
  const matches = groups.filter(([run]) => run.check.toLowerCase().includes(filter.trim().toLowerCase()));
  const total = groups.reduce((sum, group) => sum + group.length, 0);

  // A direct link can arrive before the server snapshot has mounted.
  useEffect(() => {
    if (hash !== "#verified-results" && !requested) return;
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView({ block: "start" });
  }, [hash, requested]);

  return <section className={styles.panel} ref={section} tabIndex={-1}
    id="verified-results" aria-labelledby="verified-heading">
    <h2 id="verified-heading">Verified project results</h2>
    <strong>{fixture ? "Test fixtures" : "Machine-verified project checks"} · {total} distinct passing {total === 1 ? "execution" : "executions"} across {groups.length} {groups.length === 1 ? "check" : "checks"}</strong>
    <p>Only measured passing commands appear here. These are project results, not specialist credit or a pass rate. Operator ratings, practice and plans are excluded.</p>
    {requested && (selected && history ? <Receipt run={selected} history={history} /> :
      <p role="status">This evidence changed or is unavailable. No replacement was selected. <LocalAnchor href="#verified-results">View current results</LocalAnchor></p>)}
    {!groups.length ? <p>No measured executions are available for this project.</p> : <>
      <label className={styles.teamPicker}>Find a check by filename
        <input type="search" value={filter} maxLength={240} onChange={e => { setFilter(e.target.value); setLimit(4); }} />
      </label>
      {!matches.length && <p role="status">No matching check. Try another filename.</p>}
      <ul className={styles.results}>{matches.slice(0, limit).map(group => {
        const [latest] = group;
        const previous = group.find(item => item.at < latest.at);
        const delta = previous ? latest.passedAssertions - previous.passedAssertions : null;
        return <li key={latest.check}>
          <div>
            <strong>{latest.check}</strong>
            <p>Latest pass · {latest.passedAssertions} assertions · <time dateTime={latest.at}>{new Date(latest.at).toLocaleString()}</time></p>
            {delta !== null && <p>{delta > 0 ? "+" : ""}{delta} vs previous pass · Compare named cases before judging coverage.</p>}
          </div>
          <LocalAnchor href={resultHash(latest.revision)} aria-label={"View evidence for " + latest.check}>
            View evidence · {group.length} {group.length === 1 ? "run" : "runs"}
          </LocalAnchor>
        </li>;
      })}</ul>
      {matches.length > limit && <button type="button" onClick={() => setLimit(limit + 8)}>Show more checks ({matches.length - limit} remaining)</button>}
    </>}
  </section>;
}
