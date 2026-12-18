"use client";

import type { CSSProperties } from "react";
import { CommandPaletteShortcutHint } from "./CommandPaletteShortcutHint";

export function CommandPaletteTrigger({ onOpen, searchLabel }: { onOpen: () => void; searchLabel?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-codexforge-command-palette-trigger="CommandPaletteTrigger renders Command Palette Ctrl+K Cmd+K"
      style={trigger}
      aria-label={searchLabel ?? "Open Command Palette"}
      aria-keyshortcuts="Control+K Meta+K"
    >
      <span style={label}>{searchLabel ?? "Command Palette"}</span>
      <CommandPaletteShortcutHint compact />
    </button>
  );
}

const trigger: CSSProperties = {
  alignItems: "center",
  border: "1px solid var(--shell-active-edge)",
  background: "var(--shell-active)",
  borderRadius: "var(--shell-radius)",
  color: "var(--shell-ink)",
  cursor: "pointer",
  display: "inline-flex",
  flexWrap: "wrap",
  gap: 8,
  justifyContent: "space-between",
  minHeight: "var(--shell-target-size)",
  minWidth: 0,
  padding: "9px 10px",
};

const label: CSSProperties = {
  fontSize: "var(--shell-text-size)",
  fontWeight: 720,
  lineHeight: 1.4,
  overflowWrap: "anywhere",
};
