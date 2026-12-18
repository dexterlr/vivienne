"use client";

import { useMemo, useState, type CSSProperties } from "react";
import type { CodexForgeBrainGraph } from "@/lib/codexforge/brain/graph";
import {
  buildKnowledgeTopology,
  selectTopologyHotspots,
  type CodexForgeKnowledgeClusterNode,
} from "@/lib/codexforge/brain/runtime";
import { BrainTopologyInspector } from "./brain-topology-inspector";
import { BrainTopologyLegend, topologyIntensityTone, topologySignals } from "./brain-topology-legend";
import { BrainReadOnlyBadge, BrainSectionHeader } from "./ui";

type BrainKnowledgeTopologyPanelProps = {
  graph: CodexForgeBrainGraph;
};

export function BrainKnowledgeTopologyPanel({ graph }: BrainKnowledgeTopologyPanelProps) {
  const topology = useMemo(() => buildKnowledgeTopology({ graph, now: graph.meta.updatedAt }), [graph]);
  const hotspots = useMemo(
    () => selectTopologyHotspots(topology, 6) as CodexForgeKnowledgeClusterNode[],
    [topology]
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = topology.clusters.find((cluster) => cluster.id === selectedId) ?? hotspots[0] ?? null;
  const layoutLookup = Object.fromEntries(topology.layout.map((point) => [point.id, point]));

  return (
    <section data-codexforge-brain-knowledge-topology-panel style={panelStyle}>
      <BrainSectionHeader
        eyebrow="Knowledge topology"
        title="Cluster graph and cognitive lanes"
        description="Records are grouped by their content. Line weights show the calculated strength of each relationship."
        status={<BrainReadOnlyBadge label="read-only deterministic" />}
      />

      <div data-codexforge-brain-topology-summary style={summaryStyle}>
        {topology.summary.text} Next safe action: {topology.summary.nextSafeAction}
      </div>

      <div style={layoutStyle}>
        <div style={mainStyle}>
          <BrainTopologyLegend />

          <div style={mapStyle}>
            <svg viewBox="0 0 480 340" role="group" aria-label="CodexForge knowledge topology" style={svgStyle}>
              {topology.edges.map((edge) => {
                const from = layoutLookup[edge.from];
                const to = layoutLookup[edge.to];
                if (!from || !to) return null;
                return (
                  <line
                    key={edge.id}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    stroke="var(--shell-control-edge)"
                    strokeWidth={1 + edge.weight * 3}
                    data-codexforge-brain-topology-edge
                  />
                );
              })}

              {topology.layout.map((point) => {
                const cluster = topology.clusters.find((item) => item.id === point.id);
                if (!cluster) return null;
                const active = selected?.id === cluster.id;
                const kind = topologySignals[cluster.kind];
                return (
                  <g key={point.id} data-codexforge-brain-topology-node role="button" tabIndex={0}
                    aria-label={cluster.label + " · " + kind.label} aria-pressed={active}
                    style={{ cursor: "pointer" }} onClick={() => setSelectedId(cluster.id)}
                    onKeyDown={event => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      setSelectedId(cluster.id);
                    }}>
                    <title>{cluster.label} · {kind.label}</title>
                    {active && <circle cx={point.x} cy={point.y} r={point.radius + 5}
                      fill="none" stroke="var(--shell-ink)" strokeWidth={2} />}
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r={point.radius}
                      fill={topologyIntensityTone(point.weight)}
                    />
                    <text x={point.x} y={point.y} textAnchor="middle" dominantBaseline="central"
                      fill="var(--shell-accent-ink)" fontFamily="var(--font-mono)" fontSize="13" fontWeight="700">
                      {kind.short}
                    </text>
                    {active ? (
                      <text x={point.x} y={point.y + point.radius + 18} textAnchor="middle" fill="var(--shell-ink)" fontSize="12" fontWeight="700">
                        {point.label.length > 28 ? `${point.label.slice(0, 25)}...` : point.label}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </svg>
          </div>

          <section style={clusterGridStyle}>
            {topology.clusters.map((cluster) => (
              <button
                key={cluster.id}
                type="button"
                data-codexforge-brain-topology-hotspot
                aria-pressed={selected?.id === cluster.id}
                onClick={() => setSelectedId(cluster.id)}
                style={{
                  ...clusterStyle,
                  borderInlineStart: selected?.id === cluster.id ? "4px solid var(--shell-ink)" : undefined,
                }}
              >
                <strong>{cluster.label}</strong>
                <span>{cluster.kind} / weight {cluster.weight.toFixed(2)} / density {cluster.density.toFixed(2)}</span>
              </button>
            ))}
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

const mapStyle: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  borderRadius: 8,
  background: "var(--shell-sunken)",
  overflow: "hidden",
};

const svgStyle: CSSProperties = {
  display: "block",
  width: "100%",
  minHeight: 300,
};

const clusterGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
  gap: 8,
};

const clusterStyle: CSSProperties = {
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
