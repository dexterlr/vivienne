"use client";

import Link from "@/LocalLink";
import { useMemo, useState } from "react";
import { recallProjectMemory, searchDecisionHistories, selectedDecisionHistory, type ProjectMemoryEntry } from "../project-learning";
import { failureRepairEvidence } from "../outcome-repair";
import { countedRepairContexts, countedRunText, entryCountedRun } from "../counted-run-history";
import { formatDecisionOutcomeCounts, outcomeReportId, summarizeDecisionOutcomes, type DecisionOutcomeSummary } from "../decision-outcome-summary";
import { useProjectMemory } from "../use-project-memory";
import { supersedeDecision } from "../project-learning-client";
import { DecisionVersions, SupersedeDecision, type DecisionReviewActions } from "./DecisionReview";
import { DecisionHistorySearch } from "./DecisionHistorySearch";
import { searchResultHistory } from "../similar-work";
import { ResultHistory } from "./ResultHistory";
import { ReportSource, SavedReportCopies } from "./ReportSource";
import { canKeepReport } from "../report-copy";
import styles from "./ProjectMemoryPanel.module.css";

const PAGE_SIZE = 12;
const entryLabels = { decision: "Decision", worked: "Worked", "did-not-work": "Didn’t work" };
const chatStatusMessages = {
  connected: "The linked Codex chat is connected. Saved decisions and outcomes stay in this workspace after a chat is deleted.",
  retained: "Saved Codex decisions and outcomes are available from the project archive.",
  "storage-error": "The Brain could not verify the local memory archive. New entries will be retried.",
  unavailable: "The linked Codex chat is currently unavailable. The Brain will check again.",
  unconfigured: "",
  watching: "",
};
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

type MemoryGroup = { entry: ProjectMemoryEntry; outcomes: ProjectMemoryEntry[] };
type RepairLookup = { byId: Map<string, ProjectMemoryEntry>; byRun: ReturnType<typeof countedRepairContexts> };
type ReviewNotice = { text: string; failed: boolean; retry?: { decisionId: string; replacementText: string } };

function groupMatches(entries: ProjectMemoryEntry[], matches: ProjectMemoryEntry[], searching: boolean): MemoryGroup[] {
  const decisions = new Map(entries.filter(entry => entry.kind === "decision").map(entry => [entry.id, entry]));
  const outcomes = new Map<string, ProjectMemoryEntry[]>();
  const failuresByEvidenceId = new Map<string, ProjectMemoryEntry[]>();
  for (const entry of entries) {
    if (entry.relatedDecisionId && entry.kind !== "decision") {
      const related = outcomes.get(entry.relatedDecisionId);
      if (related) related.push(entry);
      else outcomes.set(entry.relatedDecisionId, [entry]);
    }
    if (searching && entry.repair) {
      for (const id of new Set([entry.repair.fixId, entry.repair.rerunId])) {
        const failures = failuresByEvidenceId.get(id);
        if (failures) failures.push(entry);
        else failuresByEvidenceId.set(id, [entry]);
      }
    }
  }

  const groups = new Map<string, MemoryGroup>();
  function addGroup(match: ProjectMemoryEntry) {
    const entry = (match.relatedDecisionId && decisions.get(match.relatedDecisionId)) || match;
    if (!groups.has(entry.id)) groups.set(entry.id, { entry, outcomes: outcomes.get(entry.id) ?? [] });
  }
  for (const match of matches) {
    for (const failure of failuresByEvidenceId.get(match.id) ?? []) addGroup(failure);
    addGroup(match);
  }
  return [...groups.values()];
}

function Entry({ entry, label }: { entry: ProjectMemoryEntry; label?: string }) {
  const run = entryCountedRun(entry);
  const isChat = entry.sourceType === "jarvis";
  const sourceUrl = isChat ? "/jarvis?conversation=" : "/jarvis-websites?project=";
  return (
    <div className={styles.entry}>
      <strong className={styles.entryKind} data-kind={entry.kind}>{label ?? entryLabels[entry.kind]}
        {entry.supersededByDecisionId ? " · Superseded" : entry.unresolvedDecisionChange
          ? " · Earlier decision unclear" : entry.supersedesDecisionId ? " · Current" : ""}
      </strong>
      <p className={styles.text}>{entry.text}</p>
      {run && <div className={styles.executions} role="group" aria-label="Counted execution">{run.check} · {countedRunText(run)}</div>}
      <div className={styles.provenance}>
        {entry.sourceType === "codex-chat" ? (
          <span title={entry.sourceId}>Codex development chat · {entry.sourceLabel}</span>
        ) : entry.sourceType === "brain-review" ? (
          <span>Brain decision review</span>
        ) : entry.sourceType === "project-note" ? (
          <span title="docs/development/project-memory.md">Project notes · {entry.sourceLabel}</span>
        ) : (
          <Link prefetch={false} href={sourceUrl + encodeURIComponent(entry.sourceId)}>
            {isChat ? "Vivienne" : "Creator"} · {entry.sourceLabel}
          </Link>
        )}
        <time dateTime={entry.at}>{timestamp.format(new Date(entry.at))}</time>
      </div>
      {canKeepReport(entry) && <ReportSource key={entry.id} entry={entry} />}
    </div>
  );
}

function EntryWithRepair({ entry, lookup }: { entry: ProjectMemoryEntry; lookup: RepairLookup }) {
  const { byId, byRun } = lookup;
  const evidence = failureRepairEvidence(entry, byId);
  const original = entry.originalFailureId ? byId.get(entry.originalFailureId) : undefined;
  const run = entryCountedRun(entry);
  const context = run && byRun.get(run.executionId);
  const earlier = context && context.verifiedRun.executionId !== run?.executionId;
  return (
    <>
      <Entry entry={entry} />
      {context && (
        <details>
          <summary>{earlier ? "Earlier verified repair for this check" : "Original failure and fix"}</summary>
          {earlier && <p>{countedRunText(context.verifiedRun)}</p>}
          {context.failures.map(failure => {
            const repair = failureRepairEvidence(failure, byId);
            return repair && <div key={failure.id} className={styles.repair}>
              <Entry entry={failure} label="Original failure" />
              <Entry entry={repair.fix} label="Fix" />
            </div>;
          })}
        </details>
      )}
      {original && (
        <details>
          <summary>Original chat report</summary>
          <blockquote className={styles.text}>{original.text}</blockquote>
        </details>
      )}
      {evidence && (
        <ol className={styles.repair} aria-label="Fix and passing rerun">
          {evidence.fix.id === evidence.rerun.id ? (
            <li><Entry entry={evidence.fix} label="Fix and passing rerun" /></li>
          ) : (
            <>
              <li><Entry entry={evidence.fix} label="Fix" /></li>
              <li><Entry entry={evidence.rerun} label="Passing rerun" /></li>
            </>
          )}
        </ol>
      )}
    </>
  );
}

function OutcomeCounts({ summary }: { summary?: DecisionOutcomeSummary }) {
  if (!summary || summary.status === "untried") return null;
  return (
    <div className={styles.reportCounts} role="group" aria-label="Reported outcomes for this decision">
      <span data-kind={summary.status}>{formatDecisionOutcomeCounts(summary)}</span>
    </div>
  );
}

function SharedOutcomeReport({ outcomes }: { outcomes: readonly ProjectMemoryEntry[] }) {
  const first = outcomes[0];
  if (outcomes.length < 2 || !canKeepReport(first)) return null;
  const reportId = outcomeReportId(first);
  const shared = outcomes.every(outcome =>
    canKeepReport(outcome) &&
    outcome.sourceType === first.sourceType && outcome.sourceId === first.sourceId &&
    outcomeReportId(outcome) === reportId
  );
  if (!shared) return null;

  return (
    <dl className={styles.sharedReport} aria-label="Source for the listed outcomes">
      <dt>Shared source report</dt>
      <dd><code>{reportId}</code></dd>
    </dl>
  );
}

function DecisionMap({ groups, searching, selectedId, onInspect, summaries, lookup, actions }: {
  groups: MemoryGroup[];
  searching: boolean;
  selectedId: string;
  onInspect: (id: string, clearSearch?: boolean) => void;
  summaries: ReadonlyMap<string, DecisionOutcomeSummary>;
  lookup: RepairLookup;
  actions: DecisionReviewActions;
}) {
  const selected = groups.find(group => group.entry.id === selectedId)
    ?? (searching ? groups[0] : undefined)
    ?? groups.find(group => group.outcomes.length > 0 && !group.entry.supersededByDecisionId)
    ?? groups[0];
  if (!selected) return null;

  const { entry, outcomes } = selected;
  return (
    <section className={styles.map} aria-label="Decision and outcome map">
      <label className={styles.mapPicker}>
        Explore a memory
        <select value={entry.id} onChange={event => onInspect(event.target.value)}>
          {groups.map(({ entry: option }) => (
            <option key={option.id} value={option.id}>{option.supersededByDecisionId ? "Superseded decision" : entryLabels[option.kind]} · {option.text}</option>
          ))}
        </select>
      </label>
      <div className={styles.branches} aria-live="polite">
        <div className={styles.rootNode}>
          <EntryWithRepair entry={entry} lookup={lookup} />
          <OutcomeCounts summary={summaries.get(entry.id)} />
        </div>
        {outcomes.length > 0 ? (
          <ul className={styles.leaves} aria-label="Linked outcomes">
            {outcomes.map(outcome => (
              <li key={outcome.id} className={styles.leaf} data-kind={outcome.kind}>
                <EntryWithRepair entry={outcome} lookup={lookup} />
              </li>
            ))}
          </ul>
        ) : !entry.repair && !lookup.byRun.has(entry.outcomeRunId ?? "") && (
          <p className={styles.mapEmpty}>{entry.kind === "decision"
            ? "This decision has no recorded outcomes yet."
            : "This outcome has no matching decision in the available records."}</p>
        )}
      </div>
      <SharedOutcomeReport outcomes={outcomes} />
      <DecisionVersions entry={entry} byId={lookup.byId} onInspect={id => onInspect(id, true)} />
      {entry.kind === "decision" && !entry.supersededByDecisionId &&
        <SupersedeDecision key={entry.id} entry={entry} {...actions} />}
    </section>
  );
}

export function ProjectMemoryPanel({ showMap = false }: { showMap?: boolean }) {
  const memory = useProjectMemory();
  return <ProjectMemoryView memory={memory} showMap={showMap} />;
}

export function ProjectMemoryView({ memory, showMap = false }: {
  memory: ReturnType<typeof useProjectMemory>;
  showMap?: boolean;
}) {
  const { entries, developmentChatStatus, projectCaptureEnabled, status, refresh } = memory;
  const captureMessage = projectCaptureEnabled || developmentChatStatus === "watching"
    ? "Background capture is enabled for new Codex chats in this project." : "";
  const chatMessage = [chatStatusMessages[developmentChatStatus], captureMessage].filter(Boolean).join(" ");
  const [query, setQuery] = useState("");
  const [repairsOnly, setRepairsOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [view, setView] = useState<"map" | "list">(showMap ? "map" : "list");
  const [selectedId, setSelectedId] = useState("");
  const [notice, setNotice] = useState<ReviewNotice | null>(null);
  const [retrying, setRetrying] = useState(false);
  const byId = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const summaries = useMemo(() => summarizeDecisionOutcomes(entries), [entries]);
  const repairedFailures = useMemo(() => entries.filter(entry => failureRepairEvidence(entry, byId)), [entries, byId]);
  const lookup = useMemo(() => ({ byId, byRun: countedRepairContexts(entries) }), [byId, entries]);
  const histories = useMemo(() => repairsOnly ? [] : searchDecisionHistories(entries, query), [entries, query, repairsOnly]);
  const versions = selectedDecisionHistory(histories, selectedId);
  const resultHistory = useMemo(() => repairsOnly || histories.length ? undefined : searchResultHistory(entries, query, memory.repeats),
    [entries, query, memory.repeats, histories, repairsOnly]);
  const needsChoice = histories.length > 1 && !versions.length;

  function inspect(id: string, clearSearch = false) {
    if (clearSearch && !versions.some(version => version.id === id)) setQuery("");
    setSelectedId(id);
    setView("map");
  }
  const actions: DecisionReviewActions = {
    onSaved(replacement) {
      inspect(replacement.id, true);
      setNotice({ text: "Replacement decision saved.", failed: false });
      refresh();
    },
    onConflict(text) {
      setNotice({ text, failed: true });
      refresh();
    },
    onBriefingPending(text, decisionId, replacementText) {
      setNotice({ text, failed: true, retry: { decisionId, replacementText } });
      refresh();
    },
  };
  async function retryBriefing() {
    const retry = notice?.retry;
    if (!retry || retrying) return;
    setRetrying(true);
    try {
      actions.onSaved(await supersedeDecision(retry.decisionId, retry.replacementText));
    } catch {
      setNotice({ text: "The decision is saved. The project briefing could not be refreshed.", failed: true, retry });
    } finally {
      setRetrying(false);
    }
  }

  const groups = useMemo(() => {
    if (histories.length) return selectedDecisionHistory(histories, selectedId).map(entry => ({
      entry, outcomes: entries.filter(outcome => outcome.relatedDecisionId === entry.id && outcome.kind !== "decision"),
    }));
    const searching = !!query.trim();
    const matches = searching ? recallProjectMemory(entries, query, entries.length) : entries;
    if (repairsOnly) {
      const matchedIds = new Set(matches.map(match => match.id));
      return repairedFailures.filter(failure => !searching || matchedIds.has(failure.id) ||
        (failure.relatedDecisionId && matchedIds.has(failure.relatedDecisionId)) ||
        (failure.repair && (matchedIds.has(failure.repair.fixId) || matchedIds.has(failure.repair.rerunId))))
        .map(entry => ({ entry, outcomes: [] }));
    }
    return groupMatches(entries, matches, searching);
  }, [entries, query, repairedFailures, repairsOnly, histories, selectedId]);

  return (
    <section className={styles.panel} aria-labelledby="project-memory-heading">
      <header className={styles.header}>
        <div>
          <h2 id="project-memory-heading">Project memory</h2>
          <p>Review decisions and outcomes from your workspace. Each entry shows where it came from.</p>
          {chatMessage && <p role="status">{chatMessage}</p>}
        </div>
        <button type="button" className={styles.button} onClick={refresh} disabled={status === "loading"}>
          Refresh memory
        </button>
      </header>
      <label className={styles.search}>
        Search decisions, outcomes and saved reports
        <input type="search" value={query} onChange={event => {
          setQuery(event.target.value);
          setSelectedId("");
          setLimit(PAGE_SIZE);
        }} />
      </label>
      <SavedReportCopies query={repairsOnly && entries.length > 0 ? "" : query}
        showEmpty={status === "ready" && !groups.length && !needsChoice} />
      {notice && <p role={notice.failed ? "alert" : "status"}>{notice.text}</p>}
      {notice?.retry && <button type="button" className={styles.button} onClick={retryBriefing} disabled={retrying}>
        {retrying ? "Refreshing briefing…" : "Retry project briefing"}
      </button>}
      {status === "loading" && <p role="status">Loading project memory…</p>}
      {status === "error" && <p role="alert">Project memory could not be loaded. Refresh to try again.</p>}
      {status === "ready" && !query.trim() && entries.length === 0 && developmentChatStatus !== "storage-error" && (
        <p>No decisions or outcomes yet. State a decision in <Link href="/jarvis">Vivienne chat</Link>, then describe what worked or failed.</p>
      )}
      {status === "ready" && entries.length > 0 && (
        <>
          {histories.length > 0 && <DecisionHistorySearch entries={entries} choices={histories} versions={versions}
            onSelect={setSelectedId} repeats={memory.repeats} />}
          {resultHistory && <ResultHistory history={resultHistory} />}
          {(repairedFailures.length > 0 || repairsOnly) && (
            <label className={styles.repairFilter}>
              <input type="checkbox" checked={repairsOnly} onChange={event => {
                setRepairsOnly(event.target.checked);
                setSelectedId("");
                setLimit(PAGE_SIZE);
              }} />
              Show repaired failures
            </label>
          )}
          {showMap && !needsChoice && (
            <div className={styles.views} role="group" aria-label="Project memory view">
              <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")}>Decision map</button>
              <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>List</button>
            </div>
          )}
          {repairsOnly && groups.length === 0 && <p role="status">No matching repaired failures.</p>}
          {view === "map" && <DecisionMap groups={groups} searching={!!query.trim()} selectedId={selectedId} onInspect={inspect} summaries={summaries} lookup={lookup} actions={actions} />}
          {view === "list" && groups.length > 0 && (
            <ul className={styles.list}>
              {groups.slice(0, limit).map(({ entry, outcomes }) => (
                <li className={styles.group} key={entry.id}>
                  <EntryWithRepair entry={entry} lookup={lookup} />
                  <OutcomeCounts summary={summaries.get(entry.id)} />
                  <DecisionVersions entry={entry} byId={byId} onInspect={showMap ? id => inspect(id, true) : undefined} />
                  {outcomes.length > 0 && (
                    <>
                      <ul className={styles.outcomes} aria-label="Recorded outcomes for this decision">
                        {outcomes.map(outcome => <li key={outcome.id}><EntryWithRepair entry={outcome} lookup={lookup} /></li>)}
                      </ul>
                      <SharedOutcomeReport outcomes={outcomes} />
                    </>
                  )}
                  {showMap && entry.kind === "decision" && !entry.supersededByDecisionId &&
                    <SupersedeDecision entry={entry} {...actions} />}
                </li>
              ))}
            </ul>
          )}
          {view === "list" && groups.length > limit && (
            <button type="button" className={styles.button} onClick={() => setLimit(value => value + PAGE_SIZE)}>Show more</button>
          )}
        </>
      )}
    </section>
  );
}
