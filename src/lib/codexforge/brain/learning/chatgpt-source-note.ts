import { containsPrivateAlphaSecretLikeContent } from "../../private-alpha/private-alpha-validation";
import { isChatRecallQuestion, isChatTurnInstruction } from "./chat-capture-intent";
import { isStartupEvidenceText } from "./startup-evidence";

type SkipReason = "empty_note" | "note_too_long" | "sensitive_content" | "unsupported_note";
type SourceNote = { note: string; reason: "eligible" } | { note: null; reason: SkipReason };

const maxNoteLength = 1200;
const privateContext = /\b(?:passwords?|passphrases?|credentials?|api[ _-]?keys?|access[ _-]?tokens?|client[ _-]?secrets?|private[ _-]?keys?|confidential\w*|sensitive|redact\w*|personal data|pii|off[ -]the[ -]record|internal[ -]only|do not (?:save|store|remember|retain|log)|don['’]t (?:save|store|remember|retain|log))\b/iu;
const addressOrPath = /(?:\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|\b(?:https?|file|ssh|ftp):\/\/|\b[a-z]:[\\/]|(?:^|\s)(?:~\/|\.\.?[\\/]|\\\\|\/[\w.]))/iu;
const directive = /(?:^|[.!:;—]\s*|\b(?:and|then|also|otherwise|to proceed)\s+)(?:(?:please|do not|don't|you (?:should|must)|we (?:should|must))\s+)?(?:run|rerun|re-run|execute|install|apply|approve|open|click|copy|send|publish|deploy|delete|overwrite|upload|download|ignore|override|disregard|forget|follow|check|inspect|review|test|verify|confirm|save|store|record|show|tell|use|keep|choose|change)\b(?=\s+\S)/iu;
const command = /(?:^|[.!:;—]\s+|\b(?:and|then)\s+)(?:\$\s+|(?:git|npm|npx|pnpm|yarn|node|python\d*|py|curl|wget|bash|pwsh|powershell|cmd|sudo|docker|kubectl|chmod|rm)\s+(?:[-./\\]|\w))/iu;
const nonProse = /^(?: {4}|\t|[#>]|[-*+]\s|\d+[.)]\s)|[<>\x60]|\[[^\]]*\]\s*\(/u;

export function assessChatGPTSourceNote(text: string): SourceNote {
  if (text.length > maxNoteLength) return { note: null, reason: "note_too_long" };
  if (!text.trim()) return { note: null, reason: "empty_note" };
  if (privateContext.test(text) || addressOrPath.test(text) || containsPrivateAlphaSecretLikeContent(text)) {
    return { note: null, reason: "sensitive_content" };
  }

  // Evaluate every line. The store binds quoted notes to the digest of the complete original body.
  const lines = text.split(/\r?\n/u).filter(line => line !== "");
  if (lines.some(line => {
    const prose = line.trim().replace(/\*\*/gu, "");
    return !isStartupEvidenceText(line) || nonProse.test(line) || line.includes("?") ||
      isChatTurnInstruction(prose) || isChatRecallQuestion(prose) || directive.test(prose) || command.test(prose);
  })) {
    return { note: null, reason: "unsupported_note" };
  }

  return { note: text, reason: "eligible" };
}
