import "server-only";
import { readPlanUsage, readComparisonUsage } from "../chatgpt/plan-chat-policy.server";
import { recentScores } from "../chatgpt/plan-fit";
import { readReport } from "./report.server";
import { tokenResults } from "./token-results.server";
import { checkedMethodReason } from "../chatgpt/brain-chat-routing";
import { createJarvisChatPersistence, createJarvisChatPersistenceForTesting, type JarvisChatPersistence } from "../jarvis-chat/jarvis-chat-persistence.server";
import { createJarvisChatLifecycleAdapter, type JarvisChatLifecycleAdapter } from "../jarvis-chat/jarvis-chat-private-alpha-adapter.server";
import type { JarvisChatConversation, JarvisChatTurn } from "../jarvis-chat/jarvis-chat-types";
import { resolveJarvisCreatorRuntimeIdentity } from "../jarvis-chat/jarvis-creator-runtime-identity.server";

const sampleLimit = 30;
type Binding = NonNullable<JarvisChatTurn["runBinding"]>;
type LocalRequest = Parameters<JarvisChatLifecycleAdapter["getRun"]>[0] & {
  runRevision: number; approvalScopeHash: string; runtimeModel: Binding["runtimeModel"];
};
type TokenPair = { input: number | null; output: number | null };
type Row = {
  at: string; source: string; assisted: string | null; memory: boolean; potential: boolean;
  local: TokenPair; outside: TokenPair; lookup?: LocalRequest; elapsedMs: number | null;
};
const zero = { input: 0, output: 0 };
const unknown = { input: null, output: null };

// Project only accounting metadata under the existing read-only chat catalogue lease.
// Never retain titles, prompts, answer text, model-supplied identifiers or email sources.
function project(conversation: JarvisChatConversation): Row[] {
  const rows: Row[] = [];
  for (const turn of conversation.turns) {
    if (turn.state !== "succeeded" || !turn.assistantMessage || turn.userMessage.gmailSource ||
        turn.newsBriefId !== undefined || turn.codingProposalId !== undefined) continue;
    const routing = turn.brainRouting;
    const decision = routing?.decision;
    const planSelected = Boolean(routing?.mode === "on" && routing.planProfileId && routing.planRegistrationId);
    const at = turn.assistantMessage.createdAt || turn.updatedAt;
    const elapsed = Date.parse(at) - Date.parse(turn.requestedAt);
    const elapsedMs = Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
    const outside = decision ? { input: decision.inputTokens, output: decision.outputTokens } : zero;
    if (decision?.route === "memory" && routing?.resultOrigin === "brain-memory" && !turn.runBinding) {
      rows.push({ at, elapsedMs, source: "Brain memory", assisted: null, memory: true, potential: planSelected, local: zero, outside: zero });
    } else if (decision?.route === "plan" && routing?.resultOrigin === "chatgpt-plan" && !turn.runBinding && planSelected) {
      const source = decision.responseModel === "gpt-6.2-sol" ? "GPT Sol" :
        decision.responseModel === "gpt-6.2-astra" ? "GPT Astra" : "GPT plan · model unconfirmed";
      rows.push({ at, elapsedMs, source, assisted: null, memory: false, potential: false, local: zero, outside });
    } else if (turn.runBinding && (!routing || routing.resultOrigin === "ollama-local" || routing.resultOrigin === "brain-teacher-guided-local")) {
      const binding = turn.runBinding;
      const method = decision?.route === "local" && Boolean(decision.guidance) &&
        decision.reason === checkedMethodReason &&
        outside.input === 0 && outside.output === 0;
      const assisted = decision?.route === "teacher" ? (decision.teacherProvider === "anthropic" ? "Claude review" : "GPT review") :
        method ? "Brain method" : outside.input === null || outside.output === null ? "External usage unknown" :
        outside.input || outside.output ? "External review" : null;
      rows.push({ at, elapsedMs, source: binding.runtimeModel === "gpt-oss:120b" ? "Local 120B" : "Local 20B",
        assisted, memory: method, potential: planSelected && method, local: unknown, outside,
        lookup: { conversationId: conversation.conversationId, turnId: turn.turnId, ownershipBindingId: turn.ownershipBindingId,
          runId: binding.sourceRunId, runRevision: binding.runRevision, runtimeModel: binding.runtimeModel,
          approvalScopeHash: binding.approvalScopeHash } });
    }
  }
  return rows;
}

async function localUsage(lookup: LocalRequest, lifecycle?: Pick<JarvisChatLifecycleAdapter, "getRun">): Promise<TokenPair> {
  if (!lifecycle) return unknown;
  try {
    const run = await lifecycle.getRun(lookup);
    const record = run.execution;
    if (run.runId !== lookup.runId || run.state !== "succeeded" || run.revision !== lookup.runRevision ||
        record?.status !== "succeeded" || record.provider !== "ollama-local" || record.model !== lookup.runtimeModel ||
        record.approvalScopeHash !== lookup.approvalScopeHash) return unknown;
    return { input: record.promptEvalCount, output: record.evalCount };
  } catch { return unknown; }
}

function summarizeWeek(rows: Row[]) {
  const times = rows.flatMap(row => row.elapsedMs === null ? [] : [row.elapsedMs]).sort((a,b)=>a-b);
  const mid = Math.floor(times.length/2);
  const medianMs = !times.length ? null : times.length%2 ? times[mid] : (times[mid-1]+times[mid])/2;
  return { replies:rows.length, memory:rows.filter(r=>r.memory).length,
    onDevice:rows.filter(r=>r.source==="Brain memory" || (r.lookup && (!r.assisted || r.assisted==="Brain method") &&
      r.outside.input === 0 && r.outside.output === 0)).length,
    potential:rows.filter(r=>r.potential).length, medianMs, timed:times.length };
}

export async function inspectActivity(chat: Pick<JarvisChatPersistence, "projectLiveConversations">,
  lifecycle?: Pick<JarvisChatLifecycleAdapter, "getRun">, now = Date.now()) {
  const projected = await chat.projectLiveConversations(project);
  const week = 7 * 86400000;
  const within = (start: number) => projected.filter(row => {
    const age = now - Date.parse(row.at);
    return (start === 0 ? age >= 0 : age > start) && age <= start + week;
  });
  const weekly = { current:summarizeWeek(within(0)),previous:summarizeWeek(within(week)) };
  const recent = projected.sort((a, b) => b.at.localeCompare(a.at)).slice(0, sampleLimit);
  const rows = [];
  for (const { lookup, ...row } of recent) {
    const local = lookup ? await localUsage(lookup, lifecycle) : row.local;
    rows.push({ ...row, local });
  }
  return { rows, weekly };
}

export async function inspectChatUsage(chat: Pick<JarvisChatPersistence, "projectLiveConversations">,
  lifecycle?: Pick<JarvisChatLifecycleAdapter, "getRun">) {
  return (await inspectActivity(chat,lifecycle)).rows;
}

export async function readEfficiency() {
  const { testSuffix } = resolveJarvisCreatorRuntimeIdentity();
  const chat = testSuffix ? createJarvisChatPersistenceForTesting(testSuffix) : createJarvisChatPersistence();
  const [plan, activity] = await Promise.all([
    testSuffix ? null : readPlanUsage().catch(() => null),
    inspectActivity(chat, testSuffix ? undefined : createJarvisChatLifecycleAdapter()).catch(() => null),
  ]);
  const saved = testSuffix ? [] : await readReport().catch(()=>[]);
  const usage = saved.length ? await readComparisonUsage(saved[0].batch).catch(()=>null) : null;
  const scores = recentScores(saved,usage?.attempts ?? {},Date.now());
  const trial = testSuffix ? null : await tokenResults();
  return { rows:activity?.rows ?? null, weekly:activity?.weekly ?? null, plan, scores, trial };
}

export type EfficiencyReport = Awaited<ReturnType<typeof readEfficiency>>;
