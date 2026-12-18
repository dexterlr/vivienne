import { containsPrivateAlphaSecretLikeContent } from "../private-alpha/private-alpha-validation";
import { requestsLocalProcessing } from "./chat-privacy";
import type { PlanChatResult } from "./plan-chat-policy";

export type PlanChatMessage = Readonly<{ role: "user" | "assistant"; text: string }>;
type PlanModel = PlanChatResult["requestedModel"];

const privatePatterns = [
  // Local file locations, project memory envelopes and mail metadata can identify the user's workspace.
  /(?:\b[a-z]:[\\/]|\\\\[^\s\\]+\\|file:\/\/|(?:^|[\s("'=])(?:~\/|\/(?:home|users|private|etc|var|mnt|root|opt|tmp|srv|workspace)\/)|\b(?:localhost|127\.0\.0\.1)\b)/iu,
  /\b(?:BRAIN_REFERENCE_JSON|GMAIL_(?:MESSAGE|SOURCE)_JSON)\b|\[\s*(?:brain|project|private) memory\s*\]|\b(?:codex-chat|jarvis):[a-z\d-]{8,}/iu,
  /\b(?:gmail|outlook|mailbox|inbox|address book|contact list|contact details|email thread|message-id:)\b|(?:^|\n)\s*(?:from|to|cc|bcc|reply-to|subject|delivered-to):/iu,
  /\b(?:my|our|customer|patient|client)\s+(?:contacts?|e-?mails?|correspondence|medical records?|account number|bank details|address|phone number|passport|social security number|national insurance number)\b/iu,
  /[\w.!#$%&'*+/=?^_`{|}~-]{1,64}@[\w-]+(?:\.[\w-]+)+/iu,
  /\b\d{3}-\d{2}-\d{4}\b|\b[A-Z]{2}\d{6}[A-D]\b/iu,
  /(?:^|[^\d])(?:\+?\d[ ().-]*){9,18}\d(?!\d)/u,
  /\b\d{1,6}\s+(?:[\p{L}'’-]+\s+){1,4}(?:street|st|road|rd|lane|ln|avenue|ave|drive|dr|boulevard|blvd)\b/iu,
  /\b(?:password|passphrase|client[_ -]?secret|(?:api|private|access)[_ -]?key|(?:access|refresh|auth|session|bearer)[_ -]?token|authorization|cookie|set-cookie)\s*[:=]|\b(?:password|passphrase|pin code)\s+is\s+\S/iu,
  /\b(?:gh[pousr]_|github_pat_|xox[baprs]-|AIza|ya29\.|eyJ[A-Za-z\d_-]+\.eyJ|(?:sk|rk)_(?:test|live)_)[A-Za-z\d._-]+/u,
  /https?:\/\/[^\s/]+:[^\s/]+@|[?&](?:token|key|sig|signature|code|access_token)=/iu,
  /\b(?:confidential|privileged|private (?:project|file|record|email|message|contact|notes?|chat|conversation|data|information|details)|date of birth|patient (?:name|id)|medical record number)\b/iu,
  /\b(?:my (?:full )?name is|my (?:home )?address is|my birthday is|social security number|national insurance number|passport number|bank account number|routing number|one[- ]time (?:code|password)|verification code)\b/iu,
];

export function canSharePlanText(text: string): boolean {
  if (typeof text !== "string" || !text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}\p{Cs}]/u.test(text)) return false;
  const normalized = text.normalize("NFKC");
  return !requestsLocalProcessing(normalized) && !containsPrivateAlphaSecretLikeContent(normalized) &&
    !privatePatterns.some(pattern => pattern.test(normalized));
}

function complexTask(text: string): boolean {
  const question = text.trim().replace(/\s+/gu, " ");
  // Recognize a requested operation with its own subject. Merely mentioning
  // "proof", "debugging" or "derivation" in a definition is ordinary chat.
  const formalRequest = /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:prove(?:\s+(?:that|why|whether))?|show\s+that|derive|(?:give|write|provide|construct)\s+(?:me\s+)?(?:an?\s+)?(?:formal\s+)?(?:proof|derivation)\s+(?:of|that|for))\s+(.+)/iu.exec(question);
  if (formalRequest && (formalRequest[1].match(/[\p{L}\d]+/gu) ?? []).length >= 3) return true;

  const diagnosis = /\b(?:why|what (?:causes?|went wrong|could cause)|how (?:can|could)|debug|diagnos\w*|find (?:the )?(?:bug|cause)|work out why)\b/iu.test(question);
  const failure = /\b(?:crash\w*|fail\w*|error|bug|hangs?|stuck|freezes?|deadlock\w*|race[sd]?|twice|duplicat\w*|los(?:e|es|ing|t)|wrong|incorrect|unexpected|intermittent\w*|skips?)\b/iu.test(question);
  const conditions = /\b(?:only (?:when|if|after|under)|when|after|unless|while|sometimes|concurrent\w*|at the same time|at once|simultaneous\w*|retries|retry|expected|instead)\b|=>|!==?|===?/iu.test(question);
  const remedy = /\b(?:prevent|fix|avoid|repair|recover|make (?:it|this) safe|stop (?:it|this|that) (?:from )?happening)\b/iu.test(question);
  if (diagnosis && failure && (conditions || remedy)) return true;
  const codeExample = /```|\b(?:for|if|while)\s*\([^)]*\)|\b(?:def|function)\s+\w+\s*\(|\b(?:select|update)\s+.{1,120}\s+(?:from|where)\b/iu.test(question);
  if (diagnosis && codeExample && (failure || remedy)) return true;

  const choice = /\b(?:compar(?:e|ing)|weigh|choose|pick|decide|which|trade[- ]?offs?|pros and cons|is it (?:better|worth))\b/iu.test(question);
  const criteria = [
    /\b(?:costs?|pric\w*|money|budget|pay(?:ing)? (?:less|more)|spend\w*|cheaper|expensive|afford\w*)\b/iu,
    /\b(?:time|faster|slower|speed|delay|deadline|latency|throughput|wait)\b/iu,
    /\b(?:risk\w*|safety|privacy|reliab\w*|fail\w*|recover\w*|breaks?)\b/iu,
    /\b(?:effort|maint\w*|staff\w*|labor|labour|space|capacity|complexity|training)\b/iu,
  ];
  if (choice && criteria.filter(pattern => pattern.test(question)).length >= 2) return true;

  const reasoning = /\b(?:compar(?:e|ing|ison)|analy[sz]e|diagnos\w*|optimi[sz]\w*|design|evaluat\w*|derive|derivation|prove|proof|reconcile|schedul\w*|debug|architect\w*|plan|reason)\b/iu;
  if (!reasoning.test(text)) return false;
  const features = [
    /\b(?:trade[- ]?offs?|alternatives?|versus|vs\.?|pros and cons|against)\b/iu,
    /\b(?:constraints?|dependencies|subject to|bounded|given that|under (?:a |the )?(?:budget|limit|cap)|at (?:most|least))\b/iu,
    /\b(?:prove|proof|correctness|invariants?|counterexamples?|edge cases?|boundary cases?|verify|validat\w*|failure modes?)\b/iu,
    /\b(?:latency|throughput|complexity|concurren\w*|cost|capacity|risk|rollback|scalability|memory use|reliability)\b/iu,
    /\b(?:multi[- ](?:step|stage|constraint)|step[- ]by[- ]step|root cause|dependency graph|critical path|distributed|fault[- ]tolera\w*)\b/iu,
  ];
  return features.filter(feature => feature.test(text)).length >= 2;
}

// A leading user instruction can delimit a topic. Quoted examples, assistant
// messages and qualified instructions such as "ignore previous messages about X" cannot.
function subjectAfterReset(text: string): string | null {
  const start = text.trimStart();
  const command = /^(?:please\s+)?(?:new\s+topic|ignore\s+(?:all\s+)?(?:the\s+)?(?:previous|earlier|prior)\s+messages|(?:let['’]s\s+)?start\s+fresh)\b/iu.exec(start);
  if (!command) return null;
  const rest = start.slice(command[0].length);
  if (!rest.trim()) return "";
  const separator = /^[ \t]*(?:[.,:;!?—–-]+|\r?\n)\s*/u.exec(rest)
    ?? /^\s+(?:and|with (?:a new|this|the following) (?:question|request|topic)[:,-]?)\s+/iu.exec(rest)
    ?? /^\s+(?=(?:please|who|what|when|where|why|how|can|could|tell|explain|write|draft|give|compare|derive|prove|summari[sz]e)\b)/iu.exec(rest);
  if (!separator) return null;
  const subject = rest.slice(separator[0].length);
  return /^(?:except\b|apart from\b|but (?:keep|use|retain)\b)/iu.test(subject) ? null : subject;
}

// When an update explicitly keeps an older decision, the latest turns can
// contain only the change. Keep the matching user statement alongside it.
function referencedDecision(question: string, recent: readonly PlanChatMessage[]) {
  if (recent.length <= 4 || !/\b(?:earlier|previous(?:ly)?|confirmed|approved|agreed|original)\b/iu.test(question)) return;
  const update = recent.at(-1)?.role === "user" ? recent.at(-1) : recent.at(-2);
  if (update?.role !== "user" || subjectAfterReset(update.text) !== null) return;
  const field = update.text.match(/\b(?:keep|retain|use)\s+(?:the\s+)?(?:previously|originally|earlier|previous|original)\s+(?:(?:confirmed|approved|agreed)\s+)?([\p{L}]{3,32})\b/iu)?.[1]?.toLowerCase();
  if (!field) return;
  const words = (text:string) => text.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  const requested = new Set(words(question));
  if (!requested.has(field)) return;
  const subjects = words(update.text).filter(word => word.length >= 4 && requested.has(word) && word !== field &&
    !/^(?:keep|retain|earlier|previous|previously|original|originally|confirmed|approved|agreed|this|that|from|with|same|only|please|have|will|final)$/u.test(word));
  if (!subjects.length) return;
  for (let i = recent.length - 2; i >= 0; i--) {
    const message = recent[i];
    if (message.role !== "user") continue;
    if (subjectAfterReset(message.text) !== null) return;
    if (message === update) continue;
    const tokens = new Set(words(message.text));
    if (!tokens.has(field) || !subjects.some(word => tokens.has(word))) continue;
    // Do not reach past a more recent change, a correction, or a topic boundary.
    if (i >= recent.length - 4 || message.text.length > 600 || !canSharePlanText(message.text) ||
        !/\b(?:confirmed|approved|agreed)\b/iu.test(message.text) ||
        /\b(?:draft|rejected|cancelled|canceled|superseded|not|never)\b[^.!?]*\b(?:confirmed|approved|agreed)\b/iu.test(message.text)) return;
    return message;
  }
}

function onlyLastReply(question: string) {
  return /^(?:please\s+)?(?:(?:summari[sz]e|shorten|condense|rephrase)\s+(?:your|the)\s+(?:last|previous)\s+(?:reply|answer|response)|make\s+(?:your|the)\s+(?:last|previous)\s+(?:reply|answer|response)\s+(?:shorter|more concise))[.!]?$/iu.test(question.trim());
}

export function conciseReply(question: string, model: PlanModel) {
  const q = question.trim();
  if (model !== "gpt-6.2-sol" || q.length > 240 || /[\r\n]/u.test(q)) return false;
  if (onlyLastReply(q)) return true;
  if (/\b(?:detail\w*|examples?|steps?|compare|contrast|thorough\w*|comprehensiv\w*|full|long|proof|sources?|why|json|code|table|explain|evidence|reason\w*|risks?|diagnos\w*|extensive\w*|and|but|except)\b/iu.test(q)) return false;
  return /^(?:what (?:is|are|does)|what's|who (?:is|was)|when (?:is|was)|where (?:is|are)|define|briefly|quick (?:answer|question))\b[^?]*\??$/iu.test(q);
}

export function compactPlanHistory(question: string, recent: readonly PlanChatMessage[]) {
  const history: PlanChatMessage[] = [];
  if (subjectAfterReset(question) !== null) return history;
  const last = recent.at(-1);
  if (last?.role === "assistant" && last.text.length <= 600 && onlyLastReply(question)) {
    return [{ role: last.role, text: last.text.trim() }] as PlanChatMessage[];
  }
  let selected = recent.slice(-4);
  const decision = referencedDecision(question, recent);
  if (decision) selected = [decision, ...recent.slice(-2)];
  // Use only the caller's privacy-checked conversation window. Replace repeated
  // "continue" turns with the task and the latest exchange, within the same budget.
  if (followsTask(question) && selected.some(m => m.role === "user") &&
      selected.every(m => m.role !== "user" || followsTask(m.text))) {
    const task = [...recent].reverse().find(m => m.role === "user" && !followsTask(m.text));
    if (task) {
      const lastUser = selected.map(m => m.role).lastIndexOf("user");
      selected = [task, ...selected.slice(lastUser)];
    }
  }
  let remaining = 1800;
  for (const message of selected.reverse()) {
    if (remaining <= 0) break;
    const trimmed = message.text.trim();
    const limit = Math.min(remaining, 600);
    const content = trimmed.length > limit ? trimmed.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…" : trimmed;
    history.unshift({ role: message.role, text: content });
    remaining -= content.length;
    if (message.role === "user" && subjectAfterReset(message.text) !== null) break;
  }
  return history;
}

// Only carry the task through whole-message continuations. A quoted command,
// a fresh user request or an assistant's suggestion cannot select the model.
function followsTask(text: string) {
  const phrase = text.trim().toLowerCase().replace(/’/gu, "'").replace(/\s+/gu, " ")
    .replace(/^(?:(?:ok(?:ay)?|yes|please|perfect|sure|great)[ ,.!]+)+/u, "")
    .replace(/(?:[, ]+please)?[.!?]*$/u, "");
  return /^(?:continue(?: with (?:it|that|this))?|keep going|carry on|do (?:it|that)|go ahead|proceed|finish (?:it|that)|next(?: step)?|what(?:'s| is) next|what (?:would you|should (?:i|we)) do next|what now|what do you recommend(?: next)?)$/u.test(phrase);
}

function priorTaskIsComplex(context: PlanChatMessage[]) {
  for (const { role, text } of [...context].reverse()) {
    if (role !== "user") continue;
    const reset = subjectAfterReset(text);
    if (reset !== null) return complexTask(reset);
    if (!followsTask(text)) return complexTask(text);
  }
  return false;
}

export function requestsPlanAnswer(question: string) {
  // Recognize a provider instruction separately from a question about GPT.
  const request = question.trim();
  const prefix = /^(?:please\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:ask|use|consult|answer (?:using|with))\s+(?:(?:my|the)\s+)?(?:ChatGPT|GPT)(?![- ]?oss\b)\b(?: plan)?/iu.exec(request);
  if (prefix) {
    return !/^\s+(?:only (?:if|when)|as a (?:fallback|last resort)|if (?:needed|necessary))\b/iu.test(request.slice(prefix[0].length));
  }
  return /[?!.]\s+(?:please\s+)?(?:ask|use|consult) (?:my )?(?:ChatGPT|GPT)(?: plan)?(?: for (?:this|this answer))?[.!]?$/iu.test(request);
}

export function selectPlanChatRoute(question: string, recent: readonly PlanChatMessage[]) {
  const context = compactPlanHistory(question, recent);
  const subject = subjectAfterReset(question) ?? question;
  const continuesReasoning = followsTask(subject) ||
    /\b(?:recalculate|reconsider|stress[- ]test|what if|rework|prove|extend (?:that|it|the (?:plan|analysis)))\b/iu.test(subject);
  const hard = complexTask(subject) || (continuesReasoning && priorTaskIsComplex(context));
  const model: PlanModel = hard ? "gpt-6.2-astra" : "gpt-6.2-sol";
  return { model, context };
}

export function selectPlanChatModel(question: string, context: readonly PlanChatMessage[] = []): PlanModel {
  return selectPlanChatRoute(question, context).model;
}
