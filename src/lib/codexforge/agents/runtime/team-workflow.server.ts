import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { openCreatorNativeRoot } from "../../creator/creator-native-filesystem.server";
import { JarvisChatPolicyError } from "../../jarvis-chat/jarvis-chat-policy";
import type { AgentProgress } from "./agent-progress";
import { verifyReceipts } from "./specialist-proof.server";
import { suggestLead } from "./specialist-selection";
import { isWorkflow, teamRoles, type TeamCommand, type TeamStart, type TeamStep, type Workflow } from "./team-workflow";

type Store = { scope: string; directory: string[] };
type Memory = AgentProgress["memory"];
const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const prefix = (store: Store) => "team-" + store.scope + "-";
const code = (e: unknown) => e instanceof Error && "code" in e ? e.code : "";
const conflict = () => new JarvisChatPolicyError(409, "source_changed", "Refresh the team workflow and review the current evidence.");

export function currentEvidence(team: Workflow, memory: Memory) {
  const base = memory.find(m => m.sourceId === team.sourceId && m.revision === team.sourceRevision);
  if (!base) return false;
  return team.comparison === null || memory.some(m => m.revision === team.comparison &&
    m.check === base.check && m.at < base.at && m.sourceId !== base.sourceId);
}

// Pin the original comparison. A later run must not rewrite an accepted handoff.
function createTeam(input: TeamStart, snapshot: AgentProgress): Workflow {
  const { goal, id, members, sourceId, revision } = input;
  const source = snapshot.memory.find(m => m.sourceId === sourceId && m.revision === revision);
  if (!source) throw conflict();
  const recommendation = suggestLead(snapshot, sourceId, members, goal);
  const earlier = snapshot.memory.find(m => m.check === source.check && m.at < source.at);
  const lead = input.lead ?? recommendation.task;
  if (!lead) throw new JarvisChatPolicyError(409, "lead_required", "Choose a lead. " + recommendation.reason);
  if (input.expectedLead && lead !== input.expectedLead) throw conflict();
  return { id, goal, sourceId, sourceRevision: revision, comparison: earlier?.revision ?? null,
    reason: (input.lead ? "You chose " + teamRoles[lead] + ". " : "") + recommendation.reason,
    order: [lead, ...members.filter(m => m !== lead)], revision: 1, updatedAt: Date.now(), status: "ready", steps: [] };
}

type Produce = (team: Workflow, at: number) => TeamStep;
function advance(team: Workflow, command: Exclude<TeamCommand, TeamStart>, produce: Produce): Workflow {
  const { status, steps, order } = team;
  if (command.expectedRevision !== team.revision || status === "completed" || status === "cancelled") throw conflict();
  const updatedAt = Date.now();
  const updated = { ...team, updatedAt, revision: team.revision + 1 };
  switch (command.action) {
    case "team_cancel": return { ...updated, status: "cancelled" };
    case "team_pause":
      if (status === "paused") throw conflict();
      return { ...updated, status: "paused" };
    case "team_resume":
      if (status !== "paused") throw conflict();
      return { ...updated, status: steps.at(-1)?.acceptedAt === null ? "review" : "ready" };
    case "team_produce":
      if (status !== "ready") throw conflict();
      return { ...updated, status: "review", steps: [...steps, produce(team, updatedAt)] };
    case "team_accept":
      if (status !== "review") throw conflict();
      return { ...updated, status: steps.length === order.length ? "completed" : "ready",
        steps: steps.map((step, i) => i === steps.length - 1 ? { ...step, acceptedAt: updatedAt } : step) };
  }
}

function decode(store: Store, file: string, raw: Buffer) {
  const { workflow, startKey, seal } = JSON.parse(raw.toString("utf8"));
  if (!isWorkflow(workflow) || file !== prefix(store) + workflow.id + ".json" ||
      seal !== hash("team-v1", store.scope, startKey, workflow)) throw new Error("Invalid team record.");
  return { workflow, startKey };
}

export function readTeams(store: Store, memory: Memory) {
  let root;
  try { root = openCreatorNativeRoot(store.directory, "existing"); }
  catch (error) { if (code(error) === "not_found") return []; throw error; }
  try {
    const teams: Workflow[] = [];
    for (const name of root.listDirectory([])) {
      if (!name.startsWith(prefix(store)) || !name.endsWith(".json")) continue;
      const { workflow } = decode(store, name, root.readFile([name], 32768));
      if (currentEvidence(workflow, memory)) {
        verifyReceipts(workflow, memory);
        teams.push(workflow);
      }
    }
    return teams.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  } finally { root.close(); }
}

export function saveTeam(store: Store, snapshot: AgentProgress, command: TeamCommand, produce: Produce) {
  const file = prefix(store) + command.id + ".json";
  const root = openCreatorNativeRoot(store.directory, "persistent");
  try {
    const raw = root.listDirectory([]).includes(file) ? root.readFile([file], 32768) : null;
    const old = raw && decode(store, file, raw);
    if (old && !currentEvidence(old.workflow, snapshot.memory)) throw conflict();
    let workflow: Workflow;
    let startKey: string;
    if (command.action === "team_start") {
      startKey = hash(command.goal, command.sourceId, command.revision, command.members, command.lead);
      if (command.expectedLead) startKey = hash(startKey, command.expectedLead);
      if (command.startFirst) startKey = hash(startKey, "start-first-v1");
      if (old) {
        if (old.startKey !== startKey) throw conflict();
        return;
      }
      workflow = createTeam(command, snapshot);
      // Pure local preparation. Publish the choice and first unaccepted output
      // together under the same exclusive key, never an automatic handoff.
      if (command.startFirst) {
        workflow = advance(workflow, { action: "team_produce", id: command.id, expectedRevision: 1 }, produce);
      }
    } else {
      if (!old) throw conflict();
      startKey = old.startKey;
      workflow = advance(old.workflow, command, produce);
    }
    if (!isWorkflow(workflow)) throw new Error("Invalid team transition.");
    verifyReceipts(workflow, snapshot.memory);
    const seal = hash("team-v1", store.scope, startKey, workflow);
    const bytes = Buffer.from(JSON.stringify({ workflow, startKey, seal }));
    const temp = randomUUID() + ".tmp";
    if (raw) root.writeAtomicReplace([file], temp, bytes, raw, null, null);
    else root.writeAtomicExclusive([file], temp, bytes);
  } catch (error) {
    if (["already_exists", "compare_mismatch", "conflict", "busy"].includes(String(code(error)))) throw conflict();
    throw error;
  } finally { root.close(); }
}
