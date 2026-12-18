import type { CodexForgeAgentRuntimeRole, CodexForgeAgentRuntimeTask } from "./agent-types";
import type { Measurements, SpecialistReview } from "./specialist-review";
import type { TeamContext } from "./team-output";
import type { Workflow } from "./team-workflow";
import { specialistTasks, taskProposal, type SpecialistTask, type TaskProposal } from "./specialist-tasks";

export type ProjectCheck = Readonly<{ sourceId: string; reportId: string; check: string; passedAssertions: number }>;
export type SpecialistEpisode = Readonly<{
  sourceId: string;
  episodeId: string;
  step: string;
  priorEpisodeIds: readonly string[];
  proposal?: TaskProposal;
  reviews?: readonly SpecialistReview[];
  rerun?: { sourceId: string; at: string; delta: number };
}>;
export type TaskProgress = typeof specialistTasks[number] & {
  readonly count: number;
  readonly sources: readonly SpecialistEpisode[];
};
export type AgentProgress = Readonly<{
  teams: readonly Workflow[];
  environment: "fixture" | "project";
  roles: ReadonlyArray<{
    role: CodexForgeAgentRuntimeRole;
    label: string;
    goal: string;
    count: number;
    sources: readonly SpecialistEpisode[];
  }>;
  tasks: readonly TaskProgress[];
  memory: readonly (ProjectCheck & { revision: string; at: string })[];
}>;

// Each completed goal is a distinct, source-linked planning episode. These roles plan work.
export const specialistGoals = {
  PlannerAgent: { domain: "planning", goal: "Sequence a follow-up around a checked baseline.",
    action: "Use the baseline to order the change, its verification and its handoff." },
  ExecutionAgent: { domain: "implementation", goal: "Plan an implementation change with a named acceptance check.",
    action: "Identify the smallest implementation change and use the baseline check for acceptance." },
  VerificationAgent: { domain: "verification", goal: "Specify a rerun with a measured assertion count.",
    action: "Rerun the same check and compare the assertion total and individual results." },
  RefactorAgent: { domain: "refactor", goal: "Define a behavior-preservation check for a refactor.",
    action: "Compare this check before and after the refactor and investigate changed coverage." },
  ResearchAgent: { domain: "research", goal: "Separate a cited observation from an open research question.",
    action: "Cite the observed run and identify one question its assertions leave open." },
  MemoryCuratorAgent: { domain: "memory", goal: "Plan a memory review against an original execution ID.",
    action: "Group retellings under the original execution ID and keep independent reruns separate." },
  GraphOptimizerAgent: { domain: "graph", goal: "Plan a source link between a check and its evidence.",
    action: "Review the link from the check to its execution and flag duplicate edges." },
  RiskAnalysisAgent: { domain: "risk", goal: "Specify a stop condition for a change using a checked baseline.",
    action: "Pause the change if this check fails or its measured coverage drops." },
} as const satisfies Record<CodexForgeAgentRuntimeRole, { domain: CodexForgeAgentRuntimeTask["domain"]; goal: string; action: string }>;

export type SpecialistProjectMemory = Readonly<{
  projectScope: string;
  task?: SpecialistTask;
  check: ProjectCheck;
  rerun?: ProjectCheck;
  measurements?: Measurements;
  team?: TeamContext;
  priorEpisodes: readonly Pick<SpecialistEpisode, "episodeId" | "step">[];
}>;

export function memoryForTask(task: CodexForgeAgentRuntimeTask, memory?: SpecialistProjectMemory) {
  if (!task.projectScope || task.projectScope !== memory?.projectScope) return undefined;
  if (memory.rerun && (memory.check.check !== memory.rerun.check || memory.check.sourceId === memory.rerun.sourceId)) {
    throw new Error("A comparison requires two executions of the same check.");
  }
  return memory;
}

export function specialistStep(role: CodexForgeAgentRuntimeRole, check: ProjectCheck) {
  return `${specialistGoals[role].action} Baseline: ${check.check} passed ${check.passedAssertions} assertion${check.passedAssertions === 1 ? "" : "s"}.`;
}

export function followUp(role: CodexForgeAgentRuntimeRole, check: ProjectCheck, task?: SpecialistTask) {
  if (!task) return { step: specialistStep(role, check) };
  const profile = specialistTasks.find(row => row.task === task && row.role === role);
  if (!profile) throw new Error("The selected task does not match the planning role.");
  const proposal = taskProposal(task, check);
  const baseline = `${check.check} passed ${check.passedAssertions} assertion${check.passedAssertions === 1 ? "" : "s"}.`;
  return { step: `${profile.label}: ${proposal.focus}. Project baseline: ${baseline}`, proposal };
}
