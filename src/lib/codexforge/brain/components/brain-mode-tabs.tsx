"use client";

import styles from "./brain-command-center.module.css";
import type {
  CodexForgeBrainCommandCenterPanel,
  CodexForgeBrainCommandMode,
} from "./brain-command-center-types";

export const BRAIN_COMMAND_CENTER_MODES: readonly CodexForgeBrainCommandCenterPanel[] = [
  {
    id: "runtime-health",
    label: "Runtime Health",
    description: "Contract, readiness, required APIs, and safe next steps.",
  },
  {
    id: "system-status",
    label: "System Status",
    description: "Subsystem readiness, smoke coverage, safety posture, and cognition pipeline.",
  },
  {
    id: "memory",
    label: "Memory",
    description: "Read-only cognitive memory readiness and promoted signals.",
  },
  {
    id: "tasks",
    label: "Tasks",
    description: "Task and plan focus from the canonical graph.",
  },
  {
    id: "concepts",
    label: "Concepts",
    description: "Concept, decision, and synthesis surfaces.",
  },
  {
    id: "executions",
    label: "Executions",
    description: "Run and diff execution signals.",
  },
  {
    id: "architecture",
    label: "Architecture",
    description: "Subsystem and retrieval-oriented graph context.",
  },
  {
    id: "timeline",
    label: "Timeline",
    description: "Deterministic runtime timeline rows.",
  },
  {
    id: "replay",
    label: "Replay",
    description: "Read-only event replay, frames, lanes, and highlights.",
  },
  {
    id: "lineage",
    label: "Lineage",
    description: "Execution, memory, concept, failure, recovery, and agent lineage.",
  },
  {
    id: "risk",
    label: "Risk",
    description: "Schema, mutation, approval, and stale context risks.",
  },
  {
    id: "agents",
    label: "Agents",
    description: "Read-only agent lanes, gates, and approval boundaries.",
  },
  {
    id: "prediction",
    label: "Prediction",
    description: "Likely next files, risks, concepts, task focus, and architecture.",
  },
  {
    id: "semantic-heatmap",
    label: "Semantic Heatmap",
    description: "Read-only cognitive heatmap for memory, risk, concepts, files, agents, and prediction.",
  },
  {
    id: "knowledge-topology",
    label: "Knowledge Topology",
    description: "Deterministic read-only cluster topology with weighted relations and hotspots.",
  },
  {
    id: "recommendations",
    label: "Recommendations",
    description: "Deterministic read-only runtime recommendations and next safe action.",
  },
  {
    id: "insight-queue",
    label: "Insight Queue",
    description: "Autonomous read-only insight queue grouped by severity, kind, and status.",
  },
  {
    id: "focus-mode",
    label: "Focus Mode",
    description: "Read-only cognitive focus target, neighborhood, lenses, breadcrumbs, and inspector.",
  },
  {
    id: "drilldown",
    label: "Drilldown",
    description: "Read-only cognitive drilldown paths across memory, topology, lineage, health, agents, files, and risks.",
  },
  {
    id: "live-snapshot",
    label: "Live Snapshot",
    description: "Read-only runtime snapshot source, status, and panel backing evidence.",
  },
  {
    id: "knowledge-clusters",
    label: "Knowledge Clusters",
    description: "Memory cluster summaries and high-confidence concepts.",
  },
  {
    id: "graph",
    label: "Graph",
    description: "Preserved neural graph and inspector workflow.",
  },
] as const;

export const BRAIN_COMMAND_CENTER_LEGACY_MODE_ALIASES = [
  {
    id: "risks",
    label: "Risks",
    canonicalId: "risk",
  },
  {
    id: "agent-activity",
    label: "Agent Activity",
    canonicalId: "agents",
  },
] as const;

const mainViews: { id: CodexForgeBrainCommandMode; label: string }[] = [
  { id: "graph", label: "Graph" },
  { id: "knowledge-clusters", label: "Memory clusters" },
  { id: "runtime-health", label: "Runtime health" },
  { id: "knowledge-topology", label: "Topology" },
  { id: "semantic-heatmap", label: "Heatmap" },
  { id: "replay", label: "Replay" },
  { id: "lineage", label: "Lineage" },
  { id: "recommendations", label: "Recommendations" },
  { id: "focus-mode", label: "Focus" },
  { id: "drilldown", label: "Drilldown" },
];
const extraViews = BRAIN_COMMAND_CENTER_MODES.filter(view =>
  !mainViews.some(main => main.id === view.id) && !["live-snapshot", "memory", "system-status", "timeline"].includes(view.id)
);

type BrainModeTabsProps = {
  activeMode: CodexForgeBrainCommandMode;
  onModeChange: (mode: CodexForgeBrainCommandMode) => void;
};

export function BrainModeTabs({ activeMode, onModeChange }: BrainModeTabsProps) {
  const selectedExtra = extraViews.find(view => view.id === activeMode);
  return (
    <nav className={styles.modes} data-codexforge-brain-mode-tabs aria-label="Brain views">
      {mainViews.map(view => (
        <button key={view.id} type="button" aria-pressed={activeMode === view.id}
          data-codexforge-brain-mode={view.id} onClick={() => onModeChange(view.id)}>
          {view.label}
        </button>
      ))}
      <select aria-label="Additional Brain views" value={selectedExtra?.id ?? ""}
        data-active={Boolean(selectedExtra)} onChange={event => onModeChange(event.target.value as CodexForgeBrainCommandMode)}>
        <option value="" disabled>More views</option>
        {extraViews.map(view => <option key={view.id} value={view.id}>{view.label}</option>)}
      </select>
    </nav>
  );
}
