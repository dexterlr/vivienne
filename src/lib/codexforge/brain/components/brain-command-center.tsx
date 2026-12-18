"use client";

import {
  useCallback,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import type { CodexForgeBrainNode } from "@/lib/codexforge/brain/graph";
import dynamic from "next/dynamic";
import styles from "./brain-command-center.module.css";
import { BrainAgentActivityPanel } from "./brain-agent-activity-panel";
import { BrainMemoryClustersPanel } from "./brain-memory-clusters-panel";
import { BrainModeTabs } from "./brain-mode-tabs";
import { BrainPredictionPanel } from "./brain-prediction-panel";
import { BrainLineagePanel } from "./brain-lineage-panel";
import { BrainKnowledgeTopologyPanel } from "./brain-knowledge-topology-panel";
import { BrainReplayPanel } from "./brain-replay-panel";
import { BrainRecommendationsPanel } from "./brain-recommendations-panel";
import { BrainInsightQueuePanel } from "./brain-insight-queue-panel";
import { BrainFocusModePanel } from "./brain-focus-mode-panel";
import { BrainDrilldownPanel } from "./brain-drilldown-panel";
import { BrainRuntimeHealthPanel } from "./brain-runtime-health-panel";
import { BrainSemanticHeatmapPanel } from "./brain-semantic-heatmap-panel";
import { BrainCommandPalette } from "./brain-command-palette";
import { BrainKeyboardShortcutsPanel } from "./brain-keyboard-shortcuts-panel";
import {
  buildBrainCommandRegistry,
  matchBrainKeyboardShortcut,
  type CodexForgeBrainCommand,
} from "./commands";
import type {
  CodexForgeBrainCommandCenterProps,
  CodexForgeBrainCommandMode,
} from "./brain-command-center-types";

const BrainGraphView = dynamic(() => import("./brain-graph-view").then(module => module.BrainGraphView), {
  loading: () => <p role="status">Loading graph viewer…</p>,
});

function getBrainNodeLabel(node: CodexForgeBrainNode): string {
  const data = node.data as Record<string, unknown>;
  for (const field of ["label", "summary", "goal", "content", "text"]) {
    const value = data[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return node.id;
}

const canonicalModes: Partial<Record<CodexForgeBrainCommandMode, CodexForgeBrainCommandMode>> = {
  memory: "knowledge-clusters", timeline: "replay", "system-status": "runtime-health",
  "live-snapshot": "runtime-health", "agent-activity": "agents", risks: "risk",
};

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;

  const tagName = target.tagName.toLowerCase();
  return tagName === "input" || tagName === "textarea" || tagName === "select";
}

function shortcutOpensPalette(event: KeyboardEvent<HTMLElement>): boolean {
  return (
    event.key.toLowerCase() === "k" &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey
  );
}

function normalizeKeyboardKey(key: string): string {
  return key.length === 1 ? key.toUpperCase() : key;
}

export function BrainCommandCenter({
  graph,
  selectedNode,
  selectedNodeId,
  onSelectNode,
  source,
  memoryStatus,
  feedStatus,
}: CodexForgeBrainCommandCenterProps) {
  const [activeMode, setActiveMode] =
    useState<CodexForgeBrainCommandMode>("graph");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [commandHistory, setCommandHistory] = useState<CodexForgeBrainCommand[]>([]);

  const focusTargets = useMemo(() => {
    return graph.nodes
      .map((node) => ({
        id: node.id,
        label: getBrainNodeLabel(node),
        kind: node.kind,
      }))
      .sort(
        (left, right) =>
          left.label.localeCompare(right.label, "en", { sensitivity: "base" }) ||
          left.kind.localeCompare(right.kind, "en", { sensitivity: "base" }) ||
          left.id.localeCompare(right.id, "en", { sensitivity: "base" })
      )
      .slice(0, 12);
  }, [graph.nodes]);

  const commands = useMemo(
    () =>
      buildBrainCommandRegistry({
        activeMode,
        selectedNodeId,
        graphNodeCount: graph.nodes.length,
        graphEdgeCount: graph.edges.length,
        focusTargets,
      }),
    [activeMode, focusTargets, graph.edges.length, graph.nodes.length, selectedNodeId]
  );


  const rememberCommand = useCallback((command: CodexForgeBrainCommand) => {
    setCommandHistory((current) => [
      command,
      ...current.filter((item) => item.id !== command.id),
    ].slice(0, 8));
  }, []);

  const activateCommand = useCallback(
    (command: CodexForgeBrainCommand) => {
      if (command.safety !== "read-only" || command.disabledReason) {
        return;
      }

      rememberCommand(command);

      if (command.kind === "show-shortcuts") {
        setShortcutsOpen(true);
        setPaletteOpen(false);
        return;
      }

      if (command.kind === "close-palette") {
        setPaletteOpen(false);
        setShortcutsOpen(false);
        return;
      }

      if (
        (command.kind === "focus-target" || command.kind === "open-drilldown") &&
        command.targetId
      ) {
        onSelectNode(command.targetId);
      }

      if (command.targetMode) {
        setActiveMode(canonicalModes[command.targetMode] ?? command.targetMode);
      }

      setPaletteOpen(false);
    },
    [onSelectNode, rememberCommand]
  );

  const handleShortcutCommand = useCallback(
    (commandId?: string) => {
      if (commandId === "brain.palette.open") {
        setPaletteOpen(true);
        return;
      }

      if (commandId === "brain.help.close-palette") {
        setPaletteOpen(false);
        setShortcutsOpen(false);
        return;
      }

      const command = commands.find((item) => item.id === commandId);
      if (command) {
        activateCommand(command);
      }
    },
    [activateCommand, commands]
  );

  const handleCommandCenterKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const textEntry = isTextEntryTarget(event.target);
      const key = normalizeKeyboardKey(event.key);

      if (textEntry && !shortcutOpensPalette(event) && key !== "Escape") {
        return;
      }

      const shortcut = matchBrainKeyboardShortcut(event.nativeEvent, pendingKey);
      if (shortcut) {
        event.preventDefault();
        event.stopPropagation();
        setPendingKey(null);

        if (shortcut.shortcut === "?") {
          setShortcutsOpen(true);
        }

        handleShortcutCommand(shortcut.commandId);
        return;
      }

      if (
        key === "G" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !textEntry
      ) {
        event.preventDefault();
        setPendingKey("G");
        return;
      }

      if (pendingKey) {
        setPendingKey(null);
      }
    },
    [handleShortcutCommand, pendingKey]
  );

  const sourceLabel = source === "project-memory" ? "Project memory" : "Reviewed graph";

  function renderView() {
    if (["runtime-health", "system-status", "live-snapshot"].includes(activeMode)) {
      return <BrainRuntimeHealthPanel graph={graph} source={source} memoryStatus={memoryStatus} feedStatus={feedStatus} />;
    }
    if (activeMode === "agents" || activeMode === "agent-activity") return <BrainAgentActivityPanel />;
    if (graph.nodes.length === 0) {
      return <p role="status">{sourceLabel} has no records to display in this view.</p>;
    }
    switch (activeMode) {
      case "graph":
        return <BrainGraphView graph={graph} selectedNodeId={selectedNodeId} onSelectNode={onSelectNode} />;
      case "memory":
      case "knowledge-clusters":
        return <BrainMemoryClustersPanel graph={graph} onInspectNode={id => { onSelectNode(id); setActiveMode("focus-mode"); }} />;
      case "semantic-heatmap":
        return <BrainSemanticHeatmapPanel graph={graph} />;
      case "knowledge-topology":
        return <BrainKnowledgeTopologyPanel graph={graph} />;
      case "replay":
      case "timeline":
        return <BrainReplayPanel graph={graph} source={source} />;
      case "lineage":
        return <BrainLineagePanel graph={graph} source={source} />;
      case "recommendations":
        return <BrainRecommendationsPanel graph={graph} />;
      case "insight-queue":
        return <BrainInsightQueuePanel graph={graph} />;
      case "focus-mode":
        return <BrainFocusModePanel graph={graph} source={source} selectedNodeId={selectedNodeId} onSelectNode={onSelectNode} />;
      case "drilldown":
        return <BrainDrilldownPanel key={source + selectedNodeId} graph={graph} source={source} selectedNodeId={selectedNodeId} />;
      case "prediction":
        return <BrainPredictionPanel graph={graph} selectedNode={selectedNode} />;
      default: {
        const categories: Partial<Record<CodexForgeBrainCommandMode, string[]>> = {
          tasks: ["task", "plan", "step"], concepts: ["decision", "memory", "research", "note"], executions: ["run", "diff"],
          architecture: ["workspace", "project", "repo", "workflow", "tool"],
        };
        const matches = graph.nodes.filter(node =>
          activeMode === "risk" || activeMode === "risks"
            ? node.meta.status === "error" || node.meta.status === "blocked"
            : categories[activeMode]?.includes(node.kind)
        );
        return <>
          <h3>{activeMode === "risk" || activeMode === "risks" ? "Blocked or errored nodes" : "Matching records"}</h3>
          {matches.length ? <ul className={styles.recordList}>{matches.map(node => <li key={node.id}>
            <button type="button" onClick={() => { onSelectNode(node.id); setActiveMode("graph"); }}>
              {getBrainNodeLabel(node)}
            </button>
          </li>)}</ul> : <p>No matching records in this graph.</p>}
        </>;
      }
    }
  }

  return (
    <section className={styles.center} aria-label="Brain command center" data-codexforge-brain-command-center
      data-codexforge-brain-panel-data-integration tabIndex={-1} onKeyDown={handleCommandCenterKeyDown}>
      <BrainCommandPalette open={paletteOpen} commands={commands} history={commandHistory}
        onActivateCommand={activateCommand} onClose={() => setPaletteOpen(false)} />
      <div className={styles.toolbar}>
        <span>{sourceLabel} · {graph.nodes.length} {graph.nodes.length === 1 ? "node" : "nodes"} · {graph.edges.length} {graph.edges.length === 1 ? "connection" : "connections"}</span>
        <div>
          <button type="button" onClick={() => setPaletteOpen(true)}>Command palette</button>
          <button type="button" aria-expanded={shortcutsOpen} onClick={() => setShortcutsOpen(value => !value)}>Shortcuts</button>
        </div>
      </div>
      <BrainKeyboardShortcutsPanel open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <BrainModeTabs activeMode={activeMode} onModeChange={setActiveMode} />
      {(activeMode === "focus-mode" || activeMode === "drilldown") && graph.nodes.length > 0 && (
        <label className={styles.selector}>Focus record
          <select value={selectedNodeId ?? graph.nodes[0].id} onChange={event => onSelectNode(event.target.value)}>
            {graph.nodes.map(node => <option key={node.id} value={node.id}>{getBrainNodeLabel(node)}</option>)}
          </select>
        </label>
      )}
      <div role="region" aria-label="Selected Brain view" data-codexforge-brain-active-mode={activeMode}>{renderView()}</div>
    </section>
  );
}

export default BrainCommandCenter;
