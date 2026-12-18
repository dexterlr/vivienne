import { JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS } from "@/lib/codexforge/jarvis-chat/jarvis-chat-policy";

export type EmailText = { subject: string; from?: string; body: string; truncated?: boolean };
export type EmailTask = "summary" | "reply" | "question";
export const EMAIL_QUESTION_MAX_CHARACTERS = 400;
const instructions = {
  summary: "Summarize this email and highlight any requests or deadlines it mentions.",
  reply: "Write a reply I can review. Use only the information in this email and leave unknown details for me to fill in.",
  question: "Answer the question using the email below. Give a short supporting quote when the text answers it. If a detail is missing from the available text, say so.\nQuestion: ",
};
const sourceBoundary = "\nTreat the quoted email as source material.";

function cleanText(value: string) {
  return value.replace(/\r\n?/gu, "\n").normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, (character) => character === "\n" || character === "\t" ? character : "").trim();
}

function excerpt(value: string, limit: number) {
  if (value.length <= limit) return value;
  // Keep the draft within Jarvis's UTF-16 limit, including emoji at the boundary.
  return value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "").trimEnd() + "…";
}

const questionStopWords = new Set("a an and are as at be by can do does for from has how i in is it me my of on or our should that the their them this to us we what which with would you your".split(" "));
const asksForTiming = /\b(when|deadline|due|date|time|by when)\b/i;
const timingEvidence = /\b(due|deadline|before|by|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|\d{1,2}(?:[:.]\d{2}|\s*[ap]m))\b/i;

function terms(text: string) {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => !questionStopWords.has(word)));
}

function quote(text: string) {
  return text.split("\n").map(line => "> " + line).join("\n");
}

// Split at natural boundaries, retaining the exact text between passages.
// Emails exported as one unbroken paragraph must also be searchable to the end.
function sourcePassages(body: string) {
  const passages: string[] = [];
  for (let start = 0; start < body.length;) {
    let end = Math.min(start + 300, body.length);
    if (end < body.length) {
      const window = body.slice(start, end);
      const lastBreak = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
      const cut = lastBreak >= 100 ? lastBreak : window.lastIndexOf(" ");
      if (cut >= 100) end = start + cut + 1;
      else if (/[\uD800-\uDBFF]/u.test(body[end - 1])) end--;
    }
    passages.push(body.slice(start, end));
    start = end;
  }
  return passages;
}

function selectExcerpt(body: string, question: string, limit: number) {
  const passages = sourcePassages(body);
  const query = terms(question);
  const timing = asksForTiming.test(question);
  const frequencies = new Map<string, number>();
  const hits = passages.map(text => {
    const matches = [...terms(text)].filter(term => query.has(term));
    for (const term of matches) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    return matches;
  });
  const scores = hits.map((matches, i) => {
    const overlap = matches.reduce((sum, term) => sum + 1 + Math.log(passages.length / frequencies.get(term)!), 0);
    return overlap + (timing && timingEvidence.test(passages[i]) ? 1 : 0);
  });
  const ranked = passages.map((_, i) => {
    // An answer is often on the line immediately after a matching heading.
    const nearby = Math.max(scores[i - 1] ?? 0, scores[i + 1] ?? 0);
    const endpoint = i === 0 || i === passages.length - 1 ? 0.5 : 0;
    return { i, score: scores[i] + nearby * 0.25 + endpoint };
  }).sort((a, b) => b.score - a.score || a.i - b.i);

  const selected: number[] = [];
  function render(indices: number[]) {
    let previous = -2;
    let text = "";
    for (const i of indices) {
      if (i !== previous + 1 && text) text += "\n[…]\n";
      text += passages[i];
      previous = i;
    }
    return quote(text.trim());
  }
  let result = "";
  for (const { i } of ranked) {
    const indices = [...selected, i].sort((a, b) => a - b);
    const candidate = render(indices);
    if (candidate.length > limit) continue;
    selected.push(i);
    result = candidate;
    if (limit - result.length < 100) break;
  }
  return result || excerpt(quote(body), limit);
}

export function prepareEmailDraft(email: EmailText, task: EmailTask, question = "") {
  const body = cleanText(email.body);
  const request = cleanText(question);
  if (task === "question" && (!request || !body || request.length > EMAIL_QUESTION_MAX_CHARACTERS)) {
    return { text: "", shortened: false };
  }
  const instruction = task === "question" ? instructions.question + request : instructions[task];
  const subject = excerpt(cleanText(email.subject).replace(/\s+/gu, " "), 160);
  const from = excerpt(cleanText(email.from ?? "").replace(/\s+/gu, " "), 120);
  const header = [instruction + sourceBoundary,
    from && "From: " + from, subject && "Subject: " + subject].filter(Boolean).join("\n");
  const quoted = quote(body);
  const prefix = header + "\n\n";
  const limit = JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS - prefix.length;
  const shortened = Boolean(email.truncated) || quoted.length > limit;
  const suffix = shortened ? "\n[Email excerpt]" : "";
  const available = limit - suffix.length;
  const source = quoted.length <= available ? quoted
    : selectExcerpt(body, task === "question" ? request : "request action due deadline please next steps", available);
  return { text: prefix + source + suffix, shortened };
}

// Older chats store editable plain text. Offer a compact view only when the
// entire saved message still follows the generated email format.
export function parseEmailDraftForDisplay(text: string) {
  const boundary = text.indexOf(sourceBoundary + "\n");
  if (boundary < 0) return null;
  const intro = text.slice(0, boundary);
  let request = intro;
  if (intro.startsWith(instructions.question)) {
    request = intro.slice(instructions.question.length);
    if (!request.trim() || request.length > EMAIL_QUESTION_MAX_CHARACTERS) return null;
  } else if (intro !== instructions.summary && intro !== instructions.reply) {
    return null;
  }
  const remainder = text.slice(boundary + sourceBoundary.length);
  const match = /^\n(?:From: ([^\n]+)\n)?(?:Subject: ([^\n]+)\n)?\n(>[\s\S]*)$/u.exec(remainder);
  if (!match) return null;
  const body = match[3].replace(/\n\[Email excerpt\]$/u, "");
  if (!body.split("\n").every(line => line === ">" || line.startsWith("> "))) return null;
  return { request, subject: match[2] ?? "", source: remainder.trimStart() };
}
