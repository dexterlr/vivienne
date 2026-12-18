export type CodexForgeRouteGroup =
  | "Core"
  | "Intelligence"
  | "Engineering"
  | "Execution"
  | "Production"
  | "Memory"
  | "Utility";

export type CodexForgeRoute = {
  id:
    | "home"
    | "mission"
    | "jarvis"
    | "cockpit"
    | "stabilization"
    | "code-flow"
    | "workspace"
    | "tasks"
    | "brain"
    | "memory"
    | "memory-inbox"
    | "runtime-journal"
    | "runtime-replay"
    | "brain-snapshots"
    | "snapshot-restore"
    | "files"
    | "runs"
    | "ai-router"
    | "capabilities"
    | "creative"
    | "comfyui"
    | "creative-executor"
    | "health-probe"
    | "local-bridge-health"
    | "creative-bridge"
    | "history"
    | "entry"
    | "operator";
  path: string;
  label: string;
  shortLabel: string;
  priority: "primary" | "secondary";
  showInGlobalNav: boolean;
  group: CodexForgeRouteGroup;
  description: string;
  status?: "available" | "planned";
};

export const CODEXFORGE_ROUTES: readonly CodexForgeRoute[] = [
  {
    id: "home",
    path: "/",
    label: "Home",
    shortLabel: "Home",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Core",
    description: "Open a page or return to your work in Vivienne.",
  },
  {
    id: "mission",
    path: "/mission",
    label: "Mission Control",
    shortLabel: "Mission",
    priority: "primary",
    showInGlobalNav: true,
    group: "Core",
    description: "Unified readonly cockpit for health, surfaces, readiness, and safe next actions.",
  },
  {
    id: "jarvis",
    path: "/jarvis",
    label: "Vivienne Chat",
    shortLabel: "Vivienne",
    priority: "primary",
    showInGlobalNav: true,
    group: "Core",
    description: "Canonical server-owned workspace for local-first conversation, task intake, explicit approval, execution, results, validation, and audit.",
  },
  {
    id: "cockpit",
    path: "/codexforge-cockpit",
    label: "Vivienne Cockpit",
    shortLabel: "Cockpit",
    priority: "primary",
    showInGlobalNav: false,
    group: "Core",
    description: "Retained diagnostic cockpit for historical deep links and route review.",
  },
  {
    id: "stabilization",
    path: "/stabilization",
    label: "Stabilization",
    shortLabel: "Stabilize",
    priority: "primary",
    showInGlobalNav: true,
    group: "Core",
    description: "Read-only stabilization command center for build, smoke, verification, regression, queues, gates, and next safe action.",
  },
  {
    id: "code-flow",
    path: "/code-flow",
    label: "Fix code safely",
    shortLabel: "Code Flow",
    priority: "primary",
    showInGlobalNav: true,
    group: "Engineering",
    description: "End-to-end coding flow from file selection through patch preview, approval review, validation, and result routing.",
  },
  {
    id: "workspace",
    path: "/ai",
    label: "Legacy AI redirect",
    shortLabel: "Legacy AI",
    priority: "primary",
    showInGlobalNav: false,
    group: "Core",
    description: "Compatibility route that redirects to /jarvis; the legacy standalone chat workspace is retired.",
  },
  {
    id: "tasks",
    path: "/tasks",
    label: "Tasks",
    shortLabel: "Tasks",
    priority: "primary",
    showInGlobalNav: true,
    group: "Core",
    description: "Task Memory Autopilot for review-gated suggestions, safe plan previews, and handoff prompts.",
  },
  {
    id: "brain",
    path: "/brain",
    label: "Brain",
    shortLabel: "Brain",
    priority: "primary",
    showInGlobalNav: true,
    group: "Intelligence",
    description: "Graph memory, predictive context, lineage, and workspace continuity.",
  },
  {
    id: "memory",
    path: "/memory",
    label: "Memory Review",
    shortLabel: "Memory",
    priority: "primary",
    showInGlobalNav: true,
    group: "Memory",
    description: "Deterministic memory candidate review, approval, and promotion event preview queue.",
  },
  {
    id: "memory-inbox",
    path: "/memory-inbox",
    label: "Memory Inbox",
    shortLabel: "Inbox",
    priority: "primary",
    showInGlobalNav: true,
    group: "Memory",
    description: "Personal Operator Memory Inbox for review-first memory capture and promotion preview.",
  },
  {
    id: "runtime-journal",
    path: "/runtime-journal",
    label: "Runtime Journal",
    shortLabel: "Journal",
    priority: "primary",
    showInGlobalNav: true,
    group: "Memory",
    description: "Read-only runtime event lifecycle journal for audit, policy, validation, reducer preview, and result visibility.",
  },
  {
    id: "runtime-replay",
    path: "/runtime-replay",
    label: "Runtime Replay",
    shortLabel: "Replay",
    priority: "primary",
    showInGlobalNav: true,
    group: "Memory",
    description: "Preview-only Runtime Event Replay Simulator for reducer-backed graph impact, risk, and rollback guidance.",
  },
  {
    id: "brain-snapshots",
    path: "/brain-snapshots",
    label: "Brain Snapshots",
    shortLabel: "Snapshots",
    priority: "primary",
    showInGlobalNav: true,
    group: "Intelligence",
    description: "Read-only Brain Snapshot Manager for deterministic snapshot summary, comparison, replay selection, rollback planning, and governance review.",
  },
  {
    id: "snapshot-restore",
    path: "/snapshot-restore",
    label: "Snapshot Restore",
    shortLabel: "Restore Gate",
    priority: "primary",
    showInGlobalNav: true,
    group: "Intelligence",
    description: "Preview-only Snapshot Restore Approval Gate for candidate modeling, evidence review, explicit approval packet, and future executor request preview.",
  },
  {
    id: "files",
    path: "/files",
    label: "Files + Patch Preview",
    shortLabel: "Files",
    priority: "primary",
    showInGlobalNav: true,
    group: "Engineering",
    description: "Project Reader, selected file context, and Real Patch Preview v1 functional/preview-only handoffs.",
  },
  {
    id: "runs",
    path: "/runs",
    label: "Runs",
    shortLabel: "Runs",
    priority: "primary",
    showInGlobalNav: true,
    group: "Execution",
    description: "Operator run queues, replay packets, approval gates, and artifacts.",
  },
  {
    id: "ai-router",
    path: "/ai-router",
    label: "AI Router",
    shortLabel: "Router",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Execution",
    description: "Local deterministic AI subscription router, token budget, model catalog, and fallback route cockpit.",
  },
  {
    id: "capabilities",
    path: "/capabilities",
    label: "Capabilities",
    shortLabel: "Capabilities",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Execution",
    description: "Tool readiness, policy boundaries, adapter health, and production routing.",
  },
  {
    id: "creative",
    path: "/creative",
    label: "Creative",
    shortLabel: "Creative",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Production",
    description: "Creative briefs, production plans, render previews, and artifact flow.",
  },
  {
    id: "creative-executor",
    path: "/creative-executor",
    label: "Guarded Creative Executor",
    shortLabel: "Executor",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Production",
    description: "Dry-run-first creative executor control plane with execution disabled.",
  },
  {
    id: "local-bridge-health",
    path: "/local-bridge-health",
    label: "Local Bridge Health",
    shortLabel: "Bridge Health",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Production",
    description: "Preview/manual-only local bridge health readiness and setup guide.",
  },
  {
    id: "health-probe",
    path: "/health-probe",
    label: "Future Guarded Health Probe",
    shortLabel: "Health Probe",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Production",
    description: "Metadata-only/manual-first guarded probe request and readiness update review.",
  },
  {
    id: "comfyui",
    path: "/comfyui",
    label: "ComfyUI Adapter Preview",
    shortLabel: "ComfyUI",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Production",
    description: "Preview-only ComfyUI workflow manifest, prompt nodes, approval packet, and future executor handoff.",
  },
  {
    id: "creative-bridge",
    path: "/creative-bridge",
    label: "Creative Bridge",
    shortLabel: "Creative Bridge",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Production",
    description: "Creative Local Bridge profile, adapter readiness, approval packet, and artifact capture plan.",
  },
  {
    id: "history",
    path: "/history",
    label: "History",
    shortLabel: "History",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Memory",
    description: "Activity intelligence, local timeline, notes, decisions, and exports.",
  },
  {
    id: "entry",
    path: "/entry",
    label: "Quick Launch",
    shortLabel: "Entry",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Utility",
    description: "Structured task launchpad that hands off directly into Workspace.",
  },
  {
    id: "operator",
    path: "/clawd",
    label: "Operator",
    shortLabel: "Operator",
    priority: "secondary",
    showInGlobalNav: true,
    group: "Execution",
    description: "Approval-driven snapshot, plan, diff, apply, test, and checkpoint loop.",
  },
] as const;

export function getCodexForgeRoute(pathname: string): CodexForgeRoute | undefined {
  const normalized = pathname === "" ? "/" : pathname;

  return CODEXFORGE_ROUTES.find((route) => {
    if (route.path === "/") return normalized === "/";
    return normalized === route.path || normalized.startsWith(`${route.path}/`);
  });
}
