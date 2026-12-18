"use client";

import type { CSSProperties } from "react";

export function CommandPaletteEmptyState() {
  return (
    <div
      data-codexforge-command-palette-empty-state="CommandPaletteEmptyState renders"
      style={empty}
    >
      <strong style={title}>No matching safe command</strong>
      <p style={body}>
        Try Vivienne, Projects, Files, Patch Review, Validation, Audit, or Safety. Type <strong>dev:</strong> first
        to search Developer Diagnostics.
      </p>
    </div>
  );
}

const empty: CSSProperties = {
  border: "1px dashed var(--shell-control-edge)",
  borderRadius: 8,
  display: "grid",
  gap: 6,
  minWidth: 0,
  padding: 18,
  textAlign: "center",
};

const title: CSSProperties = {
  color: "var(--shell-ink)",
  fontSize: 14,
  overflowWrap: "anywhere",
};

const body: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: 12,
  lineHeight: 1.45,
  margin: 0,
  overflowWrap: "anywhere",
};
