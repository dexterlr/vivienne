import "server-only";
import { JARVIS_CHAT_MAX_CONTEXT_MESSAGES, JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS } from "../jarvis-chat/jarvis-chat-policy";
import { readPrivateAlphaKillSwitchState } from "../private-alpha/private-alpha-kill-switch.server";
import { getActiveChatGPTReviewAccess } from "./accounts.server";
import { ExpertReviewError, profileIdPattern } from "./expert-review";
import { canSharePlanText, compactPlanHistory, conciseReply, type PlanChatMessage } from "./plan-chat-selection";
import type { PlanChatResult } from "./plan-chat-policy";
import { readPlanChatBinding } from "./plan-chat-policy.server";
import { requestPlanResponse } from "./review-provider.server";

export { canSharePlanText, selectPlanChatModel, selectPlanChatRoute } from "./plan-chat-selection";

export const planChatInstructions = "You are Vivienne, the user's conversational assistant. Answer their latest message directly. " +
  "Use the supplied earlier messages when relevant. If a needed detail is missing, ask for it.";

export function canSharePlanHistory(recent: readonly PlanChatMessage[]): boolean {
  return Array.isArray(recent) && recent.length <= JARVIS_CHAT_MAX_CONTEXT_MESSAGES &&
    recent.every(item => item && (item.role === "user" || item.role === "assistant") && canSharePlanText(item.text));
}

function planInput(question: string, recent: readonly PlanChatMessage[]) {
  if (typeof question !== "string" || question.length > JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS ||
      !canSharePlanText(question) || !canSharePlanHistory(recent)) {
    throw new ExpertReviewError(400, "plan_chat_local_required", "This message or its selected context needs to stay on this device.");
  }
  const input = compactPlanHistory(question, recent).map(({ role, text }) => ({ role, content: text }));
  input.push({ role: "user", content: question.trim() });
  return input;
}

async function assertExecutionAllowed() {
  if ((await readPrivateAlphaKillSwitchState()).killSwitchEngaged) {
    throw new ExpertReviewError(409, "execution_paused", "Vivienne execution is paused.");
  }
}

export async function generatePlanChatAnswer(
  profileId: string, requestedModel: PlanChatResult["requestedModel"], question: string, recentMessages: readonly PlanChatMessage[], expectedRegistrationId: string,
): Promise<PlanChatResult> {
  if (typeof profileId !== "string" || !profileIdPattern.test(profileId) || typeof expectedRegistrationId !== "string" ||
      !/^[0-9a-f]{64}$/u.test(expectedRegistrationId) || (requestedModel !== "gpt-6.2-sol" && requestedModel !== "gpt-6.2-astra")) {
    throw new ExpertReviewError(400, "plan_chat_invalid", "The selected plan registration or chat model is invalid.");
  }
  const input = planInput(question, recentMessages);
  await assertExecutionAllowed();
  // The scoped token may need a slow refresh. Read the latest consent for its
  // exact registration after refresh and before sending any conversation text.
  const { accessToken } = await getActiveChatGPTReviewAccess(profileId, expectedRegistrationId);
  await assertExecutionAllowed();
  const binding = await readPlanChatBinding();
  if (binding?.profileId !== profileId || binding.registrationId !== expectedRegistrationId) {
    throw new ExpertReviewError(409, "plan_chat_consent_changed", "ChatGPT plan mode or its selected account changed.");
  }
  const instructions = conciseReply(question, requestedModel)
    ? "You are Vivienne. Answer their latest message directly. Be concise. Keep important caveats and ask if a needed fact is missing."
    : planChatInstructions;
  const result = await requestPlanResponse(requestedModel, instructions, input, accessToken);
  return { ...result, requestedModel };
}
