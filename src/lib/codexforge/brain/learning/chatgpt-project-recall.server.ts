import "server-only";
import { fingerprint } from "./brain-teacher-method.server";
import { readChatGPTProjectEvidenceBySelector } from "./chatgpt-project-store.server";

// Explicit source + project. Never combine a reported result with independently
// checked methods, cross-project decisions, startup instructions or teacher prompts.
const question = /^what (did (?:we|i) decide|was reported|do (?:the )?source notes say) about ([\p{L}\p{N}][\p{L}\p{N} _+-]{0,95}) in (?:the )?ChatGPT project ([a-zA-Z0-9_-][a-zA-Z0-9 _-]{0,95})\??$/iu;
const stop = new Set(["a", "an", "the", "and", "our", "of", "for", "in", "on", "to"]);
const words = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+(?:[+#-]+[\p{L}\p{N}]*)*/gu) ?? [])
  .filter(word => !stop.has(word));

export function recallChatGPTProjectEvidence(text: string) {
  const parsed = question.exec(text);
  if (!parsed) return;
  const [, intent, subject, selector] = parsed;
  const reply = (answer: string) => ({ answer, guidance: "", evidenceKey: fingerprint(["chatgpt-project-v1", selector, answer]) });
  const kind = /^did /iu.test(intent) ? "decision" : /^do /iu.test(intent) ? "source-note" : "reported-outcome";
  const topic = words(subject);
  if (!topic.length) return reply("Name the topic of the decision or report in that ChatGPT project.");
  let entries: ReturnType<typeof readChatGPTProjectEvidenceBySelector>;
  try { entries = readChatGPTProjectEvidenceBySelector(selector); }
  catch { return reply("The local ChatGPT project evidence could not be read. No finding is available."); }
  const found = entries.filter(entry => {
    const terms = new Set(words(entry.text));
    return entry.kind === kind && topic.every(word => terms.has(word));
  });
  if (!found.length) return reply("No matching " + (kind === "decision" ? "decision" : kind === "source-note" ? "source note" : "reported outcome") +
    " is available from that ChatGPT project.");
  if (found.length > 3) return reply("More than three saved messages match. Name a more specific topic in that ChatGPT project.");
  return reply(found.map(e => {
    const author = e.role === "assistant" ? "Assistant" : "User";
    const version = e.revision === null ? "unversioned observation" : "revision " + e.revision;
    const date = e.turnCompletedAt ? " Source turn completed: " + e.turnCompletedAt + "." : "";
    const citation = "[ChatGPT project " + e.projectId + " / conversation " + e.conversationId + " / message " + e.messageId + " / " + version + "]" + date;
    if (e.kind === "source-note") return author + " source note (not independently verified):\n“" + e.text + "”\n" + citation;
    const label = e.kind === "decision" ? "User-stated decision" : author + "-reported outcome";
    return label + " (not independently verified): " + JSON.stringify(e.text) + " " + citation;
  }).join(kind === "source-note" ? "\n\n" : "\n"));
}
