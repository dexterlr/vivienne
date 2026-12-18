import type { CodexForgeAgentRuntimeRole } from "./agent-types";
import type { SpecialistTask } from "./specialist-tasks";

export const teamRoles = {
  research: "Research", trading: "Trading", coding: "Coding", creative: "Creative", "work-assistant": "Work Assistant",
} as const satisfies Record<SpecialistTask, string>;
export const teamTasks = Object.keys(teamRoles) as SpecialistTask[];
export const teamActions = ["team_produce", "team_accept", "team_pause", "team_resume", "team_cancel"] as const;
export type TeamStart = {
  action: "team_start"; id: string; goal: string; sourceId: string; revision: string;
  members: SpecialistTask[]; lead: SpecialistTask | null;
  expectedLead?: SpecialistTask;
  /** Explicitly confirmed from a local brief. Produce just the first document for review. */
  startFirst?: true;
};
export type TeamCommand = TeamStart | { action: typeof teamActions[number]; id: string; expectedRevision: number };
export type WorkReceipt = {
  version: 1; role: CodexForgeAgentRuntimeRole; eventId: string; revision: number; digest: string;
  checks: { label: string; passed: boolean }[];
};
export type TeamStep = {
  task: SpecialistTask; episodeId: string; from: string | null; at: number; acceptedAt: number | null;
  output: string; handoff: string; next: string;
  receipt?: WorkReceipt;
};
export type Workflow = {
  id: string; goal: string; sourceId: string; sourceRevision: string; comparison: string | null;
  reason: string; order: SpecialistTask[]; revision: number; updatedAt: number;
  status: "ready" | "review" | "paused" | "cancelled" | "completed"; steps: TeamStep[];
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const digest = /^[0-9a-f]{64}$/u;
const episode = /^episode:agent-plan:[0-9a-f]{64}$/u;
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;
const positive = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const membersValid = (v: unknown, minimum = 2): v is SpecialistTask[] => Array.isArray(v) && v.length >= minimum &&
  v.length <= teamTasks.length && v.every(task => teamTasks.includes(task)) && new Set(v).size === v.length;

// A short public topic, never a prompt, transcript, address or tool instruction.
export const validGoal = (v: unknown): v is string => text(v, 100) && v.length >= 5 && v === v.trim() &&
  /^[\p{L}\p{N}][\p{L}\p{N} ,.'’()&?–-]+$/u.test(v) &&
  !/\d{7}|\b(?:password|secret|token|api key|bearer)\b|\S{36}/iu.test(v);

export function isTeamCommand(input: unknown): input is TeamCommand {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const c = input as TeamCommand;
  if (!text(c.id, 36) || !uuid.test(c.id)) return false;
  if (c.action !== "team_start") return Object.keys(c).length === 3 &&
    teamActions.includes(c.action) && positive(c.expectedRevision);
  if ("startFirst" in c && c.startFirst !== true) return false;
  const size = 7 + Number(!!c.startFirst) + Number("expectedLead" in c);
  return Object.keys(c).length === size && validGoal(c.goal) && text(c.sourceId, 256) &&
    text(c.revision, 64) && digest.test(c.revision) && membersValid(c.members, c.startFirst ? 1 : 2) &&
    ("expectedLead" in c
      ? c.lead === null && !!c.expectedLead && c.members.includes(c.expectedLead)
      : c.lead === null ? !c.startFirst : c.members.includes(c.lead));
}

function validReceipt(r: WorkReceipt, revision: number) {
  return r && r.version === 1 && text(r.role, 64) && text(r.eventId, 40) && /^event:agent-message:[0-9a-f]{1,8}$/u.test(r.eventId) &&
    positive(r.revision) && r.revision < revision && text(r.digest, 64) && digest.test(r.digest) &&
    Array.isArray(r.checks) && r.checks.length === 3 && r.checks.every(c => c && text(c.label, 160) && typeof c.passed === "boolean");
}

export function isWorkflow(input: unknown): input is Workflow {
  if (!input || typeof input !== "object") return false;
  const w = input as Workflow;
  if (!text(w.id, 36) || !uuid.test(w.id) || !validGoal(w.goal) || !membersValid(w.order, 1) ||
      !text(w.reason, 500) || !positive(w.revision) || !positive(w.updatedAt) || !text(w.sourceId, 256) ||
      !text(w.sourceRevision, 64) || !digest.test(w.sourceRevision) ||
      !(w.comparison === null || (text(w.comparison, 64) && digest.test(w.comparison) && w.comparison !== w.sourceRevision)) ||
      !Array.isArray(w.steps) || w.steps.length > w.order.length || (w.order.length === 1 && !w.steps.length)) return false;
  const pending = w.steps.at(-1)?.acceptedAt === null;
  const done = w.order.length === w.steps.length && !pending;
  if (done ? w.status !== "completed" : !["paused", "cancelled", pending ? "review" : "ready"].includes(w.status)) return false;
  return w.steps.every((s, i) => s && s.task === w.order[i] && positive(s.at) && text(s.episodeId, 90) &&
    episode.test(s.episodeId) && s.from === (w.steps[i - 1]?.episodeId ?? null) &&
    (positive(s.acceptedAt) || (s.acceptedAt === null && i === w.steps.length - 1)) &&
    text(s.output, 1500) && text(s.handoff, 300) && text(s.next, 500) &&
    (s.receipt === undefined || validReceipt(s.receipt, w.revision)));
}
