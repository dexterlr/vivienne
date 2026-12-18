"use client";

import { installedPage } from "@/installed-pages";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildCodexForgeCommandGroups } from "../command-groups";
import type { CodexForgeCommand, CodexForgeCommandRouteAvailability } from "../command-palette-types";
import { searchCodexForgeCommands } from "../command-search";
import { buildCodexForgeCommandSafetyReport } from "../command-safety";
import { buildCodexForgeCommandShortcuts } from "../command-shortcuts";
import { CommandPaletteEmptyState } from "./CommandPaletteEmptyState";
import { CommandPaletteFooter } from "./CommandPaletteFooter";
import { CommandPaletteGroup } from "./CommandPaletteGroup";
import { CommandPaletteOverlay } from "./CommandPaletteOverlay";
import { CommandPaletteSafetyPanel } from "./CommandPaletteSafetyPanel";
import { CommandPaletteSearchBox } from "./CommandPaletteSearchBox";
import { CommandPaletteTrigger } from "./CommandPaletteTrigger";

export function buildCodexForgeCommandPaletteStableKey(parts: readonly string[]): string {
  return parts.join(":").toLowerCase().replace(/[^a-z0-9:/-]+/g, "-");
}

export function CodexForgeCommandPalette({
  routeAvailability,
  searchLabel,
}: {
  routeAvailability?: CodexForgeCommandRouteAvailability;
  searchLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<typeof import("../command-catalog") | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const paletteRootRef = useRef<HTMLDivElement>(null);
  const paletteOpenRef = useRef(false);
  const returnFocusTargetRef = useRef<HTMLElement | null>(null);
  const fallbackFocusTargetRef = useRef<HTMLElement | null>(null);
  const commands = useMemo(
    () => catalog?.buildCodexForgeCommands({ routeAvailability, includeEducationalBlockedCommands: false }).filter(item => item.href && installedPage(item.href)) ?? [],
    [catalog, routeAvailability]
  );
  const trimmedQuery = query.trimStart();
  const developerSearch = trimmedQuery.toLowerCase().startsWith("dev:");
  const effectiveQuery = developerSearch ? trimmedQuery.slice(4).trimStart() : query;
  const searchableCommands = useMemo(
    () => commands.filter((command) =>
      developerSearch ? command.group !== "User features" : command.group === "User features"
    ),
    [commands, developerSearch]
  );
  const results = useMemo(() => {
    return searchCodexForgeCommands(searchableCommands, effectiveQuery, developerSearch ? 60 : 12);
  }, [developerSearch, effectiveQuery, searchableCommands]);
  const rankedCommands = useMemo(() => results.map((result) => result.command), [results]);
  const groups = useMemo(
    () => buildCodexForgeCommandGroups(rankedCommands, effectiveQuery.trim() ? "search" : "priority"),
    [effectiveQuery, rankedCommands]
  );
  const visibleCommands = useMemo(() => groups.flatMap((group) => group.commands), [groups]);
  const safetyReport = useMemo(
    () => buildCodexForgeCommandSafetyReport(searchableCommands),
    [searchableCommands]
  );
  const shortcuts = useMemo(() => buildCodexForgeCommandShortcuts(), []);
  const summary = useMemo(
    () => catalog?.buildCodexForgeCommandPaletteSummary(searchableCommands),
    [catalog, searchableCommands]
  );
  const selectedCommand = visibleCommands[selectedIndex];

  const loadCatalog = useCallback(() => {
    setLoadFailed(false);
    void import("../command-catalog").then(setCatalog, () => setLoadFailed(true));
  }, []);

  const openPalette = useCallback(() => {
    if (paletteOpenRef.current) return;
    const activeElement = document.activeElement;
    returnFocusTargetRef.current = activeElement instanceof HTMLElement ? activeElement : null;
    fallbackFocusTargetRef.current = paletteRootRef.current?.querySelector<HTMLElement>(
      "[data-codexforge-command-palette-trigger]"
    ) ?? null;
    paletteOpenRef.current = true;
    setOpen(true);
    if (!catalog) loadCatalog();
  }, [catalog, loadCatalog]);

  const closePalette = useCallback(() => {
    paletteOpenRef.current = false;
    setOpen(false);
    setQuery("");
    setSelectedIndex(0);
    setCopiedLabel(null);
  }, []);

  const selectCommand = useCallback((command: CodexForgeCommand) => {
    if (command.disabledReason) return;
    if (command.copyPayload) {
      void navigator.clipboard
        ?.writeText(command.copyPayload)
        .then(() => setCopiedLabel(command.label))
        .catch(() => setCopiedLabel(null));
    } else if (command.href) {
      window.location.assign(command.href);
    }
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openPalette();
      }
      if (event.key === "Escape") {
        closePalette();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closePalette, openPalette]);

  useEffect(() => {
    if (!open) return;
    function onPaletteKeyDown(event: KeyboardEvent) {
      const searchHasFocus =
        event.target instanceof HTMLInputElement &&
        event.target.hasAttribute("data-codexforge-command-palette-search-box");
      if (!searchHasFocus) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((current) => Math.min(current + 1, Math.max(visibleCommands.length - 1, 0)));
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((current) => Math.max(current - 1, 0));
      }
      if (event.key === "Enter" && selectedCommand) {
        event.preventDefault();
        selectCommand(selectedCommand);
      }
    }

    window.addEventListener("keydown", onPaletteKeyDown);
    return () => window.removeEventListener("keydown", onPaletteKeyDown);
  }, [open, selectCommand, selectedCommand, visibleCommands.length]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (selectedIndex >= visibleCommands.length) setSelectedIndex(0);
  }, [selectedIndex, visibleCommands.length]);

  return (
    <div
      ref={paletteRootRef}
      data-codexforge-command-palette="CodexForgeCommandPalette renders Command Palette Ctrl+K Cmd+K Escape no command execution without approval no file writes without approval preserve latest-message authority Main Pages God Tier UX Upgrade premium command center review-only UX upgrade"
      style={root}
    >
      <CommandPaletteTrigger onOpen={openPalette} searchLabel={searchLabel} />
      {open ? (
        <CommandPaletteOverlay
          fallbackFocusTarget={fallbackFocusTargetRef.current}
          onClose={closePalette}
          returnFocusTarget={returnFocusTargetRef.current}
          searchLabel={searchLabel}
        >
          <div style={header}>
            <div style={titleBlock}>
              {!searchLabel && <span style={eyebrow}>Global Command Palette</span>}
              <h2 style={title}>{searchLabel ?? "Safe command discovery"}</h2>
              {catalog && summary && <p style={summaryText}>{catalog.summarizeCodexForgeCommandPaletteSession(summary)}</p>}
            </div>
            <button type="button" onClick={closePalette} style={closeButton} aria-label={searchLabel ? "Close search" : "Close Command Palette"}>
              {searchLabel ? "Close" : "Escape"}
            </button>
          </div>
          <CommandPaletteSearchBox
            value={query}
            onChange={setQuery}
            activeDescendantId={selectedCommand ? `codexforge-command-${selectedCommand.id}` : undefined}
            searchLabel={searchLabel}
          />
          <p id="codexforge-command-palette-search-help" style={searchHelp}>
            {searchLabel ? "Find pages and tools. Type " : "Search normal product areas. Type "}<strong>dev:</strong> to search Developer Diagnostics.
          </p>
          {copiedLabel ? <div role="status" aria-live="polite" style={copyNotice}>{copiedLabel} copied</div> : null}
          {!catalog && (loadFailed ? (
            <div role="alert">
              Commands could not be loaded. <button type="button" onClick={loadCatalog}>Try again</button>
            </div>
          ) : <p role="status">Loading commands…</p>)}
          {catalog && <CommandPaletteSafetyPanel report={safetyReport} />}
          <div id="codexforge-command-palette-results" role="listbox" aria-label="Command palette results" style={list} data-codexforge-command-palette-list-key={buildCodexForgeCommandPaletteStableKey([query || "empty", String(visibleCommands.length)])}>
            {groups.length > 0 ? (
              groups.map((group) => (
                <CommandPaletteGroup
                  key={group.id}
                  group={group}
                  selectedId={selectedCommand?.id}
                  onSelect={selectCommand}
                />
              ))
            ) : catalog ? (
              <CommandPaletteEmptyState />
            ) : null}
          </div>
          <CommandPaletteFooter shortcuts={shortcuts} />
        </CommandPaletteOverlay>
      ) : null}
    </div>
  );
}

const root: CSSProperties = {
  minWidth: 0,
};

const header: CSSProperties = {
  alignItems: "start",
  display: "flex",
  gap: 12,
  justifyContent: "space-between",
  minWidth: 0,
};

const titleBlock: CSSProperties = {
  display: "grid",
  gap: 4,
  minWidth: 0,
};

const eyebrow: CSSProperties = {
  color: "var(--shell-accent)",
  fontSize: "var(--shell-meta-size)",
  fontWeight: 700,
};

const title: CSSProperties = {
  fontSize: "1.375rem",
  lineHeight: 1.22,
  letterSpacing: 0,
  margin: 0,
  overflowWrap: "anywhere",
};

const summaryText: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "0.875rem",
  lineHeight: 1.5,
  margin: 0,
  overflowWrap: "anywhere",
};

const searchHelp: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "0.875rem",
  lineHeight: 1.5,
  margin: 0,
};

const closeButton: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  borderRadius: "var(--shell-radius)",
  color: "var(--shell-ink)",
  cursor: "pointer",
  fontSize: "var(--shell-meta-size)",
  fontWeight: 700,
  flex: "0 0 auto",
  whiteSpace: "nowrap",
  minWidth: "var(--shell-target-size)",
  minHeight: "var(--shell-target-size)",
  padding: "8px 9px",
};

const copyNotice: CSSProperties = {
  border: "1px solid var(--shell-active-edge)",
  background: "var(--shell-active)",
  borderRadius: 8,
  color: "var(--shell-ink)",
  fontSize: 12,
  fontWeight: 900,
  padding: 9,
  overflowWrap: "anywhere",
};

const list: CSSProperties = {
  display: "grid",
  gap: 13,
  maxHeight: "46vh",
  minWidth: 0,
  overflowY: "auto",
  paddingRight: 2,
};
