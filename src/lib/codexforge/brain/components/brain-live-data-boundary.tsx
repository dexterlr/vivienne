"use client";

import type { CSSProperties, ReactNode } from "react";
import type {
  CodexForgeBrainPanelDataAdapterResult,
  CodexForgeBrainPanelDataSource,
  CodexForgeBrainPanelDataStatus,
  CodexForgeBrainPanelId,
} from "@/lib/codexforge/brain/runtime";

type BrainLiveDataBoundaryProps = {
  panelId: CodexForgeBrainPanelId;
  panelData?: CodexForgeBrainPanelDataAdapterResult;
  source?: CodexForgeBrainPanelDataSource;
  status?: CodexForgeBrainPanelDataStatus;
  label?: ReactNode;
};

export function BrainLiveDataBoundary({
  panelId,
  panelData,
  source,
  status,
  label,
}: BrainLiveDataBoundaryProps) {
  const effectiveSource = source ?? panelData?.source ?? "unavailable";
  const effectiveStatus = status ?? panelData?.status ?? "unavailable";

  return (
    <span
      data-codexforge-brain-live-data-boundary
      data-codexforge-brain-live-data-panel={panelId}
      data-codexforge-brain-panel-source-live={effectiveSource === "live" ? "true" : undefined}
      data-codexforge-brain-panel-source-fixture={effectiveSource === "fixture" ? "true" : undefined}
      data-codexforge-brain-panel-source-mixed={effectiveSource === "mixed" ? "true" : undefined}
      data-codexforge-brain-panel-source-unavailable={effectiveSource === "unavailable" ? "true" : undefined}
      data-codexforge-brain-panel-data-status={effectiveStatus}
      style={{ ...badgeStyle, borderStyle: effectiveSource === "fixture" ? "dashed" : "solid" }}
      title={`${panelId}: ${effectiveSource} / ${effectiveStatus}`}
    >
      {label ?? `${effectiveSource} / ${effectiveStatus}`}
    </span>
  );
}

const badgeStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  borderRadius: 999,
  padding: "3px 8px",
  border: "1px solid var(--shell-edge)",
  color: "var(--shell-ink)",
  background: "var(--shell-surface-raised)",
  fontSize: 10,
  fontWeight: 900,
  letterSpacing: 0,
  whiteSpace: "nowrap",
  textTransform: "uppercase",
};
