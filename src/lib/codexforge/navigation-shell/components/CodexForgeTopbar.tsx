import type { CSSProperties, ReactNode } from "react";
import type { CodexForgeNavigationReadiness, CodexForgeRouteState } from "../navigation-shell-types";
import { CodexForgeRouteSwitcher } from "./CodexForgeRouteSwitcher";
import { CodexForgeShellBreadcrumbs } from "./CodexForgeShellBreadcrumbs";
import type { CodexForgeNavigationRoute } from "../navigation-shell-types";
import { CODEXFORGE_PRIMARY_PRODUCT_AREAS } from "../primary-product-area-model";
import styles from "./CodexForgeShell.module.css";

const routeReadinessLabels: Record<CodexForgeNavigationReadiness, string> = {
  available: "Available",
  "review-required": "Review required",
  "preview-only": "Preview only",
  blocked: "Blocked",
};

export function CodexForgeTopbar({
  routeState,
  routes,
  workspaceDescription,
  showRouteTray = false,
  routeTrayDefaultOpen = false,
  showHeroRouteChips = false,
  routeContextAvailable = true,
  routeDetailsLoading = false,
  compactHome = false,
  compactChat = false,
  mobileNavigation,
  commandPalette,
}: {
  routeState: CodexForgeRouteState;
  routes: readonly CodexForgeNavigationRoute[];
  workspaceDescription?: string;
  showRouteTray?: boolean;
  routeTrayDefaultOpen?: boolean;
  showHeroRouteChips?: boolean;
  routeContextAvailable?: boolean;
  routeDetailsLoading?: boolean;
  compactHome?: boolean;
  compactChat?: boolean;
  mobileNavigation?: ReactNode;
  commandPalette?: ReactNode;
}) {
  const normalProductArea = CODEXFORGE_PRIMARY_PRODUCT_AREAS.find(
    (area) => area.href === routeState.activeRoute.href
  );
  const readinessLabel = routeDetailsLoading ? "Loading route details" : !routeContextAvailable
    ? "Route unavailable"
    : normalProductArea
    ? normalCapabilityLabel(normalProductArea.capabilityState)
    : routeReadinessLabels[routeState.activeRoute.readiness];
  const subtitleText = routeDetailsLoading ? workspaceDescription : routeContextAvailable
    ? workspaceDescription ?? normalProductArea?.summary ?? routeState.activeRoute.description
    : "This page is unavailable. Continue from Home or Vivienne Chat.";
  const workspaceTitle = routeState.activeRoute.href === "/jarvis" && routeState.workspaceLabel === "Vivienne Command Center"
    ? "Vivienne Chat" : routeState.workspaceLabel;
  const showWorkspaceLabel = workspaceTitle !== routeState.breadcrumbs.at(-1)?.label;

  return (
    <header className={styles.topbar}
      data-codexforge-topbar="CodexForgeTopbar renders route switcher safety posture active route collapsed by default"
      data-codexforge-home-header-controls={compactHome ? "true" : undefined}
      data-topbar-presentation={compactHome ? "home" : compactChat ? "chat" : "workspace"}
    >
      {mobileNavigation}
      <div data-codexforge-topbar-actions="true" className={styles.topbarActions}>
        {commandPalette}
        {showRouteTray ? (
          <details open={routeTrayDefaultOpen} style={routeDetails}>
            <summary style={routeSummary}>Routes</summary>
            <CodexForgeRouteSwitcher routes={routes} activeHref={routeContextAvailable ? routeState.activeRoute.href : ""} />
          </details>
        ) : null}
      </div>
      {!compactHome && <div className={styles.topbarContext}>
        <CodexForgeShellBreadcrumbs
          breadcrumbs={routeContextAvailable ? routeState.breadcrumbs : [{ label: "Vivienne", href: "/" }]}
        />
        {!compactChat && <>
          {(showWorkspaceLabel || readinessLabel !== "Available") && (
            <div style={titleRow}>
              {showWorkspaceLabel && <p style={title}>{workspaceTitle}</p>}
              {readinessLabel !== "Available" && <span style={pill}>{readinessLabel}</span>}
            </div>
          )}
          {subtitleText && <p style={subtitle}>{subtitleText}</p>}
          {showHeroRouteChips ? (
            <div style={demotedChipsNotice}>
              Route chips are available from the Command Palette or optional Routes disclosure.
            </div>
          ) : null}
        </>}
      </div>}
    </header>
  );
}

function normalCapabilityLabel(state: (typeof CODEXFORGE_PRIMARY_PRODUCT_AREAS)[number]["capabilityState"]): string {
  if (state === "working") return "Available";
  if (state === "partial") return "Available with limits";
  if (state === "review-only") return "Review only";
  return "Research only";
}

const safeText: CSSProperties = {
  minWidth: 0,
  overflowWrap: "anywhere",
};

const titleRow: CSSProperties = {
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: 8,
  minWidth: 0,
};

const title: CSSProperties = {
  color: "var(--shell-ink)",
  fontSize: "1rem",
  fontWeight: 700,
  lineHeight: 1.35,
  margin: 0,
  ...safeText,
};

const subtitle: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "var(--shell-text-size)",
  lineHeight: 1.5,
  margin: 0,
  maxWidth: "70ch",
  ...safeText,
};

const pill: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-sunken)",
  borderRadius: 999,
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
  fontWeight: 600,
  lineHeight: 1.3,
  padding: "4px 9px",
  ...safeText,
};

const routeDetails: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  borderRadius: "var(--shell-radius)",
  color: "var(--shell-ink)",
  width: 220,
  maxWidth: "100%",
};

const routeSummary: CSSProperties = {
  cursor: "pointer",
  fontSize: "var(--shell-text-size)",
  fontWeight: 600,
  lineHeight: 1.4,
  minHeight: "var(--shell-target-size)",
  padding: "11px 12px",
};

const demotedChipsNotice: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
  lineHeight: 1.4,
  ...safeText,
};
