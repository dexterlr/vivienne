import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { filterProjectEvidence } from "../../brain/learning/chat-table-evidence";
import { isCountedCheckRun } from "../../brain/learning/counted-check-run";
import { readAllRetainedChatMemory } from "../../brain/learning/retained-chat-memory.server";
import { createEpisode } from "../../brain/runtime/episode-manager";
import { openCreatorNativeRoot, type CreatorNativeRoot } from "../../creator/creator-native-filesystem.server";
import { JarvisChatPolicyError } from "../../jarvis-chat/jarvis-chat-policy";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";
import { orchestrateCodexForgeAgentRuntime } from "./agent-orchestrator";
import { followUp, specialistGoals, type AgentProgress, type ProjectCheck, type SpecialistEpisode } from "./agent-progress";
import { specialistTasks, type SpecialistTask } from "./specialist-tasks";
import { isReviewRequest, maxReviews, scoreReview, validMeasurements, type Measurements, type ReviewRequest, type SpecialistReview } from "./specialist-review";
import { listCodexForgeAgentRuntimeProfiles } from "./agent-registry";
import type { CodexForgeAgentRuntimeRole } from "./agent-types";
import { isTeamCommand, type TeamCommand } from "./team-workflow";
import type { TeamContext } from "./team-output";
import { readTeams, saveTeam } from "./team-workflow.server";
import { issueReceipt } from "./specialist-proof.server";

type CheckedRun = { check: ProjectCheck; fingerprint: string; at: string };
type PlannedCheck = { role: CodexForgeAgentRuntimeRole; task?: SpecialistTask; source: CheckedRun; key: string };
const profiles = listCodexForgeAgentRuntimeProfiles();
const choices: readonly Pick<PlannedCheck, "role" | "task">[] = [...profiles, ...specialistTasks];

function digest(...parts: (string | number)[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function errorCode(error: unknown) {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

// The retained archive was admitted by the Brain collector for this checkout. Never
// accept a workspace, episode, report body, or assertion count from the browser.
function projectState() {
  const identity = resolveJarvisCreatorRuntimeIdentity();
  const scope = digest(realpathSync.native(CODEXFORGE_PROJECT_ROOT), identity.key);
  const directory = [".codexforge", ...(identity.testSuffix ? ["brain-tests", identity.testSuffix] : ["brain"]), "agent-progress"];
  const runs = new Map<string, CheckedRun>();
  const ambiguous = new Set<string>();
  const owners = new Map<string, string>();
  const entries = filterProjectEvidence(readAllRetainedChatMemory(identity.testSuffix ?? undefined));
  for (const entry of entries) {
    const run = entry.countedRuns?.[0];
    if (entry.sourceType !== "codex-chat" || entry.kind !== "worked" ||
        !["Command result", "Assistant report"].includes(entry.sourceLabel) ||
        !isCountedCheckRun(run) || entry.outcomeRunId !== run.executionId || run.passedAssertions < 1) continue;
    const sourceId = `codex-chat:${entry.sourceId}:command:${run.executionId}`;
    const execution = `${run.threadId}:${run.executionId}`;
    const owner = owners.get(execution);
    if (owner && owner !== sourceId) {
      ambiguous.add(owner);
      ambiguous.add(sourceId);
    }
    owners.set(execution, sourceId);
    const fingerprint = digest(scope, sourceId, run.threadId, run.turnId, run.at, run.check, run.passedAssertions);
    const previous = runs.get(sourceId);
    if (previous && previous.fingerprint !== fingerprint) ambiguous.add(sourceId);
    // An assistant summary may be the retained report that carries the measured command.
    // Prefer the command's own report if both are available.
    if (!previous || entry.sourceLabel === "Command result") {
      runs.set(sourceId, { check: { sourceId, reportId: entry.id, check: run.check, passedAssertions: run.passedAssertions }, fingerprint, at: run.at });
    }
  }
  for (const id of ambiguous) runs.delete(id);
  const latest = new Map<string, CheckedRun>();
  for (const run of runs.values()) {
    const other = latest.get(run.check.check);
    if (!other || run.at > other.at || (run.at === other.at && run.check.sourceId < other.check.sourceId)) {
      latest.set(run.check.check, run);
    }
  }
  function later(source: CheckedRun) {
    const rerun = latest.get(source.check.check);
    return rerun && rerun.at > source.at ? rerun : undefined;
  }
  return { scope, directory, runs, later, fixture: !!identity.testSuffix };
}

type ProjectState = ReturnType<typeof projectState>;

function planKey(role: CodexForgeAgentRuntimeRole, source: CheckedRun, task?: SpecialistTask): PlannedCheck {
  if (task) return { role, source, task, key: digest("specialist-task-v1", task, role, source.fingerprint) };
  return { role, source, key: digest("specialist-plan-v1", role, source.fingerprint) };
}

function stepHash({ step, proposal }: Pick<SpecialistEpisode, "step" | "proposal">) {
  return proposal ? digest(step, JSON.stringify(proposal)) : digest(step);
}

function makeEpisode(state: ProjectState, plan: PlannedCheck, at: number,
  peers: Pick<SpecialistEpisode, "episodeId" | "step">[], measurements?: Measurements, team?: TeamContext) {
  const { scope } = state;
  const { role, source, key } = plan;
  const rerun = plan.task && !team ? state.later(source)?.check : undefined;
  const { domain } = specialistGoals[role];
  const goal = team?.goal ?? specialistTasks.find(t => t.task === plan.task)?.goal ?? specialistGoals[role].goal;
  const result = orchestrateCodexForgeAgentRuntime({
    task: { id: key, projectScope: scope, goal, domain, requestedAction: "plan", status: "proposed", risk: "low",
      confidence: 1, filePaths: [], contextHints: [], reasons: ["requested-specialist-follow-up"], createdAt: at },
    projectMemory: { projectScope: scope, check: source.check, priorEpisodes: peers, task: plan.task, rerun, measurements, team },
    now: at,
  });
  const episode = createEpisode(result.episodeInput);
  const event = result.events.find(e => e.source?.id === role && e.metadata?.agentMessageType === "plan" &&
    episode.eventIds.includes(e.id));
  const output = followUp(role, source.check, plan.task);
  const expected = output.proposal ? [output.step, ...output.proposal.checks, output.proposal.boundary] : [output.step];
  if (measurements && plan.task) expected.push(scoreReview(plan.task, measurements).next);
  if (result.plan.decision.primaryAgent !== role || !event || episode.metadata?.projectScope !== scope ||
      (rerun && (!episode.context.includes(rerun.sourceId) || !result.context.signals.some(signal =>
        signal.id === rerun.sourceId && signal.reasons.includes("project-checked-rerun")))) ||
      result.plan.decision.permission !== "read-only" || !episode.context.includes(source.check.sourceId) ||
      !expected.every(action => episode.actions.includes(action)) ||
      !result.context.signals.some(s => s.id === source.check.sourceId && s.kind === "memory")) {
    throw new Error("The specialist episode could not be tied to its checked project source.");
  }
  const priorEpisodeIds = result.context.signals
    .filter(signal => signal.reasons.includes("project-planning-episode") && signal.reasons.includes(source.check.sourceId))
    .map(signal => signal.id);
  const trace = { episodeId: episode.id, planEventId: event.id, priorEpisodeIds, stepDigest: stepHash(output) };
  if (!team) return trace;
  function part(name: string) {
    const action = result.plan.readOnlySteps.find(s => s.agent === role && s.id === key + ":team:" + name);
    if (!action || !episode.actions.includes(action.label)) throw new Error("Missing specialist output.");
    return action.label;
  }
  const product = { output: part("output"), handoff: part("handoff"), next: part("next") };
  const handoff = result.events.filter(e => e.source?.type === "agent-runtime" && e.source.id === role &&
    e.metadata?.agentMessageType === "handoff" && episode.eventIds.includes(e.id) && e.ts === at &&
    e.type === "task.updated" && e.payload.taskId === key && e.payload.summary === JSON.stringify(Object.values(product)));
  if (handoff.length !== 1) throw new Error("The team output has no unique producer event.");
  return { ...trace, product, producer: { role: result.plan.decision.primaryAgent, eventId: handoff[0].id } };
}

// One immutable file per submission slot. The server derives both the project-specific
// plan key and slot; an identical replay can only recover its original result.
const slotKey = (plan: string, index: number) => digest("specialist-review-v1", plan, index);
function reviewKey(slot: string, sample: Measurements) {
  return digest(slot, sample.origin, ...sample.values);
}

function reviewHistory(root: CreatorNativeRoot, files: Set<string>, plan: string, task: SpecialistTask) {
  const reviews: SpecialistReview[] = [];
  for (let i = 0; i < maxReviews; i++) {
    const slot = slotKey(plan, i);
    const file = slot + ".json";
    if (!files.has(file)) break;
    const record = JSON.parse(root.readFile([file], 2048).toString("utf8"));
    if (record?.version !== 1 || !Number.isSafeInteger(record.at) || record.at <= 0 ||
        !validMeasurements(task, record.origin, record.values) || typeof record.eventId !== "string" ||
        !/^event:agent-message:[0-9a-f]{1,8}$/u.test(record.eventId)) throw new Error("Invalid specialist review.");
    const { origin, values, at, eventId } = record;
    const episodeId = "episode:agent-plan:" + reviewKey(slot, { origin, values });
    const score = scoreReview(task, { origin, values });
    if (record.seal !== digest(episodeId, at, eventId, score.passed, score.next)) {
      throw new Error("Specialist review does not match its episode.");
    }
    reviews.push({ episodeId, at, origin, values, ...score });
  }
  return reviews;
}

function currentEpisodes(state: ProjectState) {
  const episodes = new Map<string, SpecialistEpisode>();
  let root: CreatorNativeRoot;
  try { root = openCreatorNativeRoot(state.directory, "existing"); }
  catch (error) { if (errorCode(error) === "not_found") return episodes; throw error; }
  try {
    const files = new Set(root.listDirectory([]));
    if (!files.size) return episodes;
    for (const source of state.runs.values()) {
      const plans = choices.map(({ role, task }) => planKey(role, source, task));
      for (const plan of plans) {
        const { role, task } = plan;
        const file = plan.key + ".json";
        if (!files.has(file)) continue;
        const record = JSON.parse(root.readFile([file], 4096).toString("utf8"));
        if (record?.version !== 1 || record.scope !== state.scope || record.role !== role || record.task !== task ||
            record.sourceId !== source.check.sourceId || record.fingerprint !== source.fingerprint ||
            !Number.isSafeInteger(record.at) || record.at <= 0) throw new Error("Invalid specialist plan receipt.");
        // Read the output captured during the original orchestration. A progress read never
        // runs a specialist. Only peer IDs for this exact measured source revision qualify.
        const output = followUp(role, source.check, task);
        const peerIds = new Set(plans.filter(peer => peer.key !== plan.key)
          .map(peer => "episode:agent-plan:" + peer.key));
        if (record.episodeId !== "episode:agent-plan:" + plan.key || typeof record.planEventId !== "string" ||
            !/^event:agent-message:[0-9a-f]{1,8}$/u.test(record.planEventId) ||
            record.stepDigest !== stepHash(output) || !Array.isArray(record.priorEpisodeIds) ||
            record.priorEpisodeIds.length > peerIds.size || !record.priorEpisodeIds.every((id: unknown) => typeof id === "string" && peerIds.has(id)) ||
            record.seal !== digest(plan.key, record.at, record.episodeId, record.planEventId, record.stepDigest, ...record.priorEpisodeIds)) {
          throw new Error("Invalid specialist episode citation.");
        }
        // The comparison is current project evidence, not an immutable claim about this plan.
        const later = task && state.later(source);
        episodes.set(plan.key, { sourceId: source.check.sourceId, episodeId: record.episodeId, ...output,
          ...(task && { reviews: reviewHistory(root, files, plan.key, task) }),
          ...(later && { rerun: { sourceId: later.check.sourceId, at: later.at,
            delta: later.check.passedAssertions - source.check.passedAssertions } }),
          priorEpisodeIds: record.priorEpisodeIds });
      }
    }
    return episodes;
  } finally { root.close(); }
}

function progress(state: ProjectState, episodes: Map<string, SpecialistEpisode>): AgentProgress {
  const runs = [...state.runs.values()].sort((a, b) => b.at.localeCompare(a.at) || a.check.sourceId.localeCompare(b.check.sourceId));
  const roles = profiles.map(({ role, label, goal }) => {
    const sources = runs.flatMap(run => episodes.get(planKey(role, run).key) ?? []);
    return { role, label, goal, count: sources.length, sources };
  });
  const tasks = specialistTasks.map(profile => {
    const sources = runs.flatMap(run => episodes.get(planKey(profile.role, run, profile.task).key) ?? []);
    return { ...profile, count: sources.length, sources };
  });
  const memory = runs.map(run => ({ ...run.check, revision: run.fingerprint, at: run.at }));
  return { environment: state.fixture ? "fixture" : "project", roles, tasks, memory, teams: readTeams(state, memory) };
}

export function runTeamCommand(command: TeamCommand): AgentProgress {
  if (!isTeamCommand(command)) throw new JarvisChatPolicyError(400, "invalid_request", "Choose a team and a short non-private goal.");
  const state = projectState();
  const snapshot = progress(state, currentEpisodes(state));
  saveTeam(state, snapshot, command, (team, at) => {
    const task = team.order[team.steps.length];
    const profile = specialistTasks.find(row => row.task === task);
    const source = state.runs.get(team.sourceId);
    const prior = team.steps.at(-1);
    if (!profile || !source || prior?.acceptedAt === null) throw new Error("Invalid team context.");
    const earlier = snapshot.memory.find(m => m.revision === team.comparison);
    const key = digest("team-step-v1", source.fingerprint, team.id, task, team.revision);
    const peers = team.steps.map(s => ({ episodeId: s.episodeId, step: s.handoff }));
    const trace = makeEpisode(state, { role: profile.role, source, task, key }, at, peers, undefined,
      { goal: team.goal, at: source.at, earlier, prior });
    if (!("product" in trace) || !trace.product || peers.some(p => !trace.priorEpisodeIds.includes(p.episodeId))) {
      throw new Error("Team handoff was not captured.");
    }
    const step = { task, at, acceptedAt: null, episodeId: trace.episodeId, from: prior?.episodeId ?? null, ...trace.product };
    const receipt = issueReceipt(team, step, trace.producer, snapshot.memory);
    return { ...step, receipt };
  });
  const result = readAgentProgress();
  if (!result.teams.some(t => t.id === command.id)) {
    throw new JarvisChatPolicyError(409, "source_changed", "The project evidence has changed.");
  }
  return result;
}

export function readAgentProgress(): AgentProgress {
  const state = projectState();
  return progress(state, currentEpisodes(state));
}

export function planAgentFollowUp(role: CodexForgeAgentRuntimeRole, sourceId: string): AgentProgress {
  return savePlan(role, sourceId);
}

export function planSpecialistTask(task: SpecialistTask, sourceId: string, revision: string): AgentProgress {
  const profile = specialistTasks.find(row => row.task === task);
  if (!profile) throw new JarvisChatPolicyError(400, "invalid_request", "Choose a supported specialist task.");
  return savePlan(profile.role, sourceId, task, revision);
}

export function assessSpecialistTask(input: ReviewRequest): AgentProgress {
  if (!isReviewRequest(input)) throw new JarvisChatPolicyError(400, "invalid_request", "Enter counts for the selected task.");
  const { task, sourceId, episodeId, expectedCount, values, origin } = input;
  const state = projectState();
  const source = state.runs.get(sourceId);
  const profile = specialistTasks.find(row => row.task === task);
  const conflict = new JarvisChatPolicyError(409, "source_changed", "Refresh the plan and check its latest review.");
  if (!source || !profile || source.fingerprint !== input.revision) throw conflict;
  const plan = planKey(profile.role, source, task);
  const episodes = currentEpisodes(state);
  const current = episodes.get(plan.key);
  if (!current?.reviews || episodeId !== current.episodeId || expectedCount > current.reviews.length) throw conflict;
  const slot = slotKey(plan.key, expectedCount);
  const key = reviewKey(slot, input);
  const confirm = (snapshot: AgentProgress) => {
    const saved = snapshot.tasks.find(row => row.task === task)?.sources.find(item => item.episodeId === episodeId);
    if (saved?.reviews?.[expectedCount]?.episodeId !== "episode:agent-plan:" + key) throw conflict;
    return snapshot;
  };
  if (expectedCount < current.reviews.length) return confirm(progress(state, episodes));
  const at = Date.now();
  const peers = [...episodes.values()].filter(item => item.sourceId === sourceId);
  const trace = makeEpisode(state, { ...plan, key }, at, peers, { origin, values });
  const score = scoreReview(task, input);
  const seal = digest(trace.episodeId, at, trace.planEventId, score.passed, score.next);
  const receipt = { version: 1, at, origin, values, eventId: trace.planEventId, seal };
  const root = openCreatorNativeRoot(state.directory, "persistent");
  try {
    root.writeAtomicExclusive([slot + ".json"], randomUUID() + ".tmp", Buffer.from(JSON.stringify(receipt)));
  } catch (error) {
    if (errorCode(error) !== "already_exists") throw error;
  } finally { root.close(); }
  return confirm(readAgentProgress());
}

function savePlan(role: CodexForgeAgentRuntimeRole, sourceId: string, task?: SpecialistTask, revision?: string): AgentProgress {
  const state = projectState();
  const source = state.runs.get(sourceId);
  if (!source || !profiles.some(profile => profile.role === role)) {
    throw new JarvisChatPolicyError(404, "source_unavailable", "This project has no eligible source for that follow-up.");
  }
  if (task && revision !== source.fingerprint) {
    throw new JarvisChatPolicyError(409, "source_changed", "The project check changed. Refresh and review its current result.");
  }
  const plan = planKey(role, source, task);
  const episodes = currentEpisodes(state);
  if (episodes.has(plan.key)) return progress(state, episodes);
  const peers = [...episodes.values()].filter(item => item.sourceId === sourceId);
  const at = Date.now();
  const trace = makeEpisode(state, plan, at, peers);
  // Keep the plan reference without duplicating check details after their source is withdrawn.
  const seal = digest(plan.key, at, trace.episodeId, trace.planEventId, trace.stepDigest, ...trace.priorEpisodeIds);
  const receipt = { version: 1, scope: state.scope, sourceId, fingerprint: source.fingerprint, role, task, at, ...trace, seal };
  const root = openCreatorNativeRoot(state.directory, "persistent");
  try {
    root.writeAtomicExclusive([plan.key + ".json"], randomUUID() + ".tmp", Buffer.from(JSON.stringify(receipt)));
  } catch (error) {
    if (errorCode(error) !== "already_exists") throw error;
  } finally { root.close(); }
  return readAgentProgress();
}
