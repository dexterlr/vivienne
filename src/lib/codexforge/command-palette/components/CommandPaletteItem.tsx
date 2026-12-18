"use client";

import type { CSSProperties } from "react";
import { useEffect, useRef } from "react";
import type { CodexForgeCommand } from "../command-palette-types";

export function CommandPaletteItem({
  command,
  selected,
  onSelect,
}: {
  command: CodexForgeCommand;
  selected: boolean;
  onSelect: (command: CodexForgeCommand) => void;
}) {
  const disabled = Boolean(command.disabledReason);
  const itemRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (selected) itemRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <button
      ref={itemRef}
      id={`codexforge-command-${command.id}`}
      role="option"
      aria-selected={selected}
      type="button"
      disabled={disabled}
      onClick={() => onSelect(command)}
      data-codexforge-command-palette-item="CommandPaletteItem renders route actions navigate only copy actions copy text only"
      style={{
        ...item,
        ...(selected ? selectedItem : null),
        ...(disabled ? disabledItem : null),
      }}
    >
      <span style={itemMain}>
        <span style={title}>{command.label}</span>
        <span style={description}>{command.disabledReason ?? command.description}</span>
      </span>
      <span style={meta}>{command.kind}</span>
    </button>
  );
}

const item: CSSProperties = {
  alignItems: "start",
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  borderRadius: "var(--shell-radius)",
  color: "var(--shell-ink)",
  cursor: "pointer",
  display: "grid",
  gap: 10,
  gridTemplateColumns: "minmax(0, 1fr) auto",
  minHeight: "var(--shell-target-size)",
  minWidth: 0,
  padding: 11,
  textAlign: "left",
  width: "100%",
};

const selectedItem: CSSProperties = {
  borderColor: "var(--shell-active-edge)",
  background: "var(--shell-active)",
};

const disabledItem: CSSProperties = {
  cursor: "not-allowed",
  opacity: 0.76,
};

const itemMain: CSSProperties = {
  display: "grid",
  gap: 4,
  minWidth: 0,
};

const title: CSSProperties = {
  fontSize: "var(--shell-text-size)",
  fontWeight: 720,
  lineHeight: 1.4,
  overflowWrap: "anywhere",
};

const description: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "0.875rem",
  lineHeight: 1.5,
  overflowWrap: "anywhere",
};

const meta: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  borderRadius: 6,
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
  fontWeight: 650,
  maxWidth: "6.5rem",
  overflowWrap: "anywhere",
  padding: "4px 6px",
  textTransform: "uppercase",
};
