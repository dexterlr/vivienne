import Link from "@/LocalLink";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import {
  getCodexForgePrimaryProductArea,
  type CodexForgeNormalCapabilityState,
} from "../../navigation-shell/primary-product-area-model";

type LinkHref = ComponentProps<typeof Link>["href"];

export type NormalProductWorkspaceContext = Readonly<{
  root: string;
  fileCount: number;
  countIsPartial?: boolean;
  selectedFile?: string | null;
}>;

export type NormalProductAction = Readonly<{
  label: string;
  href: LinkHref;
  description?: string;
}>;

export function NormalProductFrame({
  activePath,
  className,
  workspace,
  pageTitle,
  description,
  statusLabel,
  primaryAction,
  secondaryActions = [],
  headerContent,
  children,
}: {
  activePath: string;
  className?: string;
  workspace?: NormalProductWorkspaceContext;
  pageTitle?: string;
  description?: string;
  statusLabel?: string;
  primaryAction?: NormalProductAction;
  secondaryActions?: readonly NormalProductAction[];
  headerContent?: ReactNode;
  children?: ReactNode;
}) {
  const area = getCodexForgePrimaryProductArea(activePath);
  const action = primaryAction ?? area.primaryAction;
  const headingId = `normal-product-${area.href === "/" ? "home" : area.href.slice(1)}-title`;

  return (
    <section
      className={className}
      aria-labelledby={headingId}
      data-codexforge-normal-product-page={area.href}
      data-codexforge-page-contract="title purpose workspace primary-action empty loading error recovery responsive accessible"
      style={shell}
    >
      <style>{`
        [data-codexforge-normal-product-actions] [data-primary-action]:hover {
          background: var(--shell-accent-hover) !important;
        }
        [data-codexforge-normal-product-actions] a:not([data-primary-action]):hover,
        [data-codexforge-workspace-link]:hover {
          border-color: var(--shell-active-edge) !important;
          background: var(--shell-active) !important;
        }
        @media (max-width: 720px) {
          [data-codexforge-normal-product-hero] {
            padding: 18px !important;
          }
          [data-codexforge-normal-product-actions] {
            display: grid !important;
            grid-template-columns: minmax(0, 1fr) !important;
          }
          [data-codexforge-normal-product-actions] a {
            justify-content: center !important;
            width: 100% !important;
          }
        }
      `}</style>
      <header data-codexforge-normal-product-hero="true" style={hero}>
        <div style={copy}>
          {statusLabel || area.capabilityState !== "working" ? (
            <div style={eyebrowRow}>
              <span style={statePill(area.capabilityState)}>{statusLabel ?? capabilityLabel(area.capabilityState)}</span>
            </div>
          ) : null}
          <h1 id={headingId} style={title}>
            {pageTitle ?? area.label}
          </h1>
          <p style={purpose}>{description ?? area.summary}</p>
        </div>

        {headerContent}
        <nav
          aria-label={`${area.label} next actions`}
          data-codexforge-normal-product-actions="true"
          style={actions}
        >
          <Link href={action.href} data-primary-action={headerContent ? undefined : true} style={headerContent ? secondaryLink : primaryLink}>{action.label}</Link>
          {secondaryActions.map((secondary) => (
            <Link key={`${area.href}-${secondary.label}`} href={secondary.href} style={secondaryLink}>
              {secondary.label}
            </Link>
          ))}
        </nav>

        {workspace ? (
          <section aria-label="Current workspace" style={workspaceCard}>
            <span style={cardLabel}>Current workspace</span>
            {workspace.root !== "." && <strong style={workspaceRoot}>{workspace.root}</strong>}
            <span style={cardCopy}>
              {workspace.fileCount > 0
                ? `${workspace.countIsPartial ? "At least " : ""}${workspace.fileCount} project file${workspace.fileCount === 1 ? "" : "s"} available to review.`
                : workspace.countIsPartial ? "No reviewable files found in the part of the workspace scanned." : "No project files are available to review yet."}
            </span>
            {workspace.selectedFile ? (
              <span style={cardCopy}>
                Selected file: {activePath === "/files" ? workspace.selectedFile : (
                  <Link href={{ pathname: "/files", query: { file: workspace.selectedFile } }} style={{ color: "var(--shell-accent)" }}>
                    {workspace.selectedFile}
                  </Link>
                )}
              </span>
            ) : null}
          </section>
        ) : null}

      </header>

      <div data-codexforge-normal-product-result="true" style={content}>
        {children}
      </div>
    </section>
  );
}

function capabilityLabel(state: CodexForgeNormalCapabilityState): string {
  switch (state) {
    case "working":
      return "Available";
    case "partial":
      return "Available with limits";
    case "research-only":
      return "Research only";
    default:
      return "Review only";
  }
}

function statePill(state: CodexForgeNormalCapabilityState): CSSProperties {
  return { ...pill, color: state === "working" ? "var(--shell-accent)" : "var(--shell-muted)" };
}

const shell: CSSProperties = {
  display: "grid",
  gap: "var(--shell-gap)",
  minWidth: 0,
  width: "100%",
};

const hero: CSSProperties = {
  background: "var(--shell-surface)",
  border: "1px solid var(--shell-edge)",
  borderRadius: "var(--shell-radius)",
  display: "grid",
  gap: 16,
  minWidth: 0,
  padding: "clamp(16px, 2vw, 26px)",
};

const copy: CSSProperties = { display: "grid", gap: 8, minWidth: 0 };
const eyebrowRow: CSSProperties = { alignItems: "center", display: "flex", flexWrap: "wrap", gap: 8 };
const pill: CSSProperties = { border: "1px solid var(--shell-edge)", background: "var(--shell-surface)", borderRadius: 999, fontSize: "var(--shell-meta-size)", fontWeight: 650, lineHeight: 1.35, padding: "4px 9px" };
const title: CSSProperties = { fontSize: "var(--shell-title-size)", fontWeight: 720, letterSpacing: "-0.035em", lineHeight: 1.1, margin: 0, overflowWrap: "break-word" };
const purpose: CSSProperties = { color: "var(--shell-muted)", fontSize: "1rem", lineHeight: 1.6, margin: 0, maxWidth: "70ch", overflowWrap: "anywhere" };

const workspaceCard: CSSProperties = {
  borderTop: "1px solid var(--shell-edge)",
  display: "grid",
  gap: 5,
  minWidth: 0,
  paddingTop: 13,
};
const cardLabel: CSSProperties = { color: "var(--shell-muted)", fontSize: "var(--shell-meta-size)", fontWeight: 700 };
const workspaceRoot: CSSProperties = { color: "var(--shell-ink)", fontFamily: "var(--font-mono)", fontSize: "0.875rem", lineHeight: 1.5, overflowWrap: "anywhere" };
const cardCopy: CSSProperties = { color: "var(--shell-muted)", fontSize: "var(--shell-text-size)", lineHeight: 1.5, overflowWrap: "anywhere" };

const actions: CSSProperties = { alignItems: "stretch", display: "flex", flexWrap: "wrap", gap: 8, minWidth: 0 };
const linkBase: CSSProperties = { alignItems: "center", borderRadius: "var(--shell-control-radius)", display: "inline-flex", fontSize: "var(--shell-text-size)", fontWeight: 700, justifyContent: "center", lineHeight: 1.4, minHeight: "var(--shell-target-size)", padding: "10px 14px", textAlign: "center", textDecoration: "none" };
const primaryLink: CSSProperties = { ...linkBase, borderRadius: 999, background: "var(--shell-accent)", border: "1px solid var(--shell-accent)", color: "var(--shell-accent-ink)" };
const secondaryLink: CSSProperties = { ...linkBase, background: "var(--shell-surface-raised)", border: "1px solid var(--shell-control-edge)", color: "var(--shell-ink)" };
const content: CSSProperties = { display: "grid", gap: "var(--shell-gap)", minWidth: 0 };
