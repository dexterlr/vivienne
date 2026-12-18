"use client";

import type { CSSProperties } from "react";

export function CommandPaletteSearchBox({
  value,
  onChange,
  activeDescendantId,
  searchLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  activeDescendantId?: string;
  searchLabel?: string;
}) {
  return (
    <input
      autoFocus
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={searchLabel ? "Search pages and tools" : "Search routes, safe actions, validation, handoffs"}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded="true"
      aria-activedescendant={activeDescendantId}
      aria-controls="codexforge-command-palette-results"
      aria-describedby="codexforge-command-palette-search-help"
      data-codexforge-command-palette-search-box="CommandPaletteSearchBox renders search supports label keywords"
      style={input}
      aria-label={searchLabel ?? "Search command palette"}
    />
  );
}

const input: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
  borderRadius: "var(--shell-radius)",
  color: "var(--shell-ink)",
  fontSize: "1rem",
  fontWeight: 550,
  lineHeight: 1.5,
  minHeight: "var(--shell-target-size)",
  minWidth: 0,
  padding: "13px 14px",
  width: "100%",
};
