import { SELECTED_EDIT_MAX_CHARS, selectedFileEligible, type SelectedFileEdit } from "../coding-trial/coding-trial";
import { JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS } from "./jarvis-chat-policy";

export const CODING_TRIAL_STARTER = "In the test project, change the greeting from Hello to Hi.";
export type JarvisCodingTrialOwner = Readonly<{ conversationId: string; turnId: string }>;
const FILE_REQUEST_PREFIX = "Review this Project Files edit\n";

export function isSelectedFileRequest(message: string) {
  return message.startsWith(FILE_REQUEST_PREFIX);
}

function encodeSelection({ path, sourceDigest, beforeText, afterText }: SelectedFileEdit) {
  // Normal chat input is normalized to NFC and LF. Preserve the selected file's literal code units.
  const payload = JSON.stringify([path, sourceDigest, beforeText, afterText])
    .replace(/[^\x20-\x7e]/g, unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));
  return FILE_REQUEST_PREFIX + payload;
}

export function buildSelectedFileMessage({ path, sourceDigest, beforeText, afterText }: SelectedFileEdit): string {
  if (!selectedFileEligible(path)) throw new Error("Choose a supported file in Project Files.");
  if (typeof sourceDigest !== "string" || !/^[a-f0-9]{64}$/u.test(sourceDigest)) throw new Error("Reload the file preview to select its current revision.");
  if (typeof beforeText !== "string" || !beforeText.length || typeof afterText !== "string" || beforeText === afterText) {
    throw new Error("Choose the exact text to replace and enter a different replacement.");
  }
  if (beforeText.length > SELECTED_EDIT_MAX_CHARS || afterText.length > SELECTED_EDIT_MAX_CHARS) {
    throw new Error("Choose text and a replacement of up to " + SELECTED_EDIT_MAX_CHARS + " characters each.");
  }
  const message = encodeSelection({ path, sourceDigest, beforeText, afterText });
  if (message.length > JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS) throw new Error("Use a shorter edit to fit in one Vivienne message.");
  return message;
}

export function parseSelectedFileMessage(message: string): SelectedFileEdit | null {
  if (!isSelectedFileRequest(message) || message.length > JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS) return null;
  try {
    const parts: unknown = JSON.parse(message.slice(FILE_REQUEST_PREFIX.length));
    if (!Array.isArray(parts) || parts.length !== 4 || !parts.every(value => typeof value === "string")) return null;
    const [path, sourceDigest, beforeText, afterText] = parts as string[];
    // Reading history uses the saved format. The proposal store checks current file eligibility before writing.
    if (!path || path.includes("\\") || path.includes(":") ||
        path.split("/").some(part => !part || part === "." || part === "..") ||
        !/^[a-f0-9]{64}$/u.test(sourceDigest) || !beforeText || beforeText === afterText) return null;
    const selection = { path, sourceDigest, beforeText, afterText };
    return encodeSelection(selection) === message ? selection : null;
  } catch { return null; }
}

export function displayCodingMessage(message: string) {
  const selection = parseSelectedFileMessage(message);
  if (!selection) return message;
  return "In " + selection.path + ", replace " + JSON.stringify(selection.beforeText) +
    " with " + JSON.stringify(selection.afterText) + ".";
}

export function requestsCodingTrial(message: string): boolean {
  if (isSelectedFileRequest(message)) return parseSelectedFileMessage(message) !== null;
  const request = message.trim().replace(/\s+/gu, " ").replace(/[“”]/gu, '"').replace(/[‘’]/gu, "'")
    .replace(/(["'`])(Hello|Hi)\1/gu, "$2");
  const change = /^(?:please )?in the test project,? (?:please )?change the greeting from (\w+) to (\w+)[.!]?$/iu.exec(request)
    ?? /^(?:please )?change the greeting from (\w+) to (\w+) in the test project[.!]?$/iu.exec(request);
  return change?.[1] === "Hello" && change[2] === "Hi";
}

export function codingTrialLinks({ conversationId, turnId }: JarvisCodingTrialOwner) {
  if (![conversationId, turnId].every(id => /^[0-9a-f]{24}$/u.test(id))) throw new Error("Invalid Vivienne proposal owner.");
  const query = "?proposal=" + turnId + "&conversation=" + conversationId;
  return { review: "/patch-preview-workbench" + query, validation: "/validation" + query };
}

const proposalSummary = "I prepared a proposal to change the test project’s greeting from “Hello” to “Hi”. Patch Review shows the diff and whether it’s been approved or applied. Validation shows any recorded checks.";

export function codingTrialAnswer(owner: JarvisCodingTrialOwner, selection?: SelectedFileEdit | null): string {
  const links = codingTrialLinks(owner);
  const summary = selection ? "I saved the proposed change to " + selection.path +
    ". Review the edit in Patch Review. After you apply it, run the check in Validation." : proposalSummary;
  return [summary, links.review, links.validation].join("\n");
}

export function validCodingProposalTurn(
  id: unknown, owner: JarvisCodingTrialOwner, state: unknown, answer: string | undefined,
  userText: string, hasConflictingSource: boolean,
): id is string | null {
  if (hasConflictingSource || !requestsCodingTrial(userText)) return false;
  if (id === null) return (state === "binding" || (state === "rejected" && isSelectedFileRequest(userText))) && answer === undefined;
  if (id !== owner.turnId || state !== "succeeded") return false;
  const links = codingTrialLinks(owner);
  return answer?.endsWith("\n" + links.review + "\n" + links.validation) === true;
}
