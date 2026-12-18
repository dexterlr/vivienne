"use client";

import type { MouseEvent } from "react";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell";
import { NormalProductFrame, TradingResearchPanel } from "@/lib/codexforge/normal-product";
import { tradingWorkspaceHref } from "@/lib/codexforge/trading-research/daily-brief-types";
import { TraderBuilderChat } from "./TraderBuilderChat";
import { TradingPracticePanel } from "./TradingPracticePanel";
import { TradingLiveConnection } from "./TradingLiveConnection";
import styles from "./TradingLanding.module.css";

const tradingPath = "/jarvis-trading";

function focusTradingSection(event: MouseEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("[data-codexforge-normal-product-actions] a[href]");
  if (!link || link.origin !== window.location.origin || link.pathname !== window.location.pathname || !link.hash) return;
  const destination = document.getElementById(link.hash.slice(1));
  if (!destination) return;

  event.preventDefault();
  // Keep the current conversation or brief and move keyboard focus with the scroll.
  if (window.location.hash !== link.hash) window.location.hash = link.hash;
  if (destination.id === "trader-builder") {
    const composer = destination.querySelector<HTMLTextAreaElement>('textarea:is(#trader-builder-message, [id$="-followup"]):enabled:not([readonly])');
    composer?.focus({ preventScroll: true });
    if (composer && document.activeElement === composer) {
      composer.scrollIntoView({ block: "center" });
      return;
    }
  }
  if (!destination.hasAttribute("tabindex")) destination.tabIndex = -1;
  destination.focus({ preventScroll: true });
  destination.scrollIntoView({ block: "start" });
}

// 3914-3945 - Jarvis Unified Product IA and God-Tier UX Polish
// trading workspace has dedicated polished page
export default function JarvisTradingWorkspacePageClient({ conversationId, briefId }: { conversationId: string | null; briefId: string | null }) {
  const isWorkspace = briefId === null;
  const sectionHref = (hash: string) => ({
    pathname: tradingPath,
    query: { ...(conversationId && { conversation: conversationId }), ...(briefId !== null && { brief: briefId }) },
    hash,
  });

  return (
    <CodexForgeAppShell activePath={tradingPath} workspaceLabel="Trading research" focusMode contentMaxWidth="wide" pageChrome="minimal" showRightRail={false} showSidebarSafetyNotice={false}>
      <div className={isWorkspace ? `${styles.landing} ${styles.workspaceActions}` : styles.landing} onClickCapture={focusTradingSection}>
        <NormalProductFrame
          activePath={tradingPath}
          pageTitle="Trader Builder"
          statusLabel={isWorkspace ? "Research and practice" : "Saved market brief"}
          description={isWorkspace
            ? "Research markets, explore ideas with Vivienne, or test virtual trades in the offline simulator. Trading 212 practice and read-only live access are separate."
            : "Read a saved market brief and ask Vivienne about it."}
          primaryAction={{ label: "Open Trader Builder chat", href: sectionHref("trader-builder") }}
          secondaryActions={isWorkspace ? [
            { label: "Markets and news", href: sectionHref("market-scan-title") },
            { label: "Open offline simulator", href: "/jarvis-trading/simulator" },
            { label: "Trading 212 practice", href: sectionHref("practice-title") },
            { label: "Live account setup", href: sectionHref("live-account") },
          ] : [
            { label: "Back to trading workspace", href: tradingWorkspaceHref(conversationId) },
          ]}
        >
          <TraderBuilderChat conversationId={conversationId} briefId={briefId} />
          {isWorkspace && <>
            <TradingPracticePanel />
            <TradingLiveConnection />
            <TradingResearchPanel />
          </>}
        </NormalProductFrame>
      </div>
      {/* Historical ownership marker: JarvisUnifiedProductPageClientShell surfaceId="jarvis-trading". */}
    </CodexForgeAppShell>
  );
}
