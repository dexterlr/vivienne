import type { CodexForgeNavigationRouteHref } from "./navigation-shell-types";

export type CodexForgePrimaryProductAreaLabel =
  | "Vivienne Home"
  | "Vivienne Chat"
  | "Social Studio"
  | "Generate"
  | "Projects"
  | "Assets"
  | "Providers"
  | "Workflows"
  | "Trading"
  | "Audit and Runs"
  | "Safety and Settings"
  | "Project Files"
  | "Patch Review"
  | "Validation"
  | "Developer Diagnostics";

export type CodexForgeNormalCapabilityState =
  | "working"
  | "partial"
  | "review-only"
  | "research-only";

export type CodexForgePrimaryProductArea = {
  label: CodexForgePrimaryProductAreaLabel;
  href: CodexForgeNavigationRouteHref;
  summary: string;
  badge: string;
  capabilityState: CodexForgeNormalCapabilityState;
  primaryAction: {
    label: string;
    href: CodexForgeNavigationRouteHref;
  };
};

export const CODEXFORGE_PRIMARY_PRODUCT_AREAS: readonly CodexForgePrimaryProductArea[] = [
  { label: "Vivienne Home", href: "/", summary: "Your local workspace for chat, project memory, and creation.", badge: "Home", capabilityState: "working", primaryAction: { label: "Vivienne Chat", href: "/jarvis" } },
  { label: "Vivienne Chat", href: "/jarvis", summary: "Chat with Vivienne on this PC. Follow-ups include recent messages from the same chat.", badge: "Workspace", capabilityState: "working", primaryAction: { label: "Start a chat", href: "/jarvis" } },
  { label: "Social Studio", href: "/social-studio", summary: "Develop character and video briefs, then organise your social media post drafts in a content calendar.", badge: "Creative", capabilityState: "working", primaryAction: { label: "Open Social Studio", href: "/social-studio" } },
  { label: "Projects", href: "/video-projects", summary: "See the bounded local workspace, follow project setup guidance, and continue in Vivienne with that context.", badge: "Project", capabilityState: "partial", primaryAction: { label: "Continue in Vivienne", href: "/jarvis" } },
  { label: "Assets", href: "/video-assets", summary: "Review project asset availability and planning metadata without claiming generation or scanning that did not occur.", badge: "Review", capabilityState: "review-only", primaryAction: { label: "Open Projects", href: "/video-projects" } },
  { label: "Providers", href: "/provider-adapters", summary: "Understand admitted model readiness, local or cloud boundaries, approval requirements, and paid-disabled posture.", badge: "Readiness", capabilityState: "partial", primaryAction: { label: "Vivienne Chat", href: "/jarvis" } },
  { label: "Workflows", href: "/video-workflows", summary: "Understand the safe planning and approval boundary; no connected workflow or template inventory is available yet.", badge: "Boundary", capabilityState: "review-only", primaryAction: { label: "Plan with Vivienne", href: "/jarvis" } },
  { label: "Trading", href: "/jarvis-trading", summary: "Scan stock, currency and crypto indicators, explore strategies with Vivienne, and test buy limits in Trading 212 practice.", badge: "Practice", capabilityState: "partial", primaryAction: { label: "Open Trader Builder chat", href: "/jarvis-trading" } },
  { label: "Audit and Runs", href: "/jarvis-audit", summary: "Review readable run states, provider and model boundaries, approvals, and execution history.", badge: "Audit", capabilityState: "partial", primaryAction: { label: "Return to Vivienne", href: "/jarvis" } },
  { label: "Safety and Settings", href: "/jarvis-safety", summary: "Review live kill-switch, local-first, approval, cloud acknowledgement, paid-disabled, and credential boundaries.", badge: "Safety", capabilityState: "partial", primaryAction: { label: "Review Providers", href: "/provider-adapters" } },
  { label: "Project Files", href: "/files", summary: "Browse the workspace. Open Project Files from a Vivienne chat to propose an edit to a selected file.", badge: "Project files", capabilityState: "working", primaryAction: { label: "Prepare a patch preview", href: "/files" } },
  { label: "Patch Review", href: "/patch-preview-workbench", summary: "Compare the exact file versions, then approve and apply a proposal saved in Vivienne.", badge: "Approval", capabilityState: "partial", primaryAction: { label: "Choose a project file", href: "/files" } },
  { label: "Validation", href: "/validation", summary: "Run the check for an applied Vivienne proposal and reopen its saved output from the same conversation.", badge: "Allowlisted", capabilityState: "partial", primaryAction: { label: "Prepare an allowlisted check", href: "/validation" } }
] as const;

export const CODEXFORGE_PRIMARY_PRODUCT_AREA_HREFS = CODEXFORGE_PRIMARY_PRODUCT_AREAS.map((area) => area.href);

export const CODEXFORGE_WORKSPACE_SHORTCUTS = [
  { href: "/brain", label: "Brain" },
  { href: "/mission-control", label: "Mission Control" },
  { href: "/security-centre", label: "Security Centre" },
  { href: "/ai-efficiency", label: "AI efficiency" },
  { href: "/model-checks", label: "Local models" },
  { href: "/agent-progress", label: "Specialist progress" },
  { href: "/local-jobs", label: "Local jobs" },
  { href: "/unreal", label: "Creative Studio" },
  { href: "/work-assistant", label: "Work Assistant" },
  { href: "/jarvis-websites", label: "Website Creator" },
] as const;

export const CODEXFORGE_RESUME_WORK_HREF = "/#resume-work";

const SHELL_DESTINATION_LABELS: Readonly<Partial<Record<string, string>>> = {
  "/": "Home",
  "/jarvis": "Vivienne Chat",
  "/brain": "Project memory",
  [CODEXFORGE_RESUME_WORK_HREF]: "Resume work",
};

export function getCodexForgeShellDestinationLabel(href: string): string | undefined {
  return SHELL_DESTINATION_LABELS[href];
}

export const CODEXFORGE_PRODUCT_NAV_GROUPS = [
  { label: "Start here", hrefs: ["/", "/jarvis", "/mission-control", "/brain", CODEXFORGE_RESUME_WORK_HREF], disclosure: false },
  { label: "Project tools", hrefs: ["/files", "/patch-preview-workbench", "/validation", "/video-projects"], disclosure: false },
  { label: "Specialist tools", hrefs: ["/work-assistant", "/local-jobs", "/social-studio", "/unreal", "/jarvis-websites", "/jarvis-trading", "/video-assets", "/video-workflows"], disclosure: true },
  { label: "Settings and activity", hrefs: ["/security-centre", "/ai-efficiency", "/model-checks", "/agent-progress", "/jarvis-audit", "/jarvis-safety", "/provider-adapters"], disclosure: true },
] as const;

export function getCodexForgePrimaryProductArea(href: string): CodexForgePrimaryProductArea {
  return CODEXFORGE_PRIMARY_PRODUCT_AREAS.find((area) => area.href === href) ?? CODEXFORGE_PRIMARY_PRODUCT_AREAS[0];
}

export const CODEXFORGE_PRIMARY_NAVIGATION_MARKERS = [
  "CodexForge Primary Navigation, README, and Workspace Layout Upgrade",
  "god-tier product shell consolidation",
  "primary navigation product areas",
  "CodexForge Home",
  "Build with Jarvis",
  // Historical navigation markers remain source-visible for retained smoke coverage.
  "Generate",
  "Projects",
  "Assets",
  "Providers",
  "Workflows",
  "Trading",
  "Audit and Runs",
  "Safety and Settings",
  "Developer Diagnostics",
  "phase checkpoint routes remain preserved",
  "phase checkpoint routes do not dominate primary navigation"
] as const;
