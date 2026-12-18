import { readAgentProgress, planAgentFollowUp, planSpecialistTask, assessSpecialistTask, runTeamCommand } from "@/lib/codexforge/agents/runtime/agent-progress.server";
import { isTeamCommand } from "@/lib/codexforge/agents/runtime/team-workflow";
import { isReviewRequest } from "@/lib/codexforge/agents/runtime/specialist-review";
import { specialistTasks } from "@/lib/codexforge/agents/runtime/specialist-tasks";
import { CODEXFORGE_AGENT_RUNTIME_ROLES } from "@/lib/codexforge/agents/runtime/agent-registry";
import {
  assertJarvisChatRequest,
  jarvisChatErrorResponse,
  jarvisChatJsonResponse,
  readJarvisChatJsonBody,
} from "@/lib/codexforge/jarvis-chat/jarvis-chat-http.server";
import { JarvisChatPolicyError } from "@/lib/codexforge/jarvis-chat/jarvis-chat-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function assertProgressRequest(request: Request, mutation = false) {
  assertJarvisChatRequest(request, mutation);
  if (new URL(request.url).search) {
    throw new JarvisChatPolicyError(400, "invalid_request", "Agent progress does not accept query parameters.");
  }
}

function readSelection(body: unknown) {
  if (body && typeof body === "object" && !Array.isArray(body) && "sourceId" in body &&
      typeof body.sourceId === "string" && body.sourceId.trim() && body.sourceId.length <= 256) {
    const keys = Object.keys(body);
    if (keys.length === 2 && "role" in body) {
      const role = CODEXFORGE_AGENT_RUNTIME_ROLES.find(role => role === body.role);
      if (role) return { role, sourceId: body.sourceId } as const;
    }
    if (keys.length === 3 && "task" in body && "revision" in body &&
        typeof body.revision === "string" && /^[a-f0-9]{64}$/u.test(body.revision)) {
      const profile = specialistTasks.find(row => row.task === body.task);
      if (profile) return { task: profile.task, sourceId: body.sourceId, revision: body.revision } as const;
    }
  }
  throw new JarvisChatPolicyError(400, "invalid_request", "Choose an agent role and a source for the follow-up.");
}

export async function GET(request: Request) {
  try {
    assertProgressRequest(request);
    return jarvisChatJsonResponse({ ok: true, progress: await readAgentProgress() });
  } catch (error) {
    return jarvisChatErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertProgressRequest(request, true);
    const body = await readJarvisChatJsonBody(request);
    if (isTeamCommand(body)) return jarvisChatJsonResponse({ ok: true, progress: runTeamCommand(body) });
    if (isReviewRequest(body)) return jarvisChatJsonResponse({ ok: true, progress: await assessSpecialistTask(body) });
    const selection = readSelection(body);
    const progress = selection.task
      ? await planSpecialistTask(selection.task, selection.sourceId, selection.revision)
      : await planAgentFollowUp(selection.role, selection.sourceId);
    return jarvisChatJsonResponse({ ok: true, progress });
  } catch (error) {
    return jarvisChatErrorResponse(error);
  }
}
