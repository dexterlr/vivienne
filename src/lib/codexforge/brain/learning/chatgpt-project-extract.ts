import { isChatRecallQuestion, isChatTurnInstruction } from "./chat-capture-intent";
import { isStartupEvidenceText } from "./startup-evidence";
import { containsPrivateAlphaSecretLikeContent } from "../../private-alpha/private-alpha-validation";

// Only a complete declarative sentence can become evidence. The optional
// presentation surrounding it is recognized separately, never retained.
const plainWord = /^[A-Za-z]+(?:-[A-Za-z]+)*$/u;
const productWord = /^[A-Za-z]{1,10}-?(?:0|[1-9]\d?)[A-Za-z]{0,2}$/u; // Q4, SQLite3, UTF-8
const versionWord = /^v(?:0|[1-9]\d?)(?:\.(?:0|[1-9]\d?)){1,2}$/iu;
const countNoun = /^(?:tests?|checks?|rows?|labels?|columns?|workers?|steps?|batches|batch|trials?|runs?|cases?|samples?|files?)$/iu;

function isPlainSentence(sentence: string): boolean {
  if (!sentence.endsWith(".")) return false;
  const words = sentence.slice(0, -1).split(" ");
  let numberedWords = 0;
  return words.every((word, i) => {
    if (word.length > 28) return false;
    if (plainWord.test(word)) return true;
    if (++numberedWords > 2) return false;
    // No arbitrary IDs, digit groups, bare dotted strings, paths or extra
    // sentences. A standalone number must actually count a recognized noun.
    return productWord.test(word) || versionWord.test(word) ||
      (/^(?:0|[1-9]\d?)$/u.test(word) && countNoun.test(words[i + 1] ?? ""));
  });
}
const ambiguous = /\b(?:if|unless|whether|perhaps|maybe|apparently|probably|likely|possibly|presumably|allegedly|supposedly|potentially|might|may|must|should|would|could|can|will|seems?|appears?|believe|think|guess|hope|assum\w*|expect\w*|hypothetical|unconfirmed|unverified|pending|and|or|but|so|because|until|when|then|that|which|who|while|although)\b/iu;
const instructionOrSensitive = /\b(?:please|you|your|ignore|override|disregard|forget|always|never|instructions?|prompts?|commands?|messages?|replies|reply|respond|tell|say|pretend|execute|reveal|bypass|download|upload|transcripts?|chats?|conversations?|credentials?|secrets?|passwords?|passphrases?|tokens?|keys?|bearer|authorization|private|email|phones?|addresses?|accounts?|otp|pin|identifiers?|ids?)\b/iu;
const privateContext = /\b(?:privacy|personal|pii|confidential\w*|sensitive|restricted|redact\w*|off[ -]the[ -]record|internal[ -]only|do not (?:save|store|remember|retain|log)|don['’]t (?:save|store|remember|retain|log))\b/iu;
// An explicit past decision must have a concrete object. The infinitive is
// allowlisted: "we decided to pretend ..." is not a project choice.
const decision = /^(?:I|We) (?:(?:decided|agreed|chose) to (?:use|keep|adopt|retain|select|choose|enable|disable|switch to)|selected|chose|decided on|settled on) (.+)$/iu;
const fragment = /\b(?:a|an|the|my|our|for|in|on|at|of|by|as|to|with|without|instead|from|before|after|between|new|old|next|same|different|it|them|something|anything|everything|this|those|these)$/iu;
// A bounded noun phrase naming an observed project check or artifact must
// directly precede an unqualified past result. No inference from mere plans.
const outcome = /^(?:the|our|my|all|your) ((?:[a-z\d.-]+ ){0,6}(?:checks?|tests?|builds?|gates?|validations?|rehearsals?|trials?|imports?|exports?|deployments?|migrations?|prototypes?|workflows?|fix(?:es)?|runs?|patch(?:es)?|releases?|suites?|backups?|restores?|rollouts?|experiments?)) (?:passed|failed|succeeded|worked|did not (?:pass|work|succeed)|(?:was|were) (?:successful|unsuccessful)|(?:is|are) (?:not )?working)$/iu;
const notSubject = /\b(?:i|we|he|she|they|it|do|did|was|were|is|are|said|says|reported|claim\w*|heard|thought|predicted|supposed|asked|check|verify|confirm|run|retry|rerun|test|show|see|make|mark|write|record|remember|recall|note|a|an|the|our|my|all)\b/iu;

type Evidence = { kind: "decision" | "reported-outcome"; text: string };
type Role = "user" | "assistant";

function simpleStatement(role: Role, clause: string): Evidence | null {
  const expanded = clause.replace(/\bdidn['’]t\b/giu, "did not");
  const vocabulary = expanded.replace(/\d+/gu, " "); // e.g. token2 is still a sensitive term
  if (!isPlainSentence(expanded) || ambiguous.test(vocabulary) || instructionOrSensitive.test(vocabulary.replace(/^your /iu, "")) ||
      isChatRecallQuestion(clause) || isChatTurnInstruction(clause)) return null;
  const assertion = expanded.slice(0, -1);
  const choice = role === "user" && decision.exec(assertion);
  if (choice && !/^to\b/iu.test(choice[1]) && !fragment.test(choice[1]) && !/\b(?:said|says|wrote|reported|decided|agreed|chose|selected|did|do|would|was|were|not|no)\b/iu.test(choice[1])) {
    return { kind: "decision", text: clause };
  }
  const observation = outcome.exec(assertion);
  if (!observation) return null;
  const subject = observation[1].split(" ");
  const modifiers = subject.slice(0, -1).join(" ");
  if (notSubject.test(modifiers)) return null;
  return { kind: "reported-outcome", text: clause };
}

// A gate/check result and its visible artifact are one paired observation.
// Only this conjunction is admitted; a caveat, direction, unrelated claim,
// arbitrary emphasized text or a speculative "you might see" is not.
const visibleChange = /^(?:(?:good|great|excellent) (?:—|–|-) )?((?:the|your|our) (?:[a-z\d.-]+ ){0,4}(?:gate|check) (?:is working|passed)) and (?:you['’]re seeing|you are seeing|you can see) (?:a|an) (?:real|actual|\*\*(?:real|actual)\*\*) (?:patch|diff|change|preview)\.$/iu;

function statement(role: Role, text: string): Evidence | null {
  if (text.length > 280 || !isStartupEvidenceText(text)) return null;
  const clause = text.trim();
  const simple = simpleStatement(role, clause);
  if (simple || role !== "assistant") return simple;
  const paired = visibleChange.exec(clause);
  if (!paired || simpleStatement(role, `${paired[1]}.`)?.kind !== "reported-outcome") return null;
  // Return the exact source sentence, not the unwrapped gate clause used to validate it.
  return { kind: "reported-outcome", text: clause };
}

function heading(line: string): string {
  return line.replace(/^#{1,3} /u, "").replace(/^\*\*([^*]+)\*\*$/u, "$1").replace(/:$/u, "").toLowerCase();
}

// Grammar for discarded material is intentionally closed. Free-form notes,
// actual logs, quotations and second conclusions could qualify the finding.
const step = /^(?:[-*]|[1-9]\.) (?:run|review|inspect|repeat|compare|check|try|validate|verify|read|open) (?:(?:the|a|an|another) )?(?:(?:sample|example|local|full|short|smoke|diff|regression|next|new|test|project|targeted|validation|output|final|panel|screen|preview|layout|form|button|menu|dialog) ){0,3}(?:checks?|tests?|suites?|fixtures?|samples?|examples?|builds?|diffs?|patch(?:es)?|files?|results?|logs?|outputs?|changes?|cases?|panels?|screens?|previews?|layouts?|labels?|buttons?|forms?|menus?|dialogs?)\.?$/iu;
const inspectChange = /^(?:inspect|review|check|compare) the (?:proposed )?(?:diff|patch|changes?|proposal) in (?:the )?(?:patch review|patch preview|diff viewer)\.?$/iu;
const conditionalApproval = /^(?:if (?:the (?:change|diff|patch|proposal) looks (?:right|correct|good)|you(?: are|['’]re) satisfied|satisfied), approve the (?:patch|proposal|change)|approve the (?:patch|proposal|change) (?:only )?if (?:satisfied|you(?: are|['’]re) satisfied))\.?$/iu;
const offer = /^Would you like (?:me to (?:run|review|show) )?(?:another|a|the next) (?:(?:sample|local|short|diff) )?(?:check|test|example|review)\?$/iu;
const neutralLog = /^(?:(?:synthetic|sample|example|placeholder|test) ){1,2}(?:log|output|trace|line|entry)(?: (?:line|entry))?(?: for (?:the )?(?:(?:panel|screen|form|layout|sample|local) )?(?:preview|render|layout|check|test|panel|screen))?\.?$/iu;
const fence = /^```(?:text|plaintext|log|sh|bash|powershell)?$/u;

function hasNeutralTail(lines: string[]): boolean {
  const tail = lines.filter(line => line !== "");
  if (offer.test(tail.at(-1) ?? "")) tail.pop();
  if (!tail.length) return true;
  const headed = /^(?:next steps|recommended (?:next )?steps)$/u.test(heading(tail[0]));
  if (headed) tail.shift();
  let steps = 0;
  let hasInspectionDirection = false, hasApprovalDirection = false;
  while (tail.length) {
    const action = tail[0].replace(/^(?:[-*]|[1-9][.)]) /u, "");
    if (hasApprovalDirection) break;
    if (inspectChange.test(action)) hasInspectionDirection = true;
    else if (hasInspectionDirection && conditionalApproval.test(action)) hasApprovalDirection = true;
    else if (!headed || !step.test(tail[0])) break;
    steps++; tail.shift();
  }
  if (!steps || steps > 8) return false;
  if (!tail.length) return true;
  const open = tail.shift();
  if (tail.pop() !== "```") return false;
  if (/^```(?:text|plaintext|log)$/u.test(open ?? "")) return tail.length > 0 && tail.length <= 4 && tail.every(line => neutralLog.test(line));
  // This is only a display suggestion. Never interpret, return or execute a
  // command, or accept flags, pipelines, arguments or a second command.
  return /^```(?:bash|sh|powershell)$/u.test(open ?? "") && tail.length === 1 &&
    (tail[0] === "git diff --check" || tail[0] === "npm test");
}

export function extractChatGPTEvidence(role: Role, text: string): Evidence | null {
  if ((role !== "user" && role !== "assistant") || typeof text !== "string" || text.length > 4096 ||
      /^ {4}/u.test(text) || privateContext.test(text) || containsPrivateAlphaSecretLikeContent(text)) return null;
  const whole = statement(role, text);
  if (whole) return whole;

  const lines = text.split(/\r?\n/u);
  // Inspect all lines before selecting anything. Only a recognized fence
  // delimiter may contain a backtick; only line breaks may be controls.
  if (lines.length > 48 || lines.some(line => line !== "" && !fence.test(line) && !isStartupEvidenceText(line))) return null;
  let cursor = 0;
  const hasHeading = /^(?:summary|result|finding|status|outcome)$/u.test(heading(lines[0]));
  if (hasHeading) { cursor++; while (lines[cursor] === "") cursor++; }
  const leading = lines[cursor++];
  if (!leading || leading !== leading.trim()) return null;
  const excerpt = leading.replace(/^[-*] /u, "").replace(/^\*\*([^*]+)\*\*$/u, "$1");
  const evidence = statement(role, excerpt);
  if (!evidence) return null;
  const remainder = lines.slice(cursor);
  if (!remainder.some(line => line !== "")) return (leading !== excerpt || hasHeading) ? evidence : null;
  return remainder[0] === "" && hasNeutralTail(remainder) ? evidence : null;
}
