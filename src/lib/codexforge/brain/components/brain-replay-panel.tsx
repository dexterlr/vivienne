"use client";

import { useMemo, useState, type CSSProperties } from "react";
import {
  buildBrainRuntimeLineage,
  buildBrainRuntimeReplay,
  selectReplayHighlights,
  summarizeBrainRuntimeReplay,
  type CodexForgeBrainReplayBuildInput,
  type CodexForgeBrainReplayFrame,
  type CodexForgeBrainReplayLane,
} from "@/lib/codexforge/brain/runtime";
import type { CodexForgeBrainGraph } from "@/lib/codexforge/brain/graph";
import { buildRecordedBrainHistory, recordedNodeKind, recordedNodeLabel, recordedNodeSource, type BrainHistorySource } from "../runtime/replay/recorded-history";
import { BrainReplayControls } from "./brain-replay-controls";
import { buildStableReactKey } from "./brain-react-key";

type BrainReplayPanelProps = {
  graph: CodexForgeBrainGraph;
  source?: BrainHistorySource;
  replayInput?: Omit<CodexForgeBrainReplayBuildInput, "graph">;
};

export function BrainReplayPanel({ graph, source = "reviewed-graph", replayInput }: BrainReplayPanelProps) {
  return replayInput?.events?.length
    ? <RuntimeReplay graph={graph} replayInput={replayInput} />
    : <RecordedReplay graph={graph} source={source} />;
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function RecordedReplay({ graph, source }: { graph: CodexForgeBrainGraph; source: BrainHistorySource }) {
  const history = useMemo(() => buildRecordedBrainHistory(graph), [graph]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const index = Math.max(0, history.findIndex(node => node.id === selectedId));
  const selected = history[index];
  const sourceName = source === "project-memory" ? "Project memory" : "Reviewed graph";
  return (
    <section data-codexforge-brain-replay-panel aria-label={sourceName + " replay"} style={panelStyle}>
      <div><h2 style={titleStyle}>{sourceName} timeline</h2>
        <p data-codexforge-brain-replay-summary style={mutedStyle}>
          {source === "project-memory" ? "Decisions and outcomes in the order they were recorded." : "Graph records in the order they were created."}
        </p>
      </div>
      {selected ? (
        <>
          <BrainReplayControls currentFrameIndex={index} frameCount={history.length}
            activeLaneId={recordedNodeKind(selected, source)} playbackStatusText="Read-only timeline"
            onPreviousFrame={() => setSelectedId(history[index - 1].id)}
            onNextFrame={() => setSelectedId(history[index + 1].id)} />
          <div data-codexforge-brain-replay-highlight aria-live="polite" style={detailStyle}>
            <strong>{recordedNodeLabel(selected)}</strong>
            {selected.data.summary && selected.data.summary !== recordedNodeLabel(selected) && <span>{selected.data.summary}</span>}
            <span style={mutedStyle}>{recordedNodeSource(selected, source)} · {date.format(selected.meta.createdAt)}</span>
          </div>
          <div aria-label="Timeline records" style={frameListStyle}>
            {history.map(node => (
              <button type="button" data-codexforge-brain-replay-frame key={node.id} style={frameStyle}
                aria-pressed={node.id === selected.id} onClick={() => setSelectedId(node.id)}>
                <span style={mutedStyle}>{date.format(node.meta.createdAt)} · {recordedNodeKind(node, source)}</span>
                <strong>{recordedNodeLabel(node)}</strong>
              </button>
            ))}
          </div>
        </>
      ) : <p style={emptyStyle}>No dated records in this source yet.</p>}
    </section>
  );
}

function RuntimeReplay({ graph, replayInput }: BrainReplayPanelProps) {
  const effectiveInput = useMemo<CodexForgeBrainReplayBuildInput>(() => ({ graph, ...replayInput }), [graph, replayInput]);

  const replay = useMemo(() => buildBrainRuntimeReplay(effectiveInput), [effectiveInput]);
  const lineage = useMemo(() => buildBrainRuntimeLineage(effectiveInput), [effectiveInput]);
  const summary = useMemo(() => summarizeBrainRuntimeReplay(replay), [replay]);
  const highlights = useMemo(
    () => selectReplayHighlights({ lanes: replay.lanes, lineage, limit: 6 }),
    [lineage, replay.lanes]
  );
  const [selectedFrameIndex, setSelectedFrameIndex] = useState(0);
  const selectedFrame = replay.frames[Math.min(selectedFrameIndex, Math.max(0, replay.frames.length - 1))] ?? null;

  return (
    <section data-codexforge-brain-replay-panel style={panelStyle}>
      <div style={headerStyle}>
        <div>
          <div style={eyebrowStyle}>Runtime replay</div>
          <h2 style={titleStyle}>Event replay and graph frames</h2>
        </div>
        <span style={pillStyle}>Read-only</span>
      </div>

      <div data-codexforge-brain-replay-summary style={summaryStyle}>
        {summary.text}
      </div>

      <BrainReplayControls
        currentFrameIndex={selectedFrame ? selectedFrame.index : 0}
        frameCount={replay.frames.length}
        activeLaneId={selectedFrame?.activeLaneId ?? "messages"}
        playbackStatusText="Paused read-only replay"
        onPreviousFrame={() => setSelectedFrameIndex((value) => Math.max(0, value - 1))}
        onNextFrame={() => setSelectedFrameIndex((value) => Math.min(replay.frames.length - 1, value + 1))}
      />

      <div style={gridStyle}>
        <div style={columnStyle}>
          <div style={sectionTitleStyle}>Replay lanes</div>
          <div style={laneGridStyle}>
            {replay.lanes.map((lane) => (
              <LaneCard key={lane.id} lane={lane} activeFrame={selectedFrame} />
            ))}
          </div>
        </div>

        <div style={columnStyle}>
          <div style={sectionTitleStyle}>Replay highlights</div>
          <div style={listStyle}>
            {highlights.length > 0 ? (
              highlights.map((highlight, index) => (
                <div
                  key={buildStableReactKey("replay-highlight", [highlight], index)}
                  data-codexforge-brain-replay-highlight
                  style={rowStyle}
                >
                  {highlight}
                </div>
              ))
            ) : (
              <div style={emptyStyle}>No high-signal replay highlights yet.</div>
            )}
          </div>

          <div style={sectionTitleStyle}>Frames</div>
          <div style={frameListStyle}>
            {replay.frames.map((frame) => {
              const active = selectedFrame?.id === frame.id;
              return (
                <button
                  key={frame.id}
                  type="button"
                  onClick={() => setSelectedFrameIndex(frame.index)}
                  data-codexforge-brain-replay-frame
                  aria-pressed={active}
                  style={{
                    ...frameStyle,
                    borderInlineStartWidth: active ? 4 : 1,
                    borderColor: active ? "var(--shell-ink)" : "var(--shell-control-edge)",
                    background: active ? "var(--shell-active)" : "var(--shell-surface-raised)",
                  }}
                >
                  <strong>{frame.index + 1}. {frame.label}</strong>
                  <span>{frame.timestamp}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div style={detailStyle}>
        <div style={sectionTitleStyle}>Selected frame detail</div>
        {selectedFrame ? (
          <div style={detailGridStyle}>
            <Detail label="Lane" value={selectedFrame.activeLaneId} />
            <Detail label="Timestamp" value={String(selectedFrame.timestamp)} />
            <Detail label="Nodes" value={selectedFrame.highlightedNodeIds.join(", ") || "none"} />
            <Detail label="Edges" value={selectedFrame.highlightedEdgeIds.join(", ") || "none"} />
            <div style={wideDetailStyle}>{selectedFrame.summary}</div>
          </div>
        ) : (
          <div style={emptyStyle}>No frame selected.</div>
        )}
      </div>
    </section>
  );
}

function LaneCard({ lane, activeFrame }: { lane: CodexForgeBrainReplayLane; activeFrame: CodexForgeBrainReplayFrame | null }) {
  const active = activeFrame?.activeLaneId === lane.id;
  return (
    <div
      data-codexforge-brain-replay-lane
      style={{
        ...laneStyle,
        borderColor: active ? "var(--shell-ink)" : "var(--shell-control-edge)",
      }}
    >
      <div style={laneHeaderStyle}>
        <strong>{lane.label}</strong>
        <span style={pillStyle}>{lane.items.length}</span>
      </div>
      {lane.items.slice(0, 4).map((item) => (
        <div key={item.id} style={miniRowStyle}>
          <span>{item.label}</span>
          <span style={mutedStyle}>{item.status} / {item.severity}</span>
        </div>
      ))}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div style={detailItemStyle}>
      <span style={eyebrowStyle}>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

const panelStyle: CSSProperties = {
  display: "grid",
  minWidth: 0,
  overflowWrap: "anywhere",
  gap: 14,
  padding: 16,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
};

const headerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  alignItems: "start",
};

const gridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))",
  gap: 12,
};

const columnStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  alignContent: "start",
  minWidth: 0,
};

const laneGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))",
  gap: 8,
};

const laneStyle: CSSProperties = {
  display: "grid",
  gap: 7,
  padding: 10,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  minWidth: 0,
};

const laneHeaderStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 8,
};

const summaryStyle: CSSProperties = {
  padding: 11,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  fontSize: 12,
  lineHeight: 1.5,
};

const listStyle: CSSProperties = {
  display: "grid",
  gap: 7,
};

const rowStyle: CSSProperties = {
  padding: 9,
  borderRadius: 8,
  background: "var(--shell-surface-raised)",
  fontSize: 12,
  lineHeight: 1.45,
};

const miniRowStyle: CSSProperties = {
  display: "grid",
  gap: 3,
  padding: 8,
  borderRadius: 8,
  background: "var(--shell-surface)",
  fontSize: 12,
};

const frameListStyle: CSSProperties = {
  display: "grid",
  gap: 7,
  maxHeight: 260,
  overflow: "auto",
};

const frameStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  textAlign: "left",
  padding: 9,
  borderRadius: 8,
  border: "1px solid var(--shell-control-edge)",
  color: "inherit",
  cursor: "pointer",
  fontSize: 12,
};

const detailStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  padding: 12,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
};

const detailGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))",
  gap: 8,
};

const detailItemStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  minWidth: 0,
};

const wideDetailStyle: CSSProperties = {
  gridColumn: "1 / -1",
  color: "var(--shell-muted)",
  fontSize: 12,
  lineHeight: 1.5,
};

const mutedStyle: CSSProperties = {
  color: "var(--shell-muted)",
};

const emptyStyle: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: 12,
};

const pillStyle: CSSProperties = {
  borderRadius: 999,
  padding: "3px 7px",
  background: "var(--shell-surface-raised)",
  color: "var(--shell-ink)",
  fontSize: 10,
  fontWeight: 900,
};

const eyebrowStyle: CSSProperties = {
  fontSize: 10,
  fontWeight: 900,
  letterSpacing: 0,
  textTransform: "uppercase",
  color: "var(--shell-ink)",
};

const sectionTitleStyle: CSSProperties = {
  ...eyebrowStyle,
  color: "var(--shell-muted)",
};

const titleStyle: CSSProperties = {
  margin: "4px 0 0",
  fontSize: 18,
  lineHeight: 1.2,
};
