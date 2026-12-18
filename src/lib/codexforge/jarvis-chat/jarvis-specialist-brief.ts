// A local chat turn is only an invitation to review a proposal. It never
// records a specialist choice, approval or result on the strength of prose.
export const specialistInvitation = "Review the specialist plan below. You choose who starts and what to share. This is local planning only.";

export function validSpecialistTurn(
  flag: unknown, state: unknown, answer: string | undefined, conflictingSource: boolean,
) {
  return flag === true && !conflictingSource &&
    ((state === "binding" && answer === undefined) || (state === "succeeded" && answer === specialistInvitation));
}

// Retain all 96 random turn bits and namespace the local workflow with the chat.
// A reload, a duplicate click and a second tab all address the same workflow.
export function specialistWorkflowId(conversationId: string, turnId: string) {
  if (![conversationId, turnId].every(id => /^[0-9a-f]{24}$/u.test(id))) throw new Error("Invalid specialist turn.");
  const key = turnId + conversationId.slice(0, 6);
  return [key.slice(0, 8), key.slice(8, 12), "4" + key.slice(12, 15), "8" + key.slice(15, 18), key.slice(18)].join("-");
}
