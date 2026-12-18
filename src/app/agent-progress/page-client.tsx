"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AgentProgress } from "@/lib/codexforge/agents/runtime/agent-progress";
import type { Measurements } from "@/lib/codexforge/agents/runtime/specialist-review";
import { relatedCheckName, taskProposal, taskWorkspaces, type SpecialistTask, type TaskProposal } from "@/lib/codexforge/agents/runtime/specialist-tasks";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell";
import { requestProgress } from "./progress-request";
import { ReviewEditor, ReviewHistory, ReviewSummary } from "./specialist-assessment";
import { TeamPanel } from "./team-panel";
import { VerifiedResults } from "./verified-results";
import { PerformancePanel } from "./performance-panel";
import { checkPreview, resultHash } from "@/lib/codexforge/agents/runtime/verified-results";
import type { TeamCommand } from "@/lib/codexforge/agents/runtime/team-workflow";
import styles from "./progress.module.css";

function Proposal({ proposal }: { proposal: TaskProposal }) {
  return (
    <div className={styles.proposal}>
      <strong>{proposal.focus}</strong>
      <p>{proposal.relatedName ? "The check name matches this topic. Its assertion count does not prove these steps."
        : "General project baseline only. This check does not establish coverage of this task."}</p>
      <ol>{proposal.checks.map(check => <li key={check}>{check}</li>)}</ol>
      <p>{proposal.boundary}</p>
    </div>
  );
}

// Use ordinary local anchors so no workspace or file is prefetched while reviewing plans.
function SavedPlanLinks({ task, check }: { task: SpecialistTask; check: string }) {
  const workspace = taskWorkspaces[task];
  const inspectable = checkPreview(check);
  return (
    <div className={styles.followUp}>
      <div className={styles.links}>
        <LocalAnchor href={workspace.href}>{workspace.label}</LocalAnchor>
        {inspectable && <LocalAnchor href={inspectable}>Inspect check file</LocalAnchor>}
      </div>
      <p className={styles.citation}>{inspectable
        ? "Project Files looks up the current file. It may differ from the version that ran."
        : "Project Files can’t preview this check. See the retained report ID below."}</p>
    </div>
  );
}

export default function SpecialistProgressPage() {
  const [progress, setProgress] = useState<AgentProgress | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [revision, setRevision] = useState(0);
  const [roleId, setRoleId] = useState("");
  const [task, setTask] = useState<SpecialistTask | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    requestProgress({ signal: controller.signal }).then(snapshot => {
      if (controller.signal.aborted) return;
      setProgress(snapshot);
      setStatus("ready");
    }).catch(() => {
      if (!controller.signal.aborted) setStatus("error");
    });
    return () => controller.abort();
  }, [revision]);

  const selectedTask = progress?.tasks.find(row => row.task === task);
  const selectedRole = selectedTask ?? progress?.roles.find(role => role.role === roleId);
  const selectedSource = progress?.memory.find(source => source.sourceId === sourceId);
  const planned = selectedRole?.sources.find(source => source.sourceId === sourceId);
  const preview = task && selectedSource ? planned?.proposal ?? taskProposal(task, selectedSource) : null;
  const choices = progress?.memory.map(source => ({ source, match: task && relatedCheckName(task, source) }))
    .sort((a, b) => Number(b.match) - Number(a.match));

  function chooseTask(next: SpecialistTask | null) {
    if (savingRef.current || next === task) return;
    setTask(next);
    setRoleId("");
    setSourceId("");
    setNotice("");
    setSaveError("");
  }

  function refresh() {
    if (savingRef.current) return;
    setStatus("loading");
    setSourceId("");
    setNotice("");
    setSaveError("");
    setRevision(value => value + 1);
  }

  async function sendTeam(command: TeamCommand) {
    if (savingRef.current || status !== "ready") return false;
    savingRef.current = true;
    setSaving(true);
    setNotice("");
    try {
      const snapshot = await requestProgress(command);
      const team = snapshot.teams.find(t => t.id === command.id);
      if (!team || (command.action !== "team_start" && team.revision !== command.expectedRevision + 1)) {
        throw new Error("Unconfirmed workflow.");
      }
      setProgress(snapshot);
      return true;
    } catch {
      setStatus("error");
      setProgress(null);
      setSourceId("");
      setSaveError("The workflow or evidence may have changed. Refresh progress and check saved workflows before trying again.");
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function savePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!planned) await save();
  }

  async function save(sample?: Measurements) {
    if (!selectedRole || !selectedSource || savingRef.current || status !== "ready") return;
    if (sample && (!selectedTask || !planned?.reviews)) return;
    savingRef.current = true;
    setSaving(true);
    setNotice("");
    setSaveError("");
    try {
      const expectedCount = planned?.reviews?.length ?? 0;
      const snapshot = await requestProgress(sample && selectedTask && planned
        ? { ...sample, action: "assess", task: selectedTask.task, sourceId, revision: selectedSource.revision,
          expectedCount, episodeId: planned.episodeId }
        : selectedTask
        ? { task: selectedTask.task, sourceId: selectedSource.sourceId, revision: selectedSource.revision }
        : { role: selectedRole.role, sourceId: selectedSource.sourceId });
      setProgress(snapshot);
      const row = selectedTask ? snapshot.tasks.find(t => t.task === selectedTask.task)
        : snapshot.roles.find(role => role.role === selectedRole.role);
      const episode = row?.sources.find(source => source.sourceId === selectedSource.sourceId);
      const recorded = episode?.reviews?.[expectedCount];
      if (episode && snapshot.memory.some(s => s.sourceId === sourceId && s.revision === selectedSource.revision) &&
          (!sample || (episode.episodeId === planned?.episodeId && recorded?.origin === sample.origin &&
            sample.values.every((value, i) => recorded.values[i] === value)))) {
        setNotice(sample && recorded
          ? `Saved ${selectedRole.label} review. ${recorded.passed}/${sample.values.length} targets met. ${recorded.next}`
          : `Saved the ${selectedRole.label} follow-up plan locally. No checks were run.`);
      } else {
        setSourceId("");
        setProgress(null);
        setStatus("error");
        setSaveError("The save was not confirmed. Refresh progress to check its status.");
      }
    } catch {
      setSourceId("");
      setProgress(null);
      setStatus("error");
      setSaveError("The save could not be confirmed. Refresh progress and check the history before trying again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <CodexForgeAppShell activePath="/agent-progress" workspaceLabel="Specialist progress"
      contentMaxWidth="wide" showSafetyStrip={false} showRightRail={false}>
      <div className={styles.page}>
        <header className={styles.header}>
          <div>
            <Link href="/brain">Back to Brain</Link>
            <h1>Specialist progress</h1>
            <LocalAnchor href="#specialist-performance">Specialist performance</LocalAnchor>{" · "}
            <LocalAnchor href="#verified-results">View verified project results</LocalAnchor>
            <p>Plan a follow-up from a verified Brain check, then record what you found. Plans and manual reviews never run tests or send anything.</p>
          </div>
          <button type="button" disabled={status === "loading" || saving} onClick={refresh}>Refresh progress</button>
        </header>
        {status === "loading" && <p role="status">Loading specialist progress…</p>}
        {status === "error" && <p role="alert">{saveError || "Specialist progress could not be loaded. Use Refresh progress to try again."}</p>}
        {status === "ready" && progress && (
          <>
            {progress.environment === "fixture" && <strong>Test workspace · All checks and reviews are fixtures.</strong>}
            <TeamPanel progress={progress} saving={saving} send={sendTeam} />
            <PerformancePanel progress={progress} />
            <VerifiedResults memory={progress.memory} fixture={progress.environment === "fixture"} />
            <section className={styles.panel} aria-labelledby="plan-heading">
              <h2 id="plan-heading">Create a follow-up plan</h2>
              <div className={styles.tasks} role="group" aria-label="Task type">
                {progress.tasks.map(row => <button key={row.task} type="button" disabled={saving}
                  aria-pressed={task === row.task} onClick={() => chooseTask(row.task)}>{row.label}</button>)}
                <button type="button" disabled={saving} aria-pressed={!task} onClick={() => chooseTask(null)}>General roles</button>
              </div>
              {selectedTask && <p>{selectedTask.goal}</p>}
              {progress.roles.length === 0 ? <p>No specialists are available.</p>
                : progress.memory.length === 0 ? <p>No verified project checks are available for planning yet.</p>
                : (
                  <form aria-label="Follow-up plan" onSubmit={savePlan} className={styles.form} aria-busy={saving}>
                    {!selectedTask && <label>Specialist
                      <select required value={selectedRole?.role ?? ""} disabled={saving} onChange={event => {
                        setRoleId(event.target.value);
                        setSourceId("");
                        setNotice("");
                        setSaveError("");
                      }}>
                        <option value="">Choose a specialist</option>
                        {progress.roles.map(role => <option key={role.role} value={role.role}>{role.label}</option>)}
                      </select>
                    </label>}
                    <label className={selectedTask ? styles.full : undefined}>Verified project check
                      <select required disabled={saving || !selectedRole} value={selectedSource?.sourceId ?? ""} onChange={event => {
                        setSourceId(event.target.value);
                        setNotice("");
                        setSaveError("");
                      }}>
                        <option value="">Choose a source</option>
                        {choices?.map(({ source, match }) => (
                          <option key={source.sourceId} value={source.sourceId}>
                            {match ? "Related name · " : ""}{source.check} · {source.passedAssertions} passed · {new Date(source.at).toLocaleString()} · {source.sourceId}
                          </option>
                        ))}
                      </select>
                    </label>
                    {selectedSource && <p className={styles.citation}>Source ID <code>{selectedSource.sourceId}</code>
                      {planned && <> · <LocalAnchor href={resultHash(selectedSource.revision)}>View measured evidence</LocalAnchor></>}
                    </p>}
                    {preview && <Proposal proposal={preview} />}
                    {selectedTask && planned?.proposal && selectedSource && (
                      <SavedPlanLinks task={selectedTask.task} check={selectedSource.check} />
                    )}
                    {selectedTask && planned && selectedSource && <p className={styles.citation}>Retained report <code>{selectedSource.reportId}</code></p>}
                    {planned && <p className={styles.citation}>Saved episode <code>{planned.episodeId}</code></p>}
                    <button className={styles.primary} type="submit" disabled={saving || !selectedSource || !selectedRole || !!planned}>
                      {planned ? "Plan already saved" : saving ? "Saving plan…" : selectedTask ? "Save read-only plan" : "Create follow-up plan"}
                    </button>
                  </form>
                )}
              <div aria-live="polite">{notice}</div>
              {selectedTask && selectedSource && planned?.reviews && <ReviewEditor
                key={planned.episodeId + ":" + planned.reviews.length} plan={planned} task={selectedTask.task}
                saving={saving} memory={progress.memory} submit={save} />}
            </section>
            {progress.roles.length > 0 && (
              <section aria-labelledby="episodes-heading">
                <h2 id="episodes-heading">Plans and performance history</h2>
                <p>Reviews score the counts you enter. They do not prove specialist success. Brain check totals are shown separately.</p>
                <div className={styles.cards}>
                  {[...progress.tasks, ...progress.roles].map(role => (
                    <article key={"task" in role ? role.task : role.role} className={styles.card}>
                      <h3>{role.label}</h3>
                      <p>{role.goal}</p>
                      <strong>{role.count} {role.count === 1 ? "planning episode" : "planning episodes"}</strong>
                      {"task" in role && role.count > 0 && <ReviewSummary sources={role.sources} />}
                      {role.count === 0 && <p>This specialist still needs a plan linked to a measured project check.</p>}
                      {role.sources.length > 0 && (
                        <details>
                          <summary>View plans and sources</summary>
                          <ul>{role.sources.map(source => {
                            const evidence = progress.memory.find(item => item.sourceId === source.sourceId);
                            return (
                              <li key={source.episodeId}>
                                <p>{source.step}</p>
                                {source.proposal && <Proposal proposal={source.proposal} />}
                                {evidence && <p>{evidence.check} · {evidence.passedAssertions} assertions passed</p>}
                                {"task" in role && source.proposal && evidence && <SavedPlanLinks task={role.task} check={evidence.check} />}
                                {"task" in role && source.reviews && evidence && <>
                                  <ReviewHistory task={role.task} plan={source} memory={progress.memory} />
                                  <button type="button" disabled={saving} onClick={() => {
                                    if (savingRef.current) return;
                                    chooseTask(role.task);
                                    setSourceId(source.sourceId);
                                    setNotice("");
                                    setSaveError("");
                                    requestAnimationFrame(() => document.getElementById("measure-heading")?.focus());
                                  }}>Review this plan</button>
                                </>}
                                <p className={styles.citation}>Source ID <code>{source.sourceId}</code></p>
                                {evidence && <p className={styles.citation}>Retained report <code>{evidence.reportId}</code></p>}
                                <p className={styles.citation}>Episode ID <code>{source.episodeId}</code></p>
                                {source.priorEpisodeIds.length > 0 && <p className={styles.citation}>Earlier plans used in context {source.priorEpisodeIds.map(id => <code key={id}>{id} </code>)}</p>}
                              </li>
                            );
                          })}</ul>
                        </details>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </CodexForgeAppShell>
  );
}
