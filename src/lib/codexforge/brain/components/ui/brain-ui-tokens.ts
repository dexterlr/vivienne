import type { CSSProperties } from "react";

export type BrainTone = {
  label: string;
  border: string;
  background: string;
  color: string;
  accent: string;
};

export const BRAIN_UI_TOKENS = {
  radius: {
    panel: 8,
    control: 8,
    pill: 999,
  },
  color: {
    shell: "var(--shell-sunken)",
    panel: "var(--shell-surface)",
    panelStrong: "var(--shell-surface-raised)",
    panelSoft: "var(--shell-surface-raised)",
    border: "var(--shell-control-edge)",
    borderSoft: "var(--shell-edge)",
    text: "var(--shell-ink)",
    textMuted: "var(--shell-muted)",
    textSubtle: "var(--shell-muted)",
    cyan: "var(--shell-accent)",
    green: "var(--shell-success)",
    amber: "var(--shell-warning)",
    red: "var(--shell-danger)",
  },
  shadow: {
    shell: "var(--shadow)",
    panel: "0 18px 60px rgb(0 0 0 / 22%)",
  },
  spacing: {
    compact: 10,
    comfortable: 14,
    dense: 8,
  },
} as const;

export const BRAIN_PANEL_SURFACE_STYLES = {
  shell: {
    display: "grid",
    gap: 14,
    padding: 16,
    borderRadius: BRAIN_UI_TOKENS.radius.panel,
    border: `1px solid ${BRAIN_UI_TOKENS.color.border}`,
    background: BRAIN_UI_TOKENS.color.shell,
    color: BRAIN_UI_TOKENS.color.text,
    boxShadow: BRAIN_UI_TOKENS.shadow.shell,
    minWidth: 0,
  } satisfies CSSProperties,
  panel: {
    display: "grid",
    gap: 14,
    padding: 16,
    borderRadius: BRAIN_UI_TOKENS.radius.panel,
    border: `1px solid ${BRAIN_UI_TOKENS.color.border}`,
    background: "var(--shell-surface)",
    boxShadow: BRAIN_UI_TOKENS.shadow.panel,
    minWidth: 0,
  } satisfies CSSProperties,
  panelSubtle: {
    display: "grid",
    gap: 10,
    padding: 12,
    borderRadius: BRAIN_UI_TOKENS.radius.panel,
    border: `1px solid ${BRAIN_UI_TOKENS.color.borderSoft}`,
    background: BRAIN_UI_TOKENS.color.panelSoft,
    minWidth: 0,
  } satisfies CSSProperties,
  callout: {
    padding: 11,
    borderRadius: BRAIN_UI_TOKENS.radius.control,
    border: "1px solid var(--shell-edge)",
    background: "var(--shell-surface-raised)",
    color: BRAIN_UI_TOKENS.color.green,
    fontSize: 12,
    lineHeight: 1.5,
  } satisfies CSSProperties,
} as const;

export const BRAIN_PANEL_TEXT_STYLES = {
  eyebrow: {
    fontSize: 10,
    fontWeight: 900,
    letterSpacing: 0,
    textTransform: "uppercase",
    color: "var(--shell-ink)",
  } satisfies CSSProperties,
  title: {
    margin: "4px 0 0",
    fontSize: 18,
    lineHeight: 1.2,
  } satisfies CSSProperties,
  copy: {
    margin: 0,
    color: BRAIN_UI_TOKENS.color.textMuted,
    fontSize: 12,
    lineHeight: 1.5,
  } satisfies CSSProperties,
  mono: {
    fontFamily: "var(--font-geist-mono), ui-monospace, SFMono-Regular, monospace",
  } satisfies CSSProperties,
} as const;

export const BRAIN_PANEL_BADGE_STYLES = {
  base: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: BRAIN_UI_TOKENS.radius.pill,
    padding: "3px 8px",
    fontSize: 10,
    fontWeight: 900,
    lineHeight: 1.2,
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  readOnly: {
    border: "1px solid var(--shell-edge)",
    background: "var(--shell-surface-raised)",
    color: BRAIN_UI_TOKENS.color.green,
  } satisfies CSSProperties,
  keyboard: {
    border: "1px solid var(--shell-edge)",
    background: "var(--shell-surface-raised)",
    color: "var(--shell-ink)",
  } satisfies CSSProperties,
} as const;

const SEVERITY_TONES: Record<string, BrainTone> = {
  critical: {
    label: "critical",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: BRAIN_UI_TOKENS.color.red,
    accent: "var(--shell-ink)",
  },
  high: {
    label: "high",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: BRAIN_UI_TOKENS.color.amber,
    accent: "var(--shell-ink)",
  },
  medium: {
    label: "medium",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: "var(--shell-ink)",
    accent: "var(--shell-ink)",
  },
  low: {
    label: "low",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: "var(--shell-muted)",
    accent: "var(--shell-muted)",
  },
};

const STATUS_TONES: Record<string, BrainTone> = {
  ready: {
    label: "ready",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: BRAIN_UI_TOKENS.color.green,
    accent: "var(--shell-ink)",
  },
  active: {
    label: "active",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: "var(--shell-ink)",
    accent: "var(--shell-ink)",
  },
  "read-only": {
    label: "read-only",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: BRAIN_UI_TOKENS.color.green,
    accent: "var(--shell-ink)",
  },
  warming: {
    label: "warming",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: BRAIN_UI_TOKENS.color.amber,
    accent: "var(--shell-ink)",
  },
  blocked: {
    label: "blocked",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: BRAIN_UI_TOKENS.color.red,
    accent: "var(--shell-ink)",
  },
  unavailable: {
    label: "unavailable",
    border: "var(--shell-control-edge)",
    background: "var(--shell-surface-raised)",
    color: "var(--shell-muted)",
    accent: "var(--shell-muted)",
  },
};

export function getBrainSeverityTone(severity?: string | null): BrainTone {
  const key = severity?.toLowerCase() ?? "";
  return SEVERITY_TONES[key] ?? SEVERITY_TONES.low;
}

export function getBrainStatusTone(status?: string | null): BrainTone {
  const key = status?.toLowerCase() ?? "";
  return STATUS_TONES[key] ?? STATUS_TONES.active;
}
