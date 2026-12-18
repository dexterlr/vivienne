"use client";

import { LocalAnchor } from "@/LocalLink";
import type { Route } from "next";
import Link from "@/LocalLink";
import { useEffect, useState, type MouseEvent } from "react";
import {
  JarvisChatPanel,
  type JarvisChatDraftHandoff,
} from "@/lib/codexforge/jarvis-chat/components/JarvisChatPanel";
import { JarvisAdvancedToolsPanel } from "./JarvisAdvancedToolsPanel";
import chatStyles from "./AthenaLiveChat.module.css";
import styles from "./JarvisUnifiedProductShell.module.css";

type JarvisReviewDestination = Readonly<{
  href: Route;
  summary: string;
  title: string;
}>;

const JARVIS_FLOW_LANDMARKS = [
  { href: "#jarvis-task-workspace", label: "Conversation" },
  { href: "#jarvis-result-output", label: "Messages" },
  { href: "#jarvis-current-run", label: "Current turn" },
  { href: "#jarvis-model-data-boundary", label: "Model and data" },
  { href: "#jarvis-activity-audit", label: "Chat audit" },
  { href: "#jarvis-advanced-tools", label: "Advanced tools" },
] as const;

const JARVIS_REVIEW_DESTINATIONS = [
  {
    href: "/jarvis-websites",
    summary: "Plan, preview, and export a static website or browser app.",
    title: "Static Website Creator",
  },
  {
    href: "/files",
    summary: "Browse and read files in the active workspace.",
    title: "Project Files",
  },
  {
    href: "/patch-preview-workbench",
    summary: "See how to prepare and approve proposed changes in Project Files.",
    title: "Patch Review",
  },
  {
    href: "/validation",
    summary: "Review available project checks and approve a validation run.",
    title: "Validation",
  },
  {
    href: "/jarvis-audit",
    summary: "Look up saved runs, approvals, and results.",
    title: "Activity & Audit",
  },
  {
    href: "/jarvis-safety",
    summary: "Check execution controls, approval rules, and data storage.",
    title: "Safety & Settings",
  },
  {
    href: "/video-workflows",
    summary: "Explore video planning workflows and their limits.",
    title: "Video planning",
  },
  {
    href: "/provider-adapters",
    summary: "See provider setup and local execution requirements.",
    title: "Provider details",
  },
] as const satisfies readonly JarvisReviewDestination[];

function openToolDisclosure(hash: string) {
  if (hash !== "#jarvis-review-tools" && hash !== "#jarvis-advanced-tools") return null;
  const disclosure = document.getElementById(hash.slice(1));
  if (!(disclosure instanceof HTMLDetailsElement)) return null;
  disclosure.open = true;
  return disclosure.querySelector("summary");
}

function focusWorkspaceLink(event: MouseEvent<HTMLAnchorElement>) {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { hash } = event.currentTarget;
  const target = openToolDisclosure(hash) ?? document.getElementById(hash.slice(1));
  requestAnimationFrame(() => target?.focus({ preventScroll: true }));
}

export function AthenaLiveCommandCenterPanel() {
  const [draftHandoff, setDraftHandoff] = useState<JarvisChatDraftHandoff | null>(null);

  useEffect(() => {
    const openCurrentTool = () => { openToolDisclosure(window.location.hash); };
    openCurrentTool();
    window.addEventListener("hashchange", openCurrentTool);
    return () => window.removeEventListener("hashchange", openCurrentTool);
  }, []);

  return (
    <div
      className={`${styles.liveAthenaCommandCenter} ${chatStyles.workspace}`}
      data-codexforge-jarvis-product-experience="canonical"
    >
      <header
        className={chatStyles.header}
        data-codexforge-athena-display-mode="live-product"
      >
        <h1 id="jarvis-workspace-title" className={chatStyles.title}>Vivienne Chat</h1>

        <details className={chatStyles.details}>
          <summary className={chatStyles.detailsSummary}>Chat tools and details</summary>
          <div className={chatStyles.detailsBody}>
            <p className={styles.liveAthenaSummary}>
              Chats are saved on this PC. Vivienne includes recent messages from this chat when you send a follow-up.
            </p>
            <nav className={styles.jarvisReviewShortcuts} aria-label="Vivienne review destinations">
              <LocalAnchor className={styles.jarvisComposeShortcut} href="#jarvis-chat-composer" onClick={focusWorkspaceLink}>
                Write a message
              </LocalAnchor>
              <LocalAnchor className={styles.jarvisReviewShortcut} href="#jarvis-review-tools" onClick={focusWorkspaceLink}>
                Project tools
              </LocalAnchor>
              <Link className={styles.jarvisReviewShortcut} href="/work-assistant" prefetch={false}>
                Work Assistant
              </Link>
              <Link className={styles.jarvisReviewShortcut} href="/jarvis-chatbot/review" prefetch={false}>
                Expert review
              </Link>
            </nav>
            <p className={styles.liveAthenaSupport}>
              Below the message box, expand the row with the model name to see the output limit.
            </p>
            <nav className={styles.jarvisFlowNavigation} aria-label="Vivienne workspace sections">
              <ul className={styles.jarvisFlowList}>
                {JARVIS_FLOW_LANDMARKS.map((landmark) => (
                  <li key={landmark.href} className={styles.jarvisFlowItem}>
                    <LocalAnchor className={styles.jarvisFlowLink} href={landmark.href} onClick={focusWorkspaceLink}>
                      {landmark.label}
                    </LocalAnchor>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </details>
      </header>

      <JarvisChatPanel draftHandoff={draftHandoff} />

      <div className={chatStyles.tools}>
        <details id="jarvis-review-tools">
          <summary id="jarvis-review-tools-title">Project tools</summary>
          <div className={chatStyles.projectContent}>
            <LocalAnchor className={styles.jarvisReviewShortcut} href="#jarvis-task-workspace" onClick={focusWorkspaceLink}>Back to chat</LocalAnchor>
            <nav
              className={styles.liveAthenaQuickLinks}
              aria-label="Vivienne project and review tools"
              data-codexforge-athena-quick-links="true"
            >
              {JARVIS_REVIEW_DESTINATIONS.map((destination) => {
                const titleId = `jarvis-tool-title-${destination.href.slice(1)}`;
                const summaryId = `jarvis-tool-summary-${destination.href.slice(1)}`;

                return (
                  <Link
                    key={destination.href}
                    className={styles.liveAthenaQuickLink}
                    href={destination.href}
                    aria-labelledby={titleId}
                    aria-describedby={summaryId}
                    prefetch={false}
                  >
                    <span id={titleId} className={styles.liveAthenaQuickLinkTitle}>{destination.title}</span>
                    <p id={summaryId} className={styles.liveAthenaQuickLinkSummary}>{destination.summary}</p>
                  </Link>
                );
              })}
            </nav>
          </div>
        </details>

        <JarvisAdvancedToolsPanel onUsePrompt={setDraftHandoff} />
      </div>
    </div>
  );
}
