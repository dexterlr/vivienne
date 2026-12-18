"use client";

import Link from "@/LocalLink";
import { usePathname } from "next/navigation";
import type { CSSProperties } from "react";
import { CODEXFORGE_ROUTES, getCodexForgeRoute } from "./codexforge-routes";

type CodexForgeGlobalNavProps = {
  compact?: boolean;
};

export function CodexForgeGlobalNav({ compact = false }: CodexForgeGlobalNavProps) {
  const pathname = usePathname() ?? "/";
  const activeRoute = getCodexForgeRoute(pathname);
  const primaryRoutes = CODEXFORGE_ROUTES.filter(
    (route) => route.showInGlobalNav && route.priority === "primary"
  );
  const secondaryRoutes = CODEXFORGE_ROUTES.filter(
    (route) => route.showInGlobalNav && route.priority === "secondary"
  );

  function renderRoutePill(route: (typeof CODEXFORGE_ROUTES)[number]) {
    const active = activeRoute?.path === route.path;

    return (
      <Link
        key={route.path}
        href={route.path}
        title={route.description}
        aria-current={active ? "page" : undefined}
        style={active ? activeRoutePill : routePill}
      >
        <span style={routeLabel}>{compact ? route.shortLabel : route.label}</span>
      </Link>
    );
  }

  return (
    <nav
      aria-label="Vivienne global navigation"
      data-codexforge-global-nav
      style={{
        ...navShell,
        padding: compact ? "8px 10px" : "10px 12px",
      }}
    >
      <Link href="/" style={brandLink} aria-label="Vivienne home">
        <span aria-hidden="true" style={brandMark}>V</span>
        <span style={brandText}>
          <span style={brandTitle}>Vivienne</span>
          <span style={brandSubtitle}>AI operating system</span>
        </span>
      </Link>

      <div style={routeWrap}>
        <div aria-label="Primary Vivienne routes" style={primaryRouteGroup}>
          {primaryRoutes.map(renderRoutePill)}
        </div>
        <span aria-hidden="true" style={routeDivider} />
        <div aria-label="Secondary Vivienne routes" style={secondaryRouteGroup}>
          {secondaryRoutes.map(renderRoutePill)}
        </div>
      </div>

      <div style={statusPill}>local-first / preview-safe / approval-gated</div>
    </nav>
  );
}

const safeText: CSSProperties = {
  minWidth: 0,
  maxWidth: "100%",
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

const navShell: CSSProperties = {
  width: "100%",
  maxWidth: "100%",
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
  borderRadius: 10,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-sunken)",
  color: "var(--shell-ink)",
  fontFamily: "var(--font-sans)",
  ...safeText,
};

const brandLink: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 7,
  color: "var(--shell-ink)",
  textDecoration: "none",
  minWidth: "max-content",
  flex: "0 0 auto",
};

const brandMark: CSSProperties = {
  display: "grid",
  placeItems: "center",
  color: "var(--shell-accent-ink)",
  fontWeight: 750,
  width: 22,
  height: 22,
  borderRadius: 7,
  flex: "0 0 auto",
  background: "var(--shell-accent)",
};

const brandText: CSSProperties = {
  display: "grid",
  gap: 2,
  lineHeight: 1.1,
  ...safeText,
};

const brandTitle: CSSProperties = {
  fontSize: 13,
  fontWeight: 760,
  letterSpacing: 0,
  ...safeText,
};

const brandSubtitle: CSSProperties = {
  fontSize: 12,
  color: "var(--shell-muted)",
  ...safeText,
};

const routeWrap: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  flexWrap: "wrap",
  flex: "1 1 520px",
  minWidth: 0,
  maxWidth: "100%",
};

const routeGroupBase: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 4,
  flexWrap: "wrap",
  minWidth: 0,
  maxWidth: "100%",
};

const primaryRouteGroup: CSSProperties = {
  ...routeGroupBase,
  flex: "0 1 auto",
};

const secondaryRouteGroup: CSSProperties = {
  ...routeGroupBase,
  flex: "0 1 auto",
};

const routeDivider: CSSProperties = {
  width: 1,
  height: 18,
  flex: "0 0 auto",
  background: "var(--shell-edge)",
};

const routePillBase: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  minWidth: 0,
  maxWidth: "100%",
  minHeight: "var(--shell-target-size)",
  padding: "4px 8px",
  borderRadius: 999,
  textDecoration: "none",
  fontSize: 12,
  lineHeight: 1.15,
  fontWeight: 620,
  border: "1px solid transparent",
  transition:
    "border-color 160ms ease, background 160ms ease, color 160ms ease, box-shadow 160ms ease",
  ...safeText,
};

const routePill: CSSProperties = {
  ...routePillBase,
  color: "var(--shell-muted)",
  background: "var(--shell-surface)",
};

const activeRoutePill: CSSProperties = {
  ...routePillBase,
  color: "var(--shell-accent)",
  border: "1px solid var(--shell-active-edge)",
  background: "var(--shell-active)",
};

const routeLabel: CSSProperties = {
  ...safeText,
};

const statusPill: CSSProperties = {
  padding: "4px 8px",
  borderRadius: 999,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
  color: "var(--shell-muted)",
  fontSize: 12,
  fontWeight: 620,
  letterSpacing: 0,
  flex: "0 1 auto",
  ...safeText,
};
