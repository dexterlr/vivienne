import type { CSSProperties } from "react";
import type { CodexForgeTopologySignalKind } from "@/lib/codexforge/brain/runtime";

export const topologySignals = {
  memory: { label: "Memory", short: "ME" },
  concept: { label: "Concept", short: "CO" },
  task: { label: "Task", short: "TA" },
  execution: { label: "Execution", short: "EX" },
  risk: { label: "Risk", short: "RI" },
  file: { label: "File", short: "FI" },
  architecture: { label: "Architecture", short: "AR" },
  agent: { label: "Agent", short: "AG" },
  prediction: { label: "Prediction", short: "PR" },
  contradiction: { label: "Contradiction", short: "CT" },
  recovery: { label: "Recovery", short: "RE" },
} satisfies Record<CodexForgeTopologySignalKind, { label: string; short: string }>;

export function topologyIntensityTone(intensity: number) {
  return `color-mix(in srgb, var(--shell-muted), var(--shell-ink) ${Math.round(intensity * 100)}%)`;
}

export function BrainTopologyLegend() {
  return (
    <aside data-codexforge-brain-topology-legend style={legendStyle}>
      <div style={eyebrowStyle}>Topology legend</div>
      <div style={gridStyle}>
        {Object.values(topologySignals).map((signal) => (
          <span key={signal.short} style={itemStyle}>
            <strong style={typeStyle}>{signal.short}</strong>
            {signal.label}
          </span>
        ))}
      </div>
      <div style={scaleStyle}>
        <span>Low intensity</span>
        <span style={barStyle} />
        <span>High intensity</span>
      </div>
    </aside>
  );
}

const legendStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  padding: 12,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
};

const gridStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 7,
};

const itemStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "5px 7px",
  borderRadius: 999,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-sunken)",
  fontSize: "var(--shell-meta-size)",
  color: "var(--shell-ink)",
};

const typeStyle: CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontWeight: 700,
  color: "var(--shell-muted)",
};

const scaleStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto minmax(80px, 1fr) auto",
  gap: 8,
  alignItems: "center",
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
};

const barStyle: CSSProperties = {
  height: 6,
  borderRadius: 999,
  background: "linear-gradient(90deg, var(--shell-muted), var(--shell-ink))",
};

const eyebrowStyle: CSSProperties = {
  fontSize: "var(--shell-meta-size)",
  fontWeight: 900,
  letterSpacing: 0,
  textTransform: "uppercase",
  color: "var(--shell-muted)",
};
