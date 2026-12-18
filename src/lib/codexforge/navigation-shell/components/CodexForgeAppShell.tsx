import { LocalAnchor } from "@/LocalLink";
import type { CSSProperties } from "react";
import { useMemo } from "react";
import { CodexForgeCommandPalette } from "@/lib/codexforge/command-palette/components/CodexForgeCommandPalette";
import { buildCodexForgeProductNavigationRoutes } from "../navigation-product-route-registry";
import { buildCodexForgeNavigationSections } from "../navigation-section-model";
import { buildCodexForgeNavigationSafetyPosture } from "../navigation-safety-posture";
import { buildCodexForgeShellNextActionPlan } from "../navigation-next-action";
import { buildCodexForgeRouteState } from "../navigation-route-state";
import {
  buildCodexForgeNavigationShellSummary,
  summarizeCodexForgeNavigationShellSession,
} from "../navigation-shell-summary";
import type { CodexForgeAppShellProps, CodexForgeNavigationRoute } from "../navigation-shell-types";
import { CodexForgeNextActionDock } from "./CodexForgeNextActionDock";
import { CodexForgeSafetyPostureStrip } from "./CodexForgeSafetyPostureStrip";
import { CodexForgeShellMobileNav } from "./CodexForgeShellMobileNav";
import { CodexForgeSidebar } from "./CodexForgeSidebar";
import { CodexForgeTopbar } from "./CodexForgeTopbar";
import { CodexForgeWorkspaceMap } from "./CodexForgeWorkspaceMap";
import styles from "./CodexForgeShell.module.css";

export function buildCodexForgeShellStableKey(parts: readonly string[]): string {
  return parts.join(":").toLowerCase().replace(/[^a-z0-9:/-]+/g, "-");
}

export function CodexForgeAppShell({
  children,
  activePath,
  workspaceLabel,
  workspaceDescription,
  routeAvailability,
  nextActionContext,
  sidebarMode,
  defaultSidebarCollapsed = false,
  focusMode = false,
  showSidebarBadges,
  showSidebarSafetyNotice,
  showRightRail,
  contentMaxWidth = "wide",
  pageChrome,
  showRouteTray = false,
  routeTrayDefaultOpen = false,
  showHeroRouteChips = false,
  showRightRailRouteGroups = false,
  showSafetyStrip = true,
  pageDensity,
  expandedRoutes,
  routeDetailsLoading,
}: CodexForgeAppShellProps & {
  activePath: string;
  expandedRoutes?: readonly CodexForgeNavigationRoute[];
  routeDetailsLoading?: boolean;
}) {
  const resolvedPath = activePath;
  const routes = useMemo(
    () => expandedRoutes ?? buildCodexForgeProductNavigationRoutes(routeAvailability),
    [expandedRoutes, routeAvailability]
  );
  const activeRouteMatched = useMemo(() => {
    const normalizedPath = resolvedPath.length > 1 && resolvedPath.endsWith("/")
      ? resolvedPath.slice(0, -1)
      : resolvedPath;
    return routes.some((route) =>
      route.href === "/"
        ? normalizedPath === "/"
        : normalizedPath === route.href || normalizedPath.startsWith(`${route.href}/`)
    );
  }, [resolvedPath, routes]);
  const sections = useMemo(() => buildCodexForgeNavigationSections(routes), [routes]);
  const safetyPosture = useMemo(() => buildCodexForgeNavigationSafetyPosture(), []);
  const routeState = useMemo(
    () =>
      buildCodexForgeRouteState({
        pathname: resolvedPath,
        routes,
        safetyPosture,
        workspaceLabel,
      }),
    [resolvedPath, routes, safetyPosture, workspaceLabel]
  );
  const nextActionPlan = useMemo(
    () =>
      buildCodexForgeShellNextActionPlan({
        activeHref: routeState.activeRoute.href,
        routeAvailability,
        ...nextActionContext,
      }),
    [nextActionContext, routeAvailability, routeState.activeRoute.href]
  );
  const sessionSummary = useMemo(
    () =>
      buildCodexForgeNavigationShellSummary({
        routes,
        sections,
        routeState,
        safetyPosture,
        nextAction: nextActionPlan.selected,
      }),
    [nextActionPlan.selected, routeState, routes, safetyPosture, sections]
  );
  const summaryText = summarizeCodexForgeNavigationShellSession(sessionSummary);
  const resolvedChrome = pageChrome ?? (focusMode ? "minimal" : "standard");
  const resolvedDensity = pageDensity ?? (focusMode ? "focus" : "standard");
  const resolvedSidebarMode = defaultSidebarCollapsed ? "collapsed" : sidebarMode ?? "full";
  const resolvedShowSidebarBadges = showSidebarBadges ?? !focusMode;
  const resolvedShowSidebarSafetyNotice = showSidebarSafetyNotice ?? !focusMode;
  const resolvedShowSafetyStrip = showSafetyStrip && !focusMode;
  const resolvedShowRightRail = showRightRail ?? (!focusMode && resolvedChrome !== "minimal");
  const contentLimit = typeof contentMaxWidth === "number" ? contentMaxWidth
    : contentMaxWidth === "standard" ? 1440 : undefined;
  const compactHomeHeader = activeRouteMatched && routeState.activeRoute.href === "/";
  const compactChatHeader = activeRouteMatched && resolvedPath.replace(/\/$/, "") === "/jarvis";
  const hasTwoColumnDeck = resolvedShowRightRail && resolvedDensity !== "focus";

  return (
    <main
      data-codexforge-app-shell="CodexForgeAppShell renders unified navigation shell local-first operator-safe no auto-fix no command execution without approval no file writes without approval preserve latest-message authority Main Pages God Tier UX Upgrade operator-grade navigation review-only UX upgrade"
      className={styles.page}
    >
      <LocalAnchor href="#codexforge-page-content" data-codexforge-skip-link>
        Skip to page content
      </LocalAnchor>
      <div
        className={styles.layout}
        data-sidebar-mode={resolvedSidebarMode}
        data-codexforge-shell-layout="responsive product shell"
        data-codexforge-focus-mode={focusMode ? "focus-mode compact-sidebar workflow-layout right-rail-opt-out readable-sidebar home-grade-unified-shell" : "standard-shell home-grade-unified-shell"}
        data-codexforge-home-grade-unified-shell="UnifiedCodexForgeShell readable sidebar marker no cramped sidebar; CodexForge Primary Navigation, README, and Workspace Layout Upgrade; god-tier product shell consolidation; primary navigation product areas Home / Operator Cockpit Generate Projects Assets Providers Workflows Trading Audit / Runs Settings / Safety Developer / Checkpoints; user action first safety state second evidence audit third technical implementation details last; phase checkpoint routes remain preserved; phase checkpoint routes do not dominate primary navigation"
      >
        <CodexForgeSidebar
          sections={sections}
          activeHref={activeRouteMatched ? routeState.activeRoute.href : ""}
          mode={resolvedSidebarMode}
          showBadges={resolvedShowSidebarBadges}
          showSafetyNotice={resolvedShowSidebarSafetyNotice}
        />
        <div className={styles.mainColumn} style={{ maxWidth: contentLimit }}>
          <CodexForgeTopbar
            routeState={routeState}
            routes={routes}
            workspaceDescription={workspaceDescription}
            routeContextAvailable={activeRouteMatched}
            routeDetailsLoading={routeDetailsLoading}
            compactHome={compactHomeHeader}
            compactChat={compactChatHeader}
            showRouteTray={showRouteTray}
            routeTrayDefaultOpen={routeTrayDefaultOpen}
            showHeroRouteChips={showHeroRouteChips}
            mobileNavigation={<CodexForgeShellMobileNav routes={routes} activeHref={activeRouteMatched ? routeState.activeRoute.href : ""} />}
            commandPalette={<CodexForgeCommandPalette routeAvailability={routeAvailability} searchLabel="Search Vivienne" />}
          />
          {resolvedShowSafetyStrip ? <CodexForgeSafetyPostureStrip posture={safetyPosture} /> : null}
          <div
            className={hasTwoColumnDeck ? `${styles.deck} ${styles.twoColumnDeck}` : styles.deck}
            data-codexforge-shell-deck={resolvedShowRightRail ? "with-right-rail" : "single-column"}
          >
            <div
              id="codexforge-page-content"
              tabIndex={-1}
              className={styles.content}
              data-codexforge-shell-content-key={buildCodexForgeShellStableKey([activeRouteMatched ? routeState.activeRoute.href : resolvedPath, routeState.activeGroup])}
            >
              {children}
            </div>
            {resolvedShowRightRail ? (
            <aside style={sideRail} data-codexforge-right-rail="page-specific context only; route groups hidden by default; workflow pages can opt out of right rail route groups">
              <CodexForgeNextActionDock action={nextActionPlan.selected} />
              {showRightRailRouteGroups ? (
                <CodexForgeWorkspaceMap sections={sections} activeHref={routeState.activeRoute.href} />
              ) : null}
              <section style={sessionPanel}>
                <span style={sessionLabel}>Shell summary</span>
                <p style={sessionText}>{summaryText}</p>
              </section>
            </aside>
            ) : null}
          </div>
        </div>
      </div>
    </main>
  );
}

export const UnifiedCodexForgeShell = CodexForgeAppShell;

const safeBodyText: CSSProperties = {
  minWidth: 0,
  maxWidth: "100%",
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

const sideRail: CSSProperties = {
  display: "grid",
  gap: "var(--shell-gap)",
  minWidth: 0,
};

const sessionPanel: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
  borderRadius: "var(--shell-radius)",
  display: "grid",
  gap: 6,
  minWidth: 0,
  padding: 12,
};

const sessionLabel: CSSProperties = {
  color: "var(--shell-ink)",
  fontSize: "var(--shell-meta-size)",
  fontWeight: 700,
  lineHeight: 1.35,
};

const sessionText: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
  lineHeight: 1.5,
  margin: 0,
  ...safeBodyText,
};
