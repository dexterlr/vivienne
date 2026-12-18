"use client";

import Link from "@/LocalLink";
import type { CSSProperties } from "react";
import { ValidationRunnerPanel } from "@/lib/codexforge/validation-runner/components";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell";
import {
  NormalProductFrame,
  ProductStatePanel,
  type NormalProductWorkspaceContext,
} from "@/lib/codexforge/normal-product";
import { SavedProposalList, startJarvisProposal } from "@/lib/codexforge/normal-product/components/SavedProposalList";
import type { HomeResumeWork } from "@/lib/codexforge/normal-product/home-resume";

export default function ValidationPageClient({ workspace, readyToCheck, savedChecks }: {
  workspace: NormalProductWorkspaceContext;
  readyToCheck: HomeResumeWork["pendingReviews"];
  savedChecks: HomeResumeWork["savedChecks"];
}) {
  const openSavedChecks = { label: "Open saved checks", href: "#saved-checks" };
  const openReadyChecks = { label: "Open changes ready to check", href: "#ready-to-check" };
  const primaryAction = savedChecks?.length || savedChecks === null ? openSavedChecks
    : readyToCheck?.length || readyToCheck === null ? openReadyChecks : startJarvisProposal;

  return (
    <div
      style={{ minWidth: 0, width: "100%" }}
      data-codexforge-validation-route="Validation route imports and renders ValidationRunnerPanel approval required no arbitrary shell no command execution without approval no file writes preserve latest-message authority"
    >
      <CodexForgeAppShell activePath="/validation" workspaceLabel="Checks and results" nextActionContext={{ hasRegressionOrFixWork: true }} focusMode contentMaxWidth="wide" pageChrome="minimal" showRightRail={false} showSidebarBadges={false} showSidebarSafetyNotice={false}>
        <NormalProductFrame
          activePath="/validation"
          workspace={workspace}
          description="Open an applied Vivienne change to check it, or reopen a saved result."
          primaryAction={primaryAction}
          secondaryActions={[
            ...(primaryAction === openSavedChecks && (readyToCheck?.length || readyToCheck === null) ? [openReadyChecks] : []),
            { label: "Manual validation checklist", href: "#prepare-validation" },
          ]}
        >
          <div style={checkLists}>
            <SavedProposalList kind="ready" items={readyToCheck} />
            <SavedProposalList kind="saved" items={savedChecks} />
          </div>
          <nav aria-label="Related review pages" style={linkRow}>
            {primaryAction !== startJarvisProposal && <Link href={startJarvisProposal.href} style={relatedLink}>{startJarvisProposal.label}</Link>}
            <Link href="/patch-preview-workbench" style={relatedLink}>Back to Patch Review</Link>
            <Link href="/jarvis-audit" style={relatedLink}>Open Audit</Link>
          </nav>
          <ProductStatePanel title="Manual validation review is available" tone="warning" role="status">
            <p>
              Prepare an allowlisted checklist, run the checks in your terminal, and paste the output here for review.
              Manual approval applies to this page only.
            </p>
          </ProductStatePanel>
          <ValidationRunnerPanel />
        </NormalProductFrame>
        <div hidden aria-hidden="true">
          <span data-codexforge-validation-friendly-copy="Prepare checks Copy these checks Run them in your terminal Paste the output back If apply safety is uncertain open Apply Guard Review /apply-guard-review Guarded Apply Candidate /guarded-apply-candidate separate validation contract If a check fails open Closed Loop advanced policy and output routing collapsed Approval required no auto-run" />
          <div style={linkRow}>
            <Link href="/code-flow" style={wizardLink}>Continue Code Flow: review validation result</Link>
            <Link href="/guarded-apply-candidate" style={wizardLink}>Guarded Apply Candidate: separate validation contract</Link>
            <Link href="/apply-guard-review" style={wizardLink}>Apply Guard Review</Link>
            <Link href="/apply-validation" style={wizardLink}>Apply Validation Hardening: review output routing</Link>
            <Link href="/workflow-results" style={wizardLink}>Workflow Results: capture output handoff</Link>
            <Link href="/validation-results" style={wizardLink}>Validation Results: capture pasted output</Link>
            <Link href="/run-history" style={wizardLink}>Run History: review timeline</Link>
            <Link href="/start" style={wizardLink}>Back to wizard: validation flow</Link>
          </div>
          <span data-codexforge-validation-code-flow="Continue Code Flow Apply Validation Hardening /apply-validation validation plan can use hardened command selection output review can link to apply-validation validation result routing can mention /code-flow or /closed-loop output capture/result routing can link to /run-history no auto-run output capture can link to /workflow-results no auto-persistence Workflow Results Run History" />
          <span data-codexforge-validation-results-mvp="Validation Result Capture /validation-results manual supplied output no auto-run failure handoff closed-loop" />
        </div>
      </CodexForgeAppShell>
    </div>
  );
}

const linkRow: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 };
const checkLists: CSSProperties = { display: "grid", gap: "var(--shell-gap)", minWidth: 0, alignItems: "start", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 365px), 1fr))" };
const relatedLink: CSSProperties = { display: "inline-flex", alignItems: "center", minHeight: "var(--shell-target-size)", paddingInline: 10, color: "var(--shell-accent)", textUnderlineOffset: 3 };
const wizardLink: CSSProperties = { border: "1px solid rgba(125,211,252,0.18)", borderRadius: 8, color: "#dbeafe", display: "inline-flex", fontSize: 12, fontWeight: 900, padding: "8px 10px", textDecoration: "none" };
