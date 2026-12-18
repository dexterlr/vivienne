"use client";

import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { useEffect, useRef } from "react";

export function CommandPaletteOverlay({
  children,
  fallbackFocusTarget,
  onClose,
  returnFocusTarget,
  searchLabel,
}: {
  children: ReactNode;
  fallbackFocusTarget: HTMLElement | null;
  onClose: () => void;
  returnFocusTarget: HTMLElement | null;
  searchLabel?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const preferred = panelRef.current?.querySelector<HTMLElement>(
        "[data-codexforge-command-palette-search-box]"
      );
      const first = preferred ?? panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      first?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      const restoreTarget = isRestorableFocusTarget(returnFocusTarget)
        ? returnFocusTarget
        : isRestorableFocusTarget(fallbackFocusTarget)
          ? fallbackFocusTarget
          : null;
      restoreTarget?.focus({ preventScroll: true });
    };
  }, [fallbackFocusTarget, returnFocusTarget]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []
    ).filter(
      (element) => !element.hasAttribute("disabled") && element.getAttribute("aria-hidden") !== "true"
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={searchLabel ?? "Vivienne Command Palette"}
      data-codexforge-command-palette-overlay="CommandPaletteOverlay renders"
      style={backdrop}
      onKeyDown={handleKeyDown}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={panelRef} style={panel}>{children}</div>
    </div>
  );
}

const FOCUSABLE_SELECTOR = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isRestorableFocusTarget(target: HTMLElement | null): target is HTMLElement {
  if (
    target === null ||
    target === document.body ||
    !target.isConnected ||
    target.matches(":disabled") ||
    target.getAttribute("aria-disabled") === "true" ||
    target.closest('[inert], [hidden], [aria-hidden="true"]') !== null ||
    target.tabIndex < 0 ||
    target.getClientRects().length === 0
  ) {
    return false;
  }
  const style = window.getComputedStyle(target);
  return style.display !== "none" && style.visibility !== "hidden";
}

const backdrop: CSSProperties = {
  alignItems: "start",
  background: "color-mix(in srgb, var(--background) 82%, transparent)",
  display: "grid",
  inset: 0,
  justifyItems: "center",
  overflowY: "auto",
  padding: "8vh min(4vw, 42px)",
  position: "fixed",
  zIndex: 80,
};

const panel: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
  borderRadius: "var(--shell-radius)",
  boxShadow: "var(--shadow)",
  color: "var(--shell-ink)",
  display: "grid",
  gap: 12,
  maxWidth: 940,
  minWidth: 0,
  padding: 14,
  width: "min(100%, 940px)",
};
