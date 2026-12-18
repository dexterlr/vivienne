import type { AgentProgress } from "@/lib/codexforge/agents/runtime/agent-progress";
import { isWorkflow, type TeamCommand } from "@/lib/codexforge/agents/runtime/team-workflow";
import { specialistTasks, type SpecialistTask } from "@/lib/codexforge/agents/runtime/specialist-tasks";
import { maxReviews, scoreReview, validMeasurements, type ReviewRequest } from "@/lib/codexforge/agents/runtime/specialist-review";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function strings(value: unknown) {
  return Array.isArray(value) && value.every(s => typeof s === "string");
}

function isProgress(value: unknown): value is AgentProgress {
  if (!isRecord(value) || !Array.isArray(value.roles) || !Array.isArray(value.tasks) || !Array.isArray(value.memory) ||
      (value.environment !== "project" && value.environment !== "fixture") ||
      !value.memory.every(source => isRecord(source) && typeof source.sourceId === "string" &&
        typeof source.at === "string" && Number.isFinite(Date.parse(source.at)) &&
        typeof source.revision === "string" && /^[a-f0-9]{64}$/u.test(source.revision) &&
        typeof source.reportId === "string" && typeof source.check === "string" && isCount(source.passedAssertions) &&
        source.passedAssertions !== 0)) return false;
  const ids = new Map(value.memory.map(s => [s.sourceId, s]));
  const memory = value.memory;
  if (!Array.isArray(value.teams) || !value.teams.every(w => {
    if (!isWorkflow(w)) return false;
    if (w.steps.some(step => step.receipt &&
        !specialistTasks.some(t => t.task === step.task && t.role === step.receipt?.role))) return false;
    const base = ids.get(w.sourceId);
    return base?.revision === w.sourceRevision && (!w.comparison || memory.some(m =>
      m.revision === w.comparison && m.check === base.check && m.at < base.at));
  })) return false;
  const validRow = (row: unknown, task?: SpecialistTask) => isRecord(row) && typeof row.role === "string" &&
    typeof row.label === "string" && typeof row.goal === "string" && Array.isArray(row.sources) &&
    row.sources.length === row.count && row.sources.every(source => {
      if (!isRecord(source) || !ids.has(source.sourceId) || typeof source.episodeId !== "string" ||
          typeof source.step !== "string" || !strings(source.priorEpisodeIds)) return false;
      const p = source.proposal;
      if (!task) return p === undefined && source.reviews === undefined && source.rerun === undefined;
      if (source.rerun !== undefined) {
        const other = source.rerun;
        if (!isRecord(other) || !ids.has(other.sourceId) || other.sourceId === source.sourceId ||
            typeof other.at !== "string" || !Number.isFinite(Date.parse(other.at))) return false;
        const earlier = ids.get(source.sourceId), later = ids.get(other.sourceId);
        if (earlier.check !== later.check || later.at !== other.at || later.at <= earlier.at ||
            other.delta !== later.passedAssertions - earlier.passedAssertions) return false;
      }
      return isRecord(p) && typeof p.focus === "string" && typeof p.boundary === "string" &&
        typeof p.relatedName === "boolean" && strings(p.checks) && Array.isArray(source.reviews) &&
        source.reviews.length <= maxReviews && source.reviews.every(r => {
          if (!isRecord(r) || typeof r.episodeId !== "string" || !/^episode:agent-plan:[a-f0-9]{64}$/u.test(r.episodeId) ||
              typeof r.at !== "number" || !isCount(r.at) || !Number.isFinite(new Date(r.at).getTime()) ||
              (r.origin !== "practice" && r.origin !== "observed") || !Array.isArray(r.values) ||
              !validMeasurements(task, r.origin, r.values)) return false;
          const score = scoreReview(task, { origin: r.origin, values: r.values });
          return r.passed === score.passed && r.next === score.next;
        });
    });
  return ids.size === value.memory.length && value.roles.every(row => validRow(row)) &&
    value.tasks.length === specialistTasks.length && value.tasks.every((row, i) => validRow(row, specialistTasks[i].task) &&
      row.task === specialistTasks[i].task && row.role === specialistTasks[i].role);
}

type Selection = { role: string; sourceId: string } | { task: SpecialistTask; sourceId: string; revision: string };
export async function requestProgress(options: { signal: AbortSignal } | Selection | ReviewRequest | TeamCommand): Promise<AgentProgress> {
  const response = await fetch("/api/codexforge/agent-progress", {
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    ...("signal" in options
      ? { signal: options.signal, headers: { Accept: "application/json" } }
      : {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify("action" in options ? options : "task" in options
          ? { task: options.task, sourceId: options.sourceId, revision: options.revision }
          : { role: options.role, sourceId: options.sourceId }),
      }),
  });
  if (!response.ok) throw new Error("Specialist progress is unavailable.");
  const data: unknown = await response.json();
  if (!isRecord(data) || data.ok !== true || !isProgress(data.progress)) {
    throw new Error("The specialist progress response could not be read.");
  }
  return data.progress;
}
