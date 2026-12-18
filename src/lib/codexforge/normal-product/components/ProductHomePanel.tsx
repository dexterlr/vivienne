import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import type { CSSProperties, ReactNode } from "react";
import type { HomeResumeWork } from "../home-resume";
import type { StudioAvailability } from "../studio-availability.server";
import { HomeTodayPanel } from "./HomeTodayPanel";
import type { HomeToday } from "../home-today";
import { HomeResumePanel } from "./HomeResumePanel";
import { HomeQuestionBox } from "./HomeQuestionBox";
import { HomeWelcome } from "./HomeWelcome";
import { HomeSavedClips, type HomeClipSummary } from "./HomeSavedClips";
import type { NormalProductWorkspaceContext } from "./NormalProductFrame";
import styles from "./ProductHomePanel.module.css";
import welcomeStyles from "./HomeWelcome.module.css";

const QUICK_LINKS = [
  { href: "/work-assistant", label: "Work Assistant", copy: "Plan a task or draft a message from your notes." },
  { href: "/brain", label: "Project memory", copy: "Find a saved decision." },
  { href: "/jarvis-websites", label: "Website Creator", copy: "Write a brief or reopen a saved website project." },
  { href: "/jarvis-trading", label: "Trader Builder", copy: "Practise with virtual cash. Live feeds are off." },
  { href: "/video-projects", label: "Projects", copy: "Check the current workspace before starting project work." },
] as const;

const HOME_DESTINATIONS = [
  { title: "Work and publishing", related: { label: "Social Studio", href: "/social-studio" }, links: [
    { id: "briefing", label: "Daily briefing", href: "/work-assistant?view=agenda#work-inbox-title", copy: "Replies and deadlines in your agenda" },
    { id: "social", label: "Social Media Manager", href: "/social-studio/manage", copy: "Post drafts, queue and results" },
  ] },
  { title: "AI activity", related: { label: "Local models", href: "/model-checks" }, links: [
    { id: "efficiency", label: "AI efficiency", href: "/ai-efficiency", copy: "GPT allowance and token use" },
    { id: "progress", label: "Specialist progress", href: "/agent-progress", copy: "Agent plans and verified checks" },
  ] },
] as const;

const REVIEW_LINKS = [
  { href: "/patch-preview-workbench", label: "Patch Review" },
  { href: "/validation", label: "Validation" },
  { href: "/jarvis-audit", label: "Audit and Runs" },
  { href: "/jarvis-safety", label: "Safety and Settings" },
] as const;

const FIRST_RUN_STEPS = [
  ["Confirm the project", "Open Projects to see the working folder."],
  ["Describe the task", "Ask Vivienne in ordinary language."],
  ["Review the request", "Check the model, data, and permissions before approving a run."],
  ["Run the approved request", "Vivienne asks you to start an approved local run separately."],
  ["Check the result", "Use Files, Validation, or the audit trail to verify the outcome."],
] as const;

const CREATOR_MODES = [
  { label: "General assistant", state: "Available with limits", copy: "Vivienne supports reviewed local-first text and code tasks through the guarded run loop." },
  { label: "Website and app creation", state: "Available with limits", copy: "Static Website/Browser App v0 is connected for one manually approved local generation, strict validation, isolated preview, one repair, and bounded export. It does not provide backend, deployment, or packages.", href: "/jarvis-websites" },
  { label: "Browser-game creation", state: "Not connected yet", copy: "Playable generation, gameplay validation, assets, and packaging are future work." },
  { label: "Server and API creation", state: "Not connected yet", copy: "Scaffolding, local launch, health checks, storage, and tests are not yet an operational pipeline." },
  { label: "Video creation", state: "Separate editor", copy: "Open Animation Studio to revisit a saved film or plan a scene.", href: "/#home-studio" },
] as const;

const studioStatus = {
  missing: "The Studio launcher wasn't found in Documents → CodexForge → Animation Studio on this PC.",
  installed: "The local launcher is installed. Check whether the editor is running.",
  stopped: "The editor is stopped. Open Start Studio.cmd in Documents → CodexForge → Animation Studio, then check again.",
  unconfirmed: "Vivienne couldn't confirm the local editor. Check the Studio launcher, then try again.",
  ready: "The editor is running on this PC.",
};

export function ProductHomePanel({ workspace, resume, studio, clips = [], today, workPanels }: {
  workspace: NormalProductWorkspaceContext;
  resume: HomeResumeWork;
  studio: StudioAvailability;
  clips?: readonly HomeClipSummary[] | null;
  today?: HomeToday;
  workPanels?: ReactNode;
}) {
  return (
    <section className={styles.home} aria-label="Vivienne Home" data-codexforge-normal-product-page="/"
      data-codexforge-page-contract="title purpose workspace primary-action empty loading error recovery responsive accessible">
      <HomeWelcome>
        <HomeQuestionBox />
      </HomeWelcome>
      <nav aria-label="Vivienne Home next actions" data-codexforge-normal-product-actions="true" className={`${styles.shortcuts} ${welcomeStyles.shortcuts}`}>
        <div className={styles.destinations}>
          {HOME_DESTINATIONS.map(group => (
            <section key={group.title} className={styles.destinationGroup}>
              <div className={styles.groupHeading}>
                <h2>{group.title}</h2>
                <div className={styles.relatedLinks}>
                  <Link href={group.related.href} prefetch={false}>{group.related.label}</Link>
                  {group.related.href === "/social-studio"
                    ? <Link href="/unreal" prefetch={false}>Creative Studio</Link>
                    : <Link href="/local-jobs" prefetch={false}>Local jobs</Link>}
                </div>
              </div>
              <div className={styles.groupLinks}>
                {group.links.map(({ id, href, label, copy }) => (
                  <Link key={href} href={href} prefetch={false} className={styles.destination}
                    aria-label={label} aria-describedby={`home-${id}-hint`}>
                    <strong>{label}</strong>
                    <span id={`home-${id}-hint`}>{copy}</span>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
        <div className={welcomeStyles.utilityLinks}>
          <LocalAnchor href="#resume-work">Resume work</LocalAnchor>
          <Link href="/mission-control" prefetch={false}>Mission Control</Link>
          <Link href="/brain" prefetch={false}>See what Vivienne learned</Link>
          <Link href="/security-centre" prefetch={false}>Security Centre</Link>
        </div>
      </nav>
      <div className={styles.homeContent} data-codexforge-normal-product-result="true">
      {workPanels ?? <>
        <HomeTodayPanel today={today} attention={resume.attentionItems} />
        <HomeSavedClips clips={clips} />
        <HomeResumePanel work={resume} />
      </>}
      <details id="home-tools" className={styles.moreTools} open={studio.state === "ready" || studio.state === "stopped" || studio.state === "unconfirmed" || undefined}>
        <summary>Tools and settings</summary>
        <div className={styles.toolContent}>
          <section aria-labelledby="home-quick-title" style={section}>
            <h2 id="home-quick-title" style={sectionTitle}>Project tools</h2>
            <div className={styles.workspaces}>
              {QUICK_LINKS.map((item) => (
                <Link key={item.href} href={item.href} data-codexforge-workspace-link className={styles.workspaceCard}>
                  <span style={cardHeadingRow}>
                    <strong style={cardTitle}>{item.label}</strong>
                    <span aria-hidden="true" style={cardArrow}>→</span>
                  </span>
                  <span style={bodyCopy}>{item.copy}</span>
                </Link>
              ))}
              <section id="home-studio" aria-labelledby="home-studio-title" className={styles.workspaceCard}>
                <h3 id="home-studio-title" style={{ ...cardTitle, margin: 0 }}>Animation Studio</h3>
                <p style={bodyCopy}>{studioStatus[studio.state]}</p>
                {studio.state === "ready" && <LocalAnchor href={studio.href} rel="noreferrer" style={diagnosticsLink}>Open Animation Studio</LocalAnchor>}
                <form action="/" method="get">
                  <input type="hidden" name="studio" value="check" />
                  <button className={styles.studioCheck} type="submit" autoFocus={studio.state === "stopped" || studio.state === "ready"}>{studio.state === "installed" ? "Check availability" : "Check again"}</button>
                </form>
              </section>
            </div>
            {workspace.selectedFile && <Link href={{ pathname: "/files", query: { file: workspace.selectedFile } }} style={diagnosticsLink}>Open project file · {workspace.selectedFile}</Link>}
          </section>

          <section aria-labelledby="home-trust-title" style={section}>
            <h2 id="home-trust-title" style={sectionTitle}>Review and settings</h2>
            <p style={bodyCopy}>See proposed changes, validation results, and the approval state of each run.</p>
            <nav aria-label="Review and settings" style={reviewLinks}>
              {REVIEW_LINKS.map(({ href, label }) => <Link key={href} href={href} style={diagnosticsLink}>{label}</Link>)}
            </nav>
          </section>

          <section aria-labelledby="home-first-run-title" style={section} data-codexforge-first-run-guidance="existing-state-only no-browser-persistence">
            <details>
              <summary id="home-first-run-title" style={diagnosticsSummary}>How a Vivienne run works</summary>
              <ol style={stepList}>
                {FIRST_RUN_STEPS.map(([label, copy]) => (
                  <li key={label}><strong style={cardTitle}>{label}</strong><p style={bodyCopy}>{copy}</p></li>
                ))}
              </ol>
            </details>
          </section>

          <section aria-labelledby="home-creator-title" style={section} data-codexforge-creator-discoverability="honest-unavailable-states">
            <details>
              <summary id="home-creator-title" style={diagnosticsSummary}>Creation modes and limits</summary>
              <div style={cardGrid}>
                {CREATOR_MODES.map((mode) => (
                  <article key={mode.label} style={plainCard}>
                    <div style={cardHeadingRow}>
                      <strong style={cardTitle}>
                        {"href" in mode ? <Link href={mode.href} style={{ color: "var(--shell-accent)", textUnderlineOffset: 3 }}>{mode.label}</Link> : mode.label}
                      </strong>
                      <span style={mode.state === "Available with limits" ? availablePill : unavailablePill}>{mode.state}</span>
                    </div>
                    <p style={bodyCopy}>{mode.copy}</p>
                  </article>
                ))}
              </div>
            </details>
          </section>

          <details style={diagnostics}>
            <summary style={diagnosticsSummary}>Developer Diagnostics</summary>
            <p style={bodyCopy}>Check the local services and tools that run Vivienne.</p>
            <Link href="/developer-diagnostics-hub-preview" style={diagnosticsLink}>Open Developer Diagnostics</Link>
          </details>
        </div>
      </details>
      </div>
    </section>
  );
}

const section: CSSProperties = { background: "var(--shell-surface)", border: "1px solid var(--shell-edge)", borderRadius: "var(--shell-radius)", display: "grid", gap: 14, minWidth: 0, padding: "clamp(14px, 2.3vw, 24px)" };
const sectionTitle: CSSProperties = { fontSize: "var(--shell-section-size)", letterSpacing: "-.02em", lineHeight: 1.2, margin: 0, overflowWrap: "break-word" };
const bodyCopy: CSSProperties = { color: "var(--shell-muted)", fontSize: "var(--shell-text-size)", lineHeight: 1.55, margin: 0, overflowWrap: "break-word" };
const cardGrid: CSSProperties = { display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 230px), 1fr))", minWidth: 0 };
const plainCard: CSSProperties = { background: "var(--shell-surface-raised)", border: "1px solid var(--shell-edge)", borderRadius: "var(--shell-control-radius)", display: "grid", gap: 8, alignContent: "start", minWidth: 0, padding: "14px 16px" };
const cardTitle: CSSProperties = { color: "var(--shell-ink)", fontSize: "var(--shell-text-size)", lineHeight: 1.35, overflowWrap: "break-word" };
const cardArrow: CSSProperties = { color: "var(--shell-accent)", lineHeight: 1.35 };
const cardHeadingRow: CSSProperties = { alignItems: "start", display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "space-between" };
const basePill: CSSProperties = { border: "1px solid var(--shell-edge)", borderRadius: 999, fontSize: "var(--shell-meta-size)", fontWeight: 650, lineHeight: 1.3, padding: "4px 8px" };
const availablePill: CSSProperties = { ...basePill, color: "var(--shell-accent)" };
const unavailablePill: CSSProperties = { ...basePill, color: "var(--shell-muted)" };
const stepList: CSSProperties = { display: "grid", gap: 12, margin: "0 0 10px", paddingInlineStart: 22 };
const diagnostics: CSSProperties = { ...section, display: "block" };
const diagnosticsSummary: CSSProperties = { cursor: "pointer", minHeight: "var(--shell-target-size)", paddingBlock: 10, fontSize: "var(--shell-text-size)", fontWeight: 650 };
const reviewLinks: CSSProperties = { display: "flex", flexWrap: "wrap", gap: "0 18px" };
const diagnosticsLink: CSSProperties = { color: "var(--shell-accent)", alignItems: "center", display: "inline-flex", minHeight: "var(--shell-target-size)", fontSize: "var(--shell-text-size)", fontWeight: 650, textDecoration: "underline", textUnderlineOffset: 3 };
