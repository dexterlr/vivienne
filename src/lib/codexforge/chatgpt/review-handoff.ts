import { REVIEW_EVIDENCE_LIMIT, REVIEW_QUESTION_LIMIT } from "./expert-review";
import type { JarvisChatContextMode, JarvisChatPasteMode } from "../jarvis-chat/jarvis-chat-types";

export const EXPERT_REVIEW_PATH = "/jarvis-chatbot/review";
const questionKey = "jarvis.expert-review.question";
const signInDraftKey = "jarvis.expert-review.sign-in-draft";
const questionLifetime = 5 * 60 * 1000;
const signInDraftLifetime = 15 * 60 * 1000;

export type ReviewComposer = Readonly<{
  text: string;
  contextMode: JarvisChatContextMode;
  keepLocal: boolean;
  pasteMode?: JarvisChatPasteMode;
}>;
type SignInDraft = Readonly<{ question: string; evidence: string; previewed: boolean; source?: string; production?: string; workSource?: string }>;
const productionId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u;

export function socialReviewSource(fragment: string) {
  const id = fragment.startsWith("#production=") ? fragment.slice("#production=".length) : "";
  return productionId.test(id) ? id : null;
}

export function storeSocialDesignRequest(id: string, question: string, evidence: string) {
  return productionId.test(id) && !!question.trim() && question.length <= REVIEW_QUESTION_LIMIT &&
    evidence.length <= REVIEW_EVIDENCE_LIMIT && store("jarvis.social-design." + id, {question, evidence}, signInDraftLifetime);
}

export function readSocialDesignRequest(id: string) {
  if (!productionId.test(id)) return null;
  const request = read("jarvis.social-design." + id, false);
  return request && typeof request.question === "string" && request.question.length <= REVIEW_QUESTION_LIMIT &&
    typeof request.evidence === "string" && request.evidence.length <= REVIEW_EVIDENCE_LIMIT
    ? { question: request.question, evidence: request.evidence } : null;
}

function validSource(value: unknown): value is string {
  return typeof value === "string" && (value === "new" || /^(?:new-)?[0-9a-f]{24}$/u.test(value));
}

export function expertReviewHref(source: string, shareQuestion = false) {
  return validSource(source) ? EXPERT_REVIEW_PATH + "#chat=" + source + (shareQuestion ? "&question" : "") : EXPERT_REVIEW_PATH;
}

export function expertReviewSource(hash: string) {
  return /^#chat=(new|(?:new-)?[0-9a-f]{24})(?:&question)?$/u.exec(hash)?.[1] ?? null;
}

export function jarvisChatReturnHref(source: string | null) {
  if (!validSource(source)) return "/jarvis";
  if (source.startsWith("new-")) return "/jarvis?new=1&draft=" + source.slice(4);
  return source === "new" ? "/jarvis?new=1" : "/jarvis?conversation=" + source;
}

// Only the composer that actually opened Review follows same-tab navigation.
// Later edits stay in memory, including an intentional clear.
const composers = new Map<string, { draft: ReviewComposer; expiresAt: number }>();

export function rememberReviewComposer(source: string, draft: ReviewComposer) {
  for (const [key, value] of composers) if (value.expiresAt <= Date.now()) composers.delete(key);
  if (validSource(source)) composers.set(source, { draft, expiresAt: Date.now() + questionLifetime });
}

export function updateReviewComposer(source: string, changes: Partial<ReviewComposer>) {
  const held = composers.get(source);
  if (held && held.expiresAt > Date.now()) rememberReviewComposer(source, { ...held.draft, ...changes });
}

function store(key: string, value: object, lifetime: number): boolean {
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ ...value, expiresAt: Date.now() + lifetime }));
    return true;
  } catch {
    return false;
  }
}

function read(key: string, consume: boolean): Record<string, unknown> | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (consume) window.sessionStorage.removeItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && typeof value.expiresAt === "number" && value.expiresAt > Date.now()) return value;
    window.sessionStorage.removeItem(key);
    return null;
  } catch {
    return null;
  }
}

export function storeExpertReviewQuestion(source: string, draft: ReviewComposer): boolean {
  if (!validSource(source) || !draft.text.trim() || draft.text.length > REVIEW_QUESTION_LIMIT) return false;
  return store(questionKey, { source, question: draft.text, contextMode: draft.contextMode, keepLocal: draft.keepLocal,
    ...(draft.pasteMode && { pasted: true }) }, questionLifetime);
}

export function takeExpertReviewQuestion(source: string | null): string {
  const saved = read(questionKey, false);
  if (!source || saved?.source !== source || saved.opened === true || typeof saved.question !== "string" ||
    !saved.question.trim() || saved.question.length > REVIEW_QUESTION_LIMIT) return "";
  try {
    // A refresh must not repopulate Review. Keep the source composer's copy
    // in this same short-lived record until the user returns to that chat.
    window.sessionStorage.setItem(questionKey, JSON.stringify({ ...saved, opened: true }));
    return saved.question;
  } catch { return ""; }
}

export function restoreReviewComposer(source: string): ReviewComposer | null {
  if (!validSource(source)) return null;
  const saved = read(questionKey, false);
  const matches = saved?.source === source && saved.opened === true;
  if (matches) read(questionKey, true);
  const held = composers.get(source);
  if (held && held.expiresAt > Date.now()) return held.draft;
  composers.delete(source);
  if (!matches || typeof saved.question !== "string" || !saved.question.trim() || saved.question.length > REVIEW_QUESTION_LIMIT) return null;
  const draft: ReviewComposer = {
    text: saved.question, contextMode: saved.contextMode === "conversation" ? "conversation" : "none", keepLocal: saved.keepLocal === true,
    ...(saved.pasted === true && { pasteMode: "reference" }),
  };
  rememberReviewComposer(source, draft);
  return draft;
}

export function storeExpertReviewSignInDraft(draft: SignInDraft): boolean {
  if (draft.question.length > REVIEW_QUESTION_LIMIT || draft.evidence.length > REVIEW_EVIDENCE_LIMIT) return false;
  return store(signInDraftKey, draft, signInDraftLifetime);
}

export function pendingWorkReviewSource() {
  const source = read(signInDraftKey, false)?.workSource;
  return typeof source === "string" && /^(?:new|[0-9a-f]{24})$/u.test(source) ? source : null;
}

export function takeExpertReviewSignInDraft(): SignInDraft | null {
  const draft = read(signInDraftKey, true);
  if (!draft || typeof draft.question !== "string" || draft.question.length > REVIEW_QUESTION_LIMIT ||
    typeof draft.evidence !== "string" || draft.evidence.length > REVIEW_EVIDENCE_LIMIT ||
    typeof draft.previewed !== "boolean") return null;
  return { question: draft.question, evidence: draft.evidence, previewed: draft.previewed && Boolean(draft.question.trim()),
    ...(validSource(draft.source) ? { source: draft.source } : {}),
    ...(typeof draft.production === "string" && productionId.test(draft.production) ? { production: draft.production } : {}) };
}

export function clearExpertReviewSignInDraft() {
  try {
    window.sessionStorage.removeItem(signInDraftKey);
  } catch {
    // Session storage can be unavailable in this tab.
  }
}
