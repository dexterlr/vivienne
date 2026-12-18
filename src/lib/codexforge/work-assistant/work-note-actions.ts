import type { JarvisChatConversation } from "../jarvis-chat/jarvis-chat-types";

export const WORK_ASSISTANT_NOTES_INSTRUCTION =
  "Summarize these notes. List any decisions and next steps mentioned.";
export const WORK_NOTE_ACTION_RECORD_VERSION = 1 as const;
export const WORK_NOTE_ACTION_MAX_TEXT_LENGTH = 500;
export const WORK_NOTE_ACTION_MAX_OWNER_LENGTH = 100;

const NOTES_SUFFIX = `\n\n${WORK_ASSISTANT_NOTES_INSTRUCTION}`;
const ID24 = /^[a-f0-9]{24}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/u;

export type WorkNoteSentence = Readonly<{
  sentenceId: string;
  ordinal: number;
  start: number;
  end: number;
  text: string;
}>;

export type WorkNoteActionSourceSelector = Readonly<{
  conversationId: string;
  turnId: string;
  messageId: string;
  messageTextDigest: string;
  sentenceOrdinal: number;
}>;

export type WorkNoteActionSource = WorkNoteActionSourceSelector & Readonly<{
  sentenceId: string;
  sentenceStart: number;
  sentenceEnd: number;
  sentenceText: string;
  sentenceDigest: string;
}>;

export type WorkNoteActionStatus = "open" | "done";

export type WorkNoteAction = Readonly<{
  recordVersion: typeof WORK_NOTE_ACTION_RECORD_VERSION;
  actionId: string;
  revision: number;
  text: string;
  owner: string | null;
  dueDate: string | null;
  status: WorkNoteActionStatus;
  source: WorkNoteActionSource;
  createdAt: string;
  updatedAt: string;
  recordDigest: string;
}>;

export type WorkNoteActionCreateInput = Readonly<{
  source: WorkNoteActionSource;
  text: string;
  owner: string | null;
  dueDate: string | null;
}>;

export type WorkNoteActionUpdateInput = Readonly<{
  text: string;
  owner: string | null;
  dueDate: string | null;
  status: WorkNoteActionStatus;
  expectedRevision: number;
}>;

export type WorkNoteActionMutationResult = Readonly<{
  action: WorkNoteAction;
  replayed: boolean;
}>;

export function extractSavedWorkNote(messageText: string): string | null {
  if (!messageText.endsWith(NOTES_SUFFIX)) return null;
  const note = messageText.slice(0, -NOTES_SUFFIX.length);
  return note.trim() ? note : null;
}

function pushLineSentences(note: string, lineStart: number, lineEnd: number, output: WorkNoteSentence[]) {
  let cursor = lineStart;
  while (cursor < lineEnd) {
    while (cursor < lineEnd && /\s/u.test(note[cursor] ?? "")) cursor += 1;
    if (cursor >= lineEnd) break;
    const start = cursor;
    let end = lineEnd;
    for (let index = cursor; index < lineEnd; index += 1) {
      if (!".!?".includes(note[index] ?? "")) continue;
      let punctuationEnd = index + 1;
      while (punctuationEnd < lineEnd && ".!?".includes(note[punctuationEnd] ?? "")) punctuationEnd += 1;
      if (punctuationEnd === lineEnd || /\s/u.test(note[punctuationEnd] ?? "")) {
        end = punctuationEnd;
        break;
      }
    }
    while (end > start && /\s/u.test(note[end - 1] ?? "")) end -= 1;
    if (end > start) {
      const ordinal = output.length;
      output.push({
        sentenceId: `sentence-${ordinal + 1}-${start}-${end}`,
        ordinal,
        start,
        end,
        text: note.slice(start, end),
      });
    }
    cursor = Math.max(end, cursor + 1);
  }
}

export function splitSavedWorkNoteSentences(note: string): readonly WorkNoteSentence[] {
  const sentences: WorkNoteSentence[] = [];
  let lineStart = 0;
  for (let index = 0; index <= note.length; index += 1) {
    const character = note[index];
    if (index !== note.length && character !== "\n" && character !== "\r") continue;
    pushLineSentences(note, lineStart, index, sentences);
    if (character === "\r" && note[index + 1] === "\n") index += 1;
    lineStart = index + 1;
  }
  return sentences;
}

export function findSavedWorkNote(
  conversation: JarvisChatConversation
): Readonly<{ turnId: string; messageId: string; messageTextDigest: string; note: string; sentences: readonly WorkNoteSentence[] }> | null {
  for (const turn of conversation.turns) {
    const note = extractSavedWorkNote(turn.userMessage.text);
    if (!note) continue;
    return {
      turnId: turn.turnId,
      messageId: turn.userMessage.messageId,
      messageTextDigest: turn.userMessage.textDigest,
      note,
      sentences: splitSavedWorkNoteSentences(note),
    };
  }
  return null;
}

export function isWorkNoteActionId(value: unknown): value is string {
  return typeof value === "string" && ID24.test(value);
}

export function isWorkNoteActionDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = DATE_ONLY.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isWorkNoteAction(value: unknown): value is WorkNoteAction {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<WorkNoteAction>;
  const source = item.source as Partial<WorkNoteActionSource> | undefined;
  return item.recordVersion === WORK_NOTE_ACTION_RECORD_VERSION &&
    isWorkNoteActionId(item.actionId) && Number.isSafeInteger(item.revision) && (item.revision ?? 0) > 0 &&
    typeof item.text === "string" && item.text.length > 0 && item.text.length <= WORK_NOTE_ACTION_MAX_TEXT_LENGTH &&
    (item.owner === null || (typeof item.owner === "string" && item.owner.length > 0 && item.owner.length <= WORK_NOTE_ACTION_MAX_OWNER_LENGTH)) &&
    (item.dueDate === null || isWorkNoteActionDate(item.dueDate)) &&
    (item.status === "open" || item.status === "done") &&
    Boolean(source) && ID24.test(source?.conversationId ?? "") && ID24.test(source?.turnId ?? "") &&
    ID24.test(source?.messageId ?? "") && DIGEST.test(source?.messageTextDigest ?? "") &&
    typeof source?.sentenceId === "string" && Number.isSafeInteger(source?.sentenceOrdinal) && (source?.sentenceOrdinal ?? -1) >= 0 &&
    Number.isSafeInteger(source?.sentenceStart) && (source?.sentenceStart ?? -1) >= 0 &&
    Number.isSafeInteger(source?.sentenceEnd) && (source?.sentenceEnd ?? 0) > (source?.sentenceStart ?? 0) &&
    typeof source?.sentenceText === "string" && source.sentenceText.length > 0 && DIGEST.test(source?.sentenceDigest ?? "") &&
    typeof item.createdAt === "string" && Number.isFinite(Date.parse(item.createdAt)) &&
    typeof item.updatedAt === "string" && Number.isFinite(Date.parse(item.updatedAt)) && DIGEST.test(item.recordDigest ?? "");
}

export function workNoteSentenceAnchor(sentenceOrdinal: number): string {
  return `work-note-sentence-${sentenceOrdinal + 1}`;
}
