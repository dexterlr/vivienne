import "server-only";
import { createHash } from "node:crypto";
import { asksForMissingFacts, requestsLocalProcessing } from "./chat-privacy";
import { lookupBrainRouteMemory, rememberBrainTeacherMethod } from "../brain/learning/brain-route-memory.server";
import { halfOpenTask } from "../brain/learning/brain-teacher-method.server";
import { readBrainModelOutcomes } from "../brain/learning/model-outcomes.server";
import { JarvisChatPolicyError } from "../jarvis-chat/jarvis-chat-policy";
import { readPrivateAlphaKillSwitchState } from "../private-alpha/private-alpha-kill-switch.server";
import { containsPrivateAlphaSecretLikeContent } from "../private-alpha/private-alpha-validation";
import { getActiveChatGPTReviewAccess } from "./accounts.server";
import { getAnthropicTeacherRegistration, isAnthropicTeacherProfile, requestAnthropicExpertReview } from "./anthropic-teacher.server";
import { checkedMethodReason, type BrainChatDecision, type BrainChatTurn } from "./brain-chat-routing";
import type { BrainTeacherReason } from "./brain-teacher-policy";
import { readBrainTeacherConsultation, runBrainTeacherConsultation } from "./brain-teacher-policy.server";
import { ExpertReviewError, reviewIdPattern, type ExpertReviewRequest } from "./expert-review";
import { listReviewModels, requestExpertReview } from "./review-provider.server";
import { runExpertReviewOnce } from "./review-receipts.server";
import type { TeacherModelChoice, TeacherTaskFamily } from "./teacher-model-selection";
import { canSharePlanHistory, canSharePlanText, generatePlanChatAnswer, selectPlanChatRoute } from "./plan-chat-answer.server";
import { readPlanChatAnswer, runPlanChatAnswer } from "./plan-chat-policy.server";
import { choosePlanModel } from "./plan-monitor.server";
import { requestsPlanAnswer } from "./plan-chat-selection";
import { clockDecision } from "../jarvis-chat/jarvis-clock-answer";

type Recall = {
  answer: string | null;
  guidance: string;
  evidenceKey: string;
  weakness?: { subject: string; description: string };
};

type Dependencies = {
  lookup: (question: string) => Promise<Recall>;
  consult: typeof runBrainTeacherConsultation;
  prior: typeof readBrainTeacherConsultation;
  generate?: typeof generate;
  outcomes?: typeof readBrainModelOutcomes;
  remember: typeof rememberBrainTeacherMethod;
  plan?: {
    choose?: typeof choosePlanModel;
    read: typeof readPlanChatAnswer;
    run: typeof runPlanChatAnswer;
    generate: typeof generatePlanChatAnswer;
  };
};

const local = (reason: string, guidance = ""): Exclude<BrainChatDecision, { route: "plan" }> => ({
  route: "local", reason, answer: null, guidance, teacherModel: null, inputTokens: 0, outputTokens: 0
});

function quotedGuidance(text: string) {
  return text.slice(0, 1600).replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " ").trim();
}

// Only these task descriptions can leave the PC. A question, account identifier,
// memory excerpt or earlier turn cannot be interpolated into a consultation.
const methods: { family: TeacherTaskFamily; match: RegExp; brief: string }[] = [
  { family: "purchase", match: /\b(reserve|reserved|spendable|ring.?fenced)\b/i,
    brief: "Distinguish closing cash from spendable cash when buying whole units subject to a reserve and a one-time fee. Include the zero-purchase boundary." },
  { family: "parser", match: /\b(csv|jsonl|tsv|delimiter|quoted field|parser)\b/i,
    brief: "Check a delimited-record parser for quoting, embedded delimiters and empty final fields. Explain how to make an independent round-trip check." },
  { family: "schedule", match: /\b(schedule|scheduling|overlap|dependencies|deadline)\b/i,
    brief: "Validate a schedule with dependencies, resource limits and time boundaries. Give a method for detecting an infeasible result." },
  { family: "recall", match: /\b(recall|evidence|citations?|provenance|duplicate reports?|superseded)\b/i,
    brief: "Determine which source-backed decision is current while distinguishing repeated reports from independent checks. Explain how to verify attribution." },
  { family: "routing", match: /\b(tokens?|context window|prompt caching|model routing)\b/i,
    brief: "Reduce tokens in a local-first model workflow while preserving correctness. Give a controlled comparison with a check for quality regressions." },
  { family: "arithmetic", match: /\b(rounding|percentages?|arithmetic|denominator|conversion)\b/i,
    brief: "Check a numeric calculation for incorrect units, denominator and rounding. Give an independent invariant and a boundary case." }
];

function consultationBrief(question: string, memory: Recall): { family: TeacherTaskFamily; brief: string } | undefined {
  const reportedFailure = /\b(?:failed (?:the |a |my |its |our )?(?:check|test|validation)|(?:test|check|validation) (?:has |still )?failed|(?:solver|model|calculation) (?:was wrong|got .{1,30} wrong|returned (?:an? )?(?:wrong|incorrect)))\b/i;
  if (!memory.weakness && !reportedFailure.test(question)) return;
  if (halfOpenTask(question)) {
    return { family: "intervals", brief: "Find the overlap predicate for two nonempty half-open intervals a and b. Write the first line as 'Method: overlap iff [comparison] and [comparison]' using a.start, a.end, b.start, b.end and comparison signs. On the next line give one boundary test prefixed 'Check:'." };
  }
  const subject = memory.weakness?.subject ?? question;
  return methods.find(method => method.match.test(subject)) ?? methods.find(method => method.match.test(question));
}

function requiresLocalContext(turn: BrainChatTurn) {
  return turn.localOnly || containsPrivateAlphaSecretLikeContent(turn.question)
    || requestsLocalProcessing(turn.question)
    || (turn.hasConversationContext && /\b(?:as (?:above|before)|the (?:previous|attached) (?:file|reply|message)|that (?:answer|result)|try again)\b/i.test(turn.question));
}


function fallback(reason: BrainTeacherReason): BrainChatDecision {
  const explanations: Partial<Record<BrainTeacherReason, string>> = {
    disabled: "Automatic teacher help is off for this account.",
    disconnected: "The selected teacher is unavailable.",
    account_changed: "The selected teacher account changed.",
    daily_limit: "The daily teacher allowance has been used.",
    provider_limit: "The selected teacher account reached its provider limit.",
    pending: "A consultation for this turn is already pending.",
    failed: "The consultation failed.",
    uncertain: "The earlier consultation could not be confirmed."
  };
  const decision = local((explanations[reason] ?? "Automatic teacher help is unavailable.") + " Continuing with the local model.");
  if (["disabled", "disconnected", "daily_limit", "invalid_turn"].includes(reason)) return decision;
  return { ...decision, inputTokens: null, outputTokens: null };
}

// The policy owns the durable account/budget claim. Bind the provider receipt
// to the same account and turn so an interrupted submission cannot be re-billed.
function receiptId(profileId: string, turnKey: string) {
  const bytes = createHash("sha256").update(JSON.stringify(["jarvis-brain-v1", profileId, turnKey])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function requireExecution() {
  if ((await readPrivateAlphaKillSwitchState()).killSwitchEngaged) {
    throw new ExpertReviewError(409, "execution_paused", "Vivienne execution is paused.");
  }
}

async function generate(profileId: string, turnKey: string, brief: string,
  select: (catalog: { id: string }[]) => Promise<TeacherModelChoice>) {
  await requireExecution();
  const anthropic = isAnthropicTeacherProfile(profileId);
  let catalog: { id: string }[];
  if (anthropic) {
    const registration = getAnthropicTeacherRegistration();
    if (!registration || registration.profileId !== profileId) {
      throw new ExpertReviewError(409, "account_changed", "The selected Claude API account changed.");
    }
    catalog = [{ id: registration.model }];
  } else {
    const access = await getActiveChatGPTReviewAccess(profileId);
    catalog = await listReviewModels(access.accessToken);
  }
  const choice = await select(catalog);
  const request: ExpertReviewRequest = {
    action: "review", confirmed: true, profileId, model: choice.model, requestId: receiptId(profileId, turnKey),
    question: "Teach a reusable method for this task. Answer in two short parts, Method and Check. Give one check that would disprove a wrong answer. Use at most 100 words.",
    evidence: brief
  };
  return runExpertReviewOnce(request, async () => {
    await requireExecution();
    if (anthropic) return requestAnthropicExpertReview(request);
    const selected = await getActiveChatGPTReviewAccess(profileId);
    return requestExpertReview(request, selected.accessToken);
  });
}

const dependencies: Dependencies = { lookup: lookupBrainRouteMemory, consult: runBrainTeacherConsultation,
  prior: readBrainTeacherConsultation, remember: rememberBrainTeacherMethod, outcomes: readBrainModelOutcomes,
  plan: { read: readPlanChatAnswer, run: runPlanChatAnswer, generate: generatePlanChatAnswer, choose:choosePlanModel } };

function planDecision(receipt: Awaited<ReturnType<typeof runPlanChatAnswer>>, expectedProfileId: string): BrainChatDecision {
  if (receipt.reason === "pending") {
    throw new JarvisChatPolicyError(409, "plan_answer_pending", "This plan answer is still running. Reopen this turn to recover its result.");
  }
  if (receipt.result && receipt.profileId === expectedProfileId && (receipt.reason === "completed" || receipt.reason === "already_completed")) {
    const result = receipt.result;
    return {
      route: "plan", reason: "Answered using the selected ChatGPT plan.", answer: result.text, guidance: "", teacherModel: null,
      requestedModel: result.requestedModel, responseModel: result.model, ...(result.id && { responseId: result.id }),
      inputTokens: result.inputTokens, outputTokens: result.outputTokens,
    };
  }
  const known = {
    disabled: "Plan answers are turned off for this registration.",
    disconnected: "The selected ChatGPT account is disconnected.",
    daily_limit: "The daily plan-answer allowance has been reached.",
    provider_limit: "The selected ChatGPT account reached its provider limit.",
    account_changed: "The selected ChatGPT registration changed.",
    account_changed_after_claim: "The selected ChatGPT registration changed after this attempt was reserved.",
    failed: "The ChatGPT request failed.",
    uncertain: "The earlier ChatGPT request could not be confirmed.",
  };
  const reason = Object.hasOwn(known, receipt.reason) ? known[receipt.reason as keyof typeof known] : "The selected ChatGPT plan is unavailable.";
  const decision = local(reason + " Continuing on this PC.");
  // If the registration or response changed after dispatch, provider usage may be unknown.
  return ["daily_limit", "disabled", "disconnected", "account_changed", "invalid_turn"].includes(receipt.reason)
    ? decision : { ...decision, inputTokens: null, outputTokens: null };
}

function consultationDecision(consultation: Awaited<ReturnType<typeof runBrainTeacherConsultation>>): BrainChatDecision {
  if (consultation.reason === "pending") {
    throw new JarvisChatPolicyError(409, "brain_consultation_pending", "This consultation is still running. Retry this same turn to recover its result.");
  }
  const review = consultation.result;
  if (!review) {
    const decision = fallback(consultation.reason);
    return consultation.choice ? { ...decision, reason: `Selected ${consultation.choice.model}. ${decision.reason}` } : decision;
  }
  const guidance = containsPrivateAlphaSecretLikeContent(review.text) ? "" : quotedGuidance(review.text);
  if (!guidance) return { ...local(`The review from ${review.model} could not be used. Continuing locally.`),
    inputTokens: review.inputTokens, outputTokens: review.outputTokens };
  const teacherProvider = consultation.profileId && isAnthropicTeacherProfile(consultation.profileId) ? "anthropic" : "chatgpt";
  return {
    route: "teacher", reason: consultation.choice ? "Teacher help for a reported difficulty. " + consultation.choice.reason
      : "The selected teacher supplied a method for a reported difficulty. The local model will apply and check it.",
    ...(consultation.profileId && reviewIdPattern.test(review.id) ? {
      teacherProvider, teacherReceiptId: consultation.profileId + "/" + review.id,
    } : {}),
    answer: null, guidance, teacherModel: review.model, inputTokens: review.inputTokens, outputTokens: review.outputTokens
  };
}

export async function prepareBrainChatTurn(turn: BrainChatTurn, deps: Dependencies = dependencies): Promise<BrainChatDecision> {
  const localOnly = requiresLocalContext(turn);
  const profile = turn.planProfileId;
  const registration = turn.planRegistrationId;
  const plan = deps.plan;
  const context = turn.hasConversationContext ? turn.recentMessages ?? [] : [];
  const restricted = Boolean((profile || registration) && (turn.localOnly || turn.localSensitiveContext ||
    !canSharePlanText(turn.question) || !canSharePlanHistory(context)));
  if (profile && registration && plan && turn.recovering && !restricted) {
    // Check the paid turn first. Project memory can acquire a new answer while the process is down.
    const receipt = await plan.read(turn.turnKey);
    if (receipt) return planDecision(receipt, profile);
  }
  if (!profile && !registration && turn.recovering && !localOnly) {
    const prior = await deps.prior(turn.turnKey);
    if (prior) return consultationDecision(prior);
  }
  if (!turn.referenceInput && !(turn.recovering && restricted && profile && registration)) {
    const exact = clockDecision(turn.question);
    if (exact) return exact;
  }
  let memory: Recall;
  try {
    memory = await deps.lookup(turn.question);
  } catch {
    return local("Project memory is unavailable. The local model will handle this turn.");
  }
  if (memory.answer) {
    return { ...local("Brain answered locally using project evidence.", quotedGuidance(memory.guidance)), route: "memory", answer: memory.answer };
  }
  const guidance = quotedGuidance(memory.guidance);
  if (restricted) return local("This turn stays on this PC.", guidance);
  const hasCheckedMethod = Boolean(guidance && memory.evidenceKey.trim() && !memory.weakness);
  if (asksForMissingFacts(turn.question)) {
    const clarification = "Use the facts the user supplied. If the required detail is missing, ask for it.";
    return local("The question needs the user's local facts.", hasCheckedMethod ? guidance + "\n" + clarification : clarification);
  }
  const explicitPlan = requestsPlanAnswer(turn.question);
  if (hasCheckedMethod && !(explicitPlan && profile && registration && plan)) {
    return local(checkedMethodReason, guidance);
  }
  if (profile || registration) {
    if (!profile || !registration || !plan) return local("The consenting ChatGPT registration is unavailable. Continuing on this PC.");
    const route = selectPlanChatRoute(turn.question, context);
    const outcomes = deps.outcomes;
    const history = outcomes ? [() => outcomes(turn.question, profile)] as const : [] as const;
    const fit = plan.choose ? await plan.choose(profile, registration, route.model, explicitPlan, ...history).catch(() => null)
      : { model:route.model, reason:"" };
    if (!fit) return local("Model availability could not be verified. Continuing on this PC.", guidance);
    const selected = fit.model;
    if (selected === "gpt-oss:120b") return local(fit.reason, guidance);
    const receipt = await plan.run(turn.turnKey, profile, (owner, consentingRegistration) => {
      if (owner !== profile || consentingRegistration !== registration) {
        throw new ExpertReviewError(409, "account_changed", "The selected ChatGPT registration changed.");
      }
      return plan.generate(owner, selected, turn.question, route.context, registration);
    }, registration);
    const decision = planDecision(receipt, profile);
    return decision.route === "plan" && receipt.reason === "completed" && decision.requestedModel === selected &&
      decision.responseModel === selected && fit.reason ? { ...decision, reason: fit.reason } : decision;
  }
  if (guidance) return local("The local model will use project context.", guidance);
  if (localOnly) return local("This turn stays on this PC.");
  if (explicitPlan) return local("Direct ChatGPT answers are not authorized for this turn. Continuing on this PC.");
  const task = consultationBrief(turn.question, memory);
  if (!task) return local("The local model can start this task without an outside consultation.");

  try {
    const consultation = await deps.consult(turn.turnKey, (profileId, choose) =>
      (deps.generate ?? generate)(profileId, turn.turnKey, task.brief, async catalog => {
        const outcomes = await (deps.outcomes ?? readBrainModelOutcomes)(turn.question, profileId);
        return choose(task.family, catalog, outcomes);
      }));
    const decision = consultationDecision(consultation);
    const review = consultation.result;
    if (review && decision.guidance && consultation.profileId && consultation.reason === "completed") {
      // The account and consent have been rechecked after inference. Storage
      // failure can leave a method provisional, but must not retry inference.
      try {
        await deps.remember({ question: turn.question, method: review.text,
          receiptId: consultation.profileId + "/" + review.id, evidenceKey: memory.evidenceKey });
      } catch { /* The method can still be checked for this turn. */ }
    }
    return decision;
  } catch (error) {
    if (error instanceof JarvisChatPolicyError) throw error;
    return { ...local("The consultation could not be confirmed. Continuing with the local model."), inputTokens: null, outputTokens: null };
  }
}
