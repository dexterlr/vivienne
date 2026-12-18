import type { AgentProgress } from "./agent-progress";
import { specialistTasks } from "@/lib/codexforge/agents/runtime/specialist-tasks";
import { isWorkflow, type TeamStep, type WorkReceipt, type Workflow } from "@/lib/codexforge/agents/runtime/team-workflow";

type Contribution = {
  team: Workflow; step: TeamStep; receipt: WorkReceipt; passed: boolean; credited: boolean;
};

// Input is the server-verified workflow snapshot. Never derive a producer from
// assignment, lead choice, timing, filename matches, or an operator review.
export function specialistPerformance({ teams, memory }: Pick<AgentProgress, "teams" | "memory">) {
  const sources = new Map(memory.map(m => [m.revision, m]));
  const items = new Map<string, Contribution>();
  const conflicts = new Set<string>();
  for (const team of teams) {
    if (!isWorkflow(team)) continue;
    const base = sources.get(team.sourceRevision);
    const earlier = team.comparison && sources.get(team.comparison);
    if (!base || base.sourceId !== team.sourceId || (team.comparison &&
        (!earlier || earlier.check !== base.check || earlier.at >= base.at))) continue;
    for (const step of team.steps) {
      const receipt = step.receipt;
      if (!receipt || !specialistTasks.some(t => t.task === step.task && t.role === receipt.role)) continue;
      const previous = items.get(step.episodeId);
      if (previous) {
        if (previous.team.id !== team.id || previous.team.status !== team.status ||
            previous.team.revision !== team.revision || JSON.stringify(previous.step) !== JSON.stringify(step)) {
          conflicts.add(step.episodeId);
        }
        continue;
      }
      const passed = receipt.checks.every(c => c.passed);
      const credited = passed && team.status !== "cancelled" && step.acceptedAt !== null && step.acceptedAt >= step.at;
      items.set(step.episodeId, { team, step, receipt, passed, credited });
    }
  }
  for (const id of conflicts) items.delete(id);
  const results = [...items.values()].sort((a, b) => b.step.at - a.step.at || a.step.episodeId.localeCompare(b.step.episodeId));
  return specialistTasks.map(({ task, label, role }) => {
    const entries = results.filter(item => item.step.task === task);
    return { task, label, role, entries,
      passed: entries.filter(item => item.passed).length,
      credited: entries.filter(item => item.credited).length,
      pending: entries.filter(item => item.step.acceptedAt === null && item.team.status !== "cancelled").length,
      cancelled: entries.filter(item => item.team.status === "cancelled").length,
    };
  });
}
