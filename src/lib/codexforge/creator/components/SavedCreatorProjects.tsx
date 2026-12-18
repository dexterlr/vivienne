"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useId, useState } from "react";
import { listCreatorProjectSummaries } from "../creator-api-client";
import type { CreatorProjectStatus, CreatorProjectSummary } from "../creator-types";
import styles from "./WebsiteCreatorPanel.module.css";

type PickerProps = {
  currentId?: string;
  hasDraft: boolean;
  busy: boolean;
  labels: Readonly<Record<CreatorProjectStatus, string>>;
};

export function SavedCreatorProjects(props: PickerProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className={styles.section} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary className={styles.savedSummary}>Saved projects</summary>
      {expanded && <ProjectPicker {...props} />}
    </details>
  );
}

function ProjectPicker({ currentId, hasDraft, busy, labels }: PickerProps) {
  const selectId = useId();
  const busyReasonId = useId();
  const [projects, setProjects] = useState<readonly CreatorProjectSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  useEffect(() => {
    let active = true;
    listCreatorProjectSummaries().then(
      rows => { if (active) setProjects(rows); },
      () => { if (active) setFailed(true); }
    );
    return () => { active = false; };
  }, [attempt]);

  if (failed) return (
    <div className={styles.form}>
      <p role="alert">Saved projects could not be loaded.</p>
      <button className={styles.secondaryButton} type="button" onClick={() => {
        setFailed(false);
        setAttempt(value => value + 1);
      }}>Try again</button>
    </div>
  );
  if (!projects) return <p role="status">Loading saved projects…</p>;
  if (!projects.length) return <p>No saved website projects yet.</p>;

  const selected = projects.find(project => project.projectId === selectedId);
  const titles = new Set<string>();
  const duplicateTitles = new Set<string>();
  for (const project of projects) {
    if (titles.has(project.projectTitle)) duplicateTitles.add(project.projectTitle);
    titles.add(project.projectTitle);
  }
  return (
    <div className={styles.form}>
      <label htmlFor={selectId}>Choose a saved project</label>
      <select
        id={selectId}
        value={selectedId}
        disabled={busy}
        aria-describedby={busy ? busyReasonId : undefined}
        onChange={event => setSelectedId(event.target.value)}
      >
        <option value="">Select a project</option>
        {projects.map(project => (
          <option key={project.projectId} value={project.projectId}>
            {project.projectTitle} · {labels[project.status]} · {project.updatedAt.slice(0, 10)}
            {project.latestArtifactRevision !== null && ` · Revision ${project.latestArtifactRevision}`}
            {duplicateTitles.has(project.projectTitle) && ` · ${project.projectId.slice(-6)}`}
          </option>
        ))}
      </select>
      {busy && <p id={busyReasonId} className={styles.actionReason}>You can switch projects when the current operation finishes.</p>}
      {selected && selected.projectId === currentId && <p role="status">This project is open.</p>}
      {selected && selected.projectId !== currentId && !busy && (
        <div>
          <LocalAnchor
            className={styles.secondaryLink}
            href={`/jarvis-websites?project=${encodeURIComponent(selected.projectId)}`}
            target={hasDraft ? "_blank" : undefined}
            rel={hasDraft ? "noopener" : undefined}
          >
            {hasDraft ? "Open in a new tab and keep this draft" : "Open project"}
          </LocalAnchor>
        </div>
      )}
    </div>
  );
}
