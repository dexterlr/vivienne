"use client";

import { useMemo, useState, type CSSProperties } from "react";
import type { CodexForgeBrainGraph } from "@/lib/codexforge/brain/graph";
import {
  buildSemanticHeatmap,
  selectTopologyHotspots,
  type CodexForgeBrainPanelDataAdapterResult,
  type CodexForgeSemanticHeatmapCell,
} from "@/lib/codexforge/brain/runtime";
import { BrainTopologyInspector } from "./brain-topology-inspector";
import { BrainTopologyLegend, topologyIntensityTone } from "./brain-topology-legend";
import { BrainReadOnlyBadge, BrainSectionHeader } from "./ui";
import { BrainLiveDataBoundary } from "./brain-live-data-boundary";

type BrainSemanticHeatmapPanelProps = {
  graph: CodexForgeBrainGraph;
  panelData?: CodexForgeBrainPanelDataAdapterResult;
};

export function BrainSemanticHeatmapPanel({
  graph,
  panelData,
}: BrainSemanticHeatmapPanelProps) {
  const heatmap = useMemo(() => buildSemanticHeatmap({ graph, now: graph.meta.updatedAt }), [graph]);
  const hotspots = useMemo(
    () => selectTopologyHotspots(heatmap, 8) as CodexForgeSemanticHeatmapCell[],
    [heatmap]
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = heatmap.layers
    .flatMap((layer) => layer.cells)
    .find((cell) => cell.id === selectedId) ?? hotspots[0] ?? null;

  return (
    <section data-codexforge-brain-semantic-heatmap-panel style={panelStyle}>
      <BrainSectionHeader
        eyebrow="Semantic heatmap"
        title="Semantic heatmap"
        description="Select a cell to inspect the records behind its calculated intensity and relevance."
        status={
          <div style={statusRowStyle}>
            <BrainLiveDataBoundary panelId="semantic-heatmap" panelData={panelData} source={panelData?.source ?? "live"} status={panelData?.status ?? "ready"} />
            <BrainReadOnlyBadge label="read-only topology" />
          </div>
        }
      />

      <div data-codexforge-brain-heatmap-summary style={summaryStyle}>
        {heatmap.summary.text} Next safe action: {heatmap.summary.nextSafeAction}
      </div>

      <div style={layoutStyle}>
        <div style={mainStyle}>
          <BrainTopologyLegend />

          <div style={layerGridStyle}>
            {heatmap.layers.map((layer) => (
              <section key={layer.id} data-codexforge-brain-heatmap-layer style={layerStyle}>
                <div>
                  <div style={eyebrowStyle}>{layer.label}</div>
                  <p style={descriptionStyle}>{layer.description}</p>
                </div>
                <div style={cellGridStyle}>
                  {layer.cells.length > 0 ? (
                    layer.cells.slice(0, 9).map((cell) => (
                      <button
                        key={cell.id}
                        type="button"
                        data-codexforge-brain-heatmap-cell
                        aria-pressed={selected?.id === cell.id}
                        onClick={() => setSelectedId(cell.id)}
                        style={{
                          ...cellStyle,
                          borderInlineStart: selected?.id === cell.id ? "4px solid var(--shell-ink)" : undefined,
                        }}
                      >
                        <span style={cellLabelStyle}>{cell.label}</span>
                        <span style={cellBarWrapStyle}>
                          <span
                            style={{
                              ...cellBarStyle,
                              width: `${Math.round(cell.intensity * 100)}%`,
                              background: topologyIntensityTone(cell.intensity),
                            }}
                          />
                        </span>
                        <span style={cellMetaStyle}>
                          {cell.kind} / {cell.intensity.toFixed(2)}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div style={emptyStyle}>No cells for this layer yet.</div>
                  )}
                </div>
              </section>
            ))}
          </div>

          <section style={hotspotStyle}>
            <div style={eyebrowStyle}>Top hotspots</div>
            <div style={hotspotGridStyle}>
              {hotspots.map((hotspot) => (
                <button
                  key={hotspot.id}
                  type="button"
                  data-codexforge-brain-heatmap-hotspot
                  aria-pressed={selected?.id === hotspot.id}
                  onClick={() => setSelectedId(hotspot.id)}
                  style={{ ...hotspotButtonStyle, borderInlineStart: selected?.id === hotspot.id ? "4px solid var(--shell-ink)" : undefined }}
                >
                  <strong>{hotspot.label}</strong>
                  <span>{hotspot.kind} / intensity {hotspot.intensity.toFixed(2)} / risk {hotspot.risk.toFixed(2)}</span>
                </button>
              ))}
            </div>
          </section>
        </div>

        <BrainTopologyInspector selection={selected} />
      </div>
    </section>
  );
}

const panelStyle: CSSProperties = {
  display: "grid",
  gap: 14,
  padding: 16,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
};

const statusRowStyle: CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "center",
  flexWrap: "wrap",
};

const layoutStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 270px), 1fr))",
  gap: 12,
  alignItems: "start",
};

const mainStyle: CSSProperties = {
  display: "grid",
  gap: 12,
  minWidth: 0,
};

const layerGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
  gap: 10,
};

const layerStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  padding: 12,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
};

const cellGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 6.5rem), 1fr))",
  gap: 6,
};

const cellStyle: CSSProperties = {
  display: "grid",
  gap: 6,
  minHeight: 74,
  padding: 8,
  borderRadius: 8,
  border: "1px solid var(--shell-control-edge)",
  background: "var(--shell-sunken)",
  color: "var(--shell-ink)",
  cursor: "pointer",
  textAlign: "left",
  minWidth: 0,
};

const cellLabelStyle: CSSProperties = {
  fontSize: "var(--shell-meta-size)",
  lineHeight: 1.25,
  overflow: "hidden",
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
};

const cellBarWrapStyle: CSSProperties = {
  height: 5,
  borderRadius: 999,
  background: "var(--shell-edge)",
  overflow: "hidden",
};

const cellBarStyle: CSSProperties = {
  display: "block",
  height: "100%",
  borderRadius: 999,
};

const cellMetaStyle: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
};

const hotspotStyle: CSSProperties = {
  display: "grid",
  gap: 8,
};

const hotspotGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 210px), 1fr))",
  gap: 8,
};

const hotspotButtonStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  textAlign: "left",
  padding: 9,
  borderRadius: 8,
  border: "1px solid var(--shell-control-edge)",
  background: "var(--shell-surface-raised)",
  color: "var(--shell-ink)",
  cursor: "pointer",
  fontSize: "var(--shell-meta-size)",
  lineHeight: 1.45,
};

const summaryStyle: CSSProperties = {
  padding: 11,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  fontSize: "var(--shell-meta-size)",
  lineHeight: 1.5,
};

const descriptionStyle: CSSProperties = {
  margin: "5px 0 0",
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
  lineHeight: 1.4,
};

const emptyStyle: CSSProperties = {
  gridColumn: "1 / -1",
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
};

const eyebrowStyle: CSSProperties = {
  fontSize: "var(--shell-meta-size)",
  fontWeight: 900,
  letterSpacing: 0,
  textTransform: "uppercase",
  color: "var(--shell-muted)",
};
