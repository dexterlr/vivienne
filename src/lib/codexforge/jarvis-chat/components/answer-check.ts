import type { JarvisChatTurn } from "../jarvis-chat-types";

import { checkSchedule, disagrees, recordSchedule, schedule, type AnswerSource, type Finding, type ScheduleHistory } from "./answer-check-schedule";
const maxFindings = 12;

// Require an entire equation. A suffix of a chained expression, a percentage or an
// approximate result would be a different claim. Scale six decimal places exactly.
const number = String.raw`[-+−]?\d{1,12}(?:\.\d{1,6})?`;
const operation = new RegExp("^(?:calculation:\\s*|total:\\s*)?(" + number + ")\\s*([+−*/×÷x-])\\s*(" + number + ")(?:\\s*=\\s*|\\s+equals\\s+)(" + number + ")[.!]?$", "iu");
const mathQuestion = new RegExp("^(?:(?:what is|calculate|compute)\\s+)?(" + number + ")\\s*([+−*/×÷x-])\\s*(" + number + ")[?.!]?$", "iu");
const numericReply = new RegExp("^(?:(?:the (?:answer|result) is|it is)\\s+)?(" + number + ")[.!]?$", "iu");
const scale = BigInt(1_000_000);
const zero = BigInt(0);
function scaled(value: string) {
  const [whole, decimals = ""] = value.replace("−", "-").split(".");
  return BigInt(whole + decimals.padEnd(6, "0"));
}

function exactValue(numerator: bigint, denominator: bigint) {
  const sign = (numerator < zero) !== (denominator < zero) ? "-" : "";
  const n = numerator < zero ? -numerator : numerator;
  const d = denominator < zero ? -denominator : denominator;
  let remainder = n % d;
  let decimal = "";
  while (remainder && decimal.length < 12) {
    remainder *= BigInt(10);
    decimal += (remainder / d).toString();
    remainder %= d;
  }
  if (!remainder) return (n ? sign : "") + (n / d).toString() + (decimal ? "." + decimal : "");
  let a = n, b = d;
  while (b) [a, b] = [b, a % b];
  return sign + (n / a).toString() + "/" + (d / a).toString();
}

function calculate(left: string, op: string, right: string, result: string): Finding {
  const a = scaled(left), b = scaled(right);
  let n: bigint, d: bigint;
  switch (op) {
    case "+": n = a + b; d = scale; break;
    case "-": case "−": n = a - b; d = scale; break;
    case "/": case "÷": n = a; d = b; break;
    default: n = a * b; d = scale * scale;
  }
  const claim = left + " " + op + " " + right + " = " + result;
  if (!d) return { label: "Undefined calculation", claim, detail: "Division by zero is undefined.", sources: [] };
  return { label: n * scale === scaled(result) * d ? "Calculation matches" : "Calculation error", claim,
    detail: "The exact result is " + exactValue(n, d) + ".", sources: [] };
}

function* proseLines(text: string) {
  let fence = "";
  for (const raw of text.split(/\r?\n/u)) {
    const excerpt = raw.trim();
    const marker = /^(?:\x60{3,}|~{3,})/u.exec(excerpt)?.[0];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence) && excerpt === marker) fence = "";
      continue;
    }
    if (!fence && excerpt && !excerpt.startsWith(">")) {
      // Keep quoted passages intact. Elsewhere, handle short sentences in ordinary paragraphs.
      const statements = /["“”\x60]/u.test(excerpt) ? [excerpt] : excerpt.split(/(?<=[.!?])\s+/u);
      for (const statement of statements) {
        yield { excerpt: statement, line: statement.replace(/^[-*•]\s+/u, "").replace(/^\*\*(.+)\*\*$/u, "$1") };
      }
    }
  }
}


export function checkSavedAnswer(turn: JarvisChatTurn, turns: readonly JarvisChatTurn[]) {
  const items: Finding[] = [];
  const messages = [turn];
  let unavailable = 0;
  if (turn.contextMode === "conversation") {
    const index = turns.findIndex(candidate => candidate.turnId === turn.turnId);
    const earlier = index < 0 ? [] : turns.slice(0, index);
    for (const ref of turn.envelope.contextMessages) {
      if (ref.role !== "user") continue;
      const owner = earlier.find(t => t.userMessage.messageId === ref.messageId && t.userMessage.textDigest === ref.textDigest);
      if (!owner) unavailable++;
      else if (!messages.includes(owner)) messages.push(owner);
    }
  }
  const source = (t: JarvisChatTurn, excerpt: string): AnswerSource => ({ ordinal: t.ordinal, messageId: t.userMessage.messageId, excerpt });
  const entries: ScheduleHistory = [];
  for (const message of [...messages].sort((a, b) => a.ordinal - b.ordinal)) {
    for (const { line, excerpt } of proseLines(message.userMessage.text)) {
      recordSchedule(entries, line, source(message, excerpt));
    }
  }
  const reply = turn.assistantMessage?.text.trim() ?? "";
  const question = mathQuestion.exec(turn.userMessage.text.trim());
  const numeric = numericReply.exec(reply);
  if (question && numeric) {
    const row = calculate(question[1], question[2], question[3], numeric[1]);
    items.push({ ...row, sources: [source(turn, turn.userMessage.text.trim())] });
  }
  const replyFacts: { fact: NonNullable<ReturnType<typeof schedule>>; line: string }[] = [];
  lines: for (const { line } of proseLines(reply)) {
    const equation = operation.exec(line);
    if (equation) items.push(calculate(equation[1], equation[2], equation[3], equation[4]));
    const fact = schedule(line);
    if (fact) {
      const prior = replyFacts.find(x => x.fact.subject === fact.subject && x.fact.kind === fact.kind && disagrees(x.fact, fact));
      if (prior) items.push({ label: "Reply conflict", claim: line, detail: "The same reply also says “" + prior.line + "”", sources: [] });
      else items.push(checkSchedule(line, fact, entries, unavailable));
      replyFacts.push({ fact, line });
    }
    if (items.length > maxFindings) break;
    // Look for quoted prose, excluding machine-readable strings and inline code.
    if (line.startsWith("{") || line.startsWith("[") || line.includes("\x60")) continue;
    for (const quote of line.matchAll(/"([^"\n]*)"|“([^“”\n]*)”/gu)) {
      const claim = quote[1] ?? quote[2];
      if (claim.length < 4 || claim.length > 160 || !claim.trim()) continue;
      const match = messages.find(t => t.userMessage.text.includes(claim));
      items.push({ label: match ? "Quote found" : "Quote not found", claim,
        detail: match ? "The wording appears verbatim in your message." : "These exact words were not found in the checked user messages.",
        sources: match ? [source(match, claim)] : [] });
      if (items.length > maxFindings) break lines;
    }
  }
  return { items: items.slice(0, maxFindings), limited: items.length > maxFindings, unavailable,
    messages: messages.map(t => ({ ordinal: t.ordinal, messageId: t.userMessage.messageId })) };
}
