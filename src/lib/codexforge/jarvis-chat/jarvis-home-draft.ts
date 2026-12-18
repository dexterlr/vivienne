import type { ReviewComposer } from "../chatgpt/review-handoff";
import { readComposerDraft, writeComposerDraft } from "./jarvis-composer-draft";
import { JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS } from "./jarvis-chat-policy";

const volatileDrafts = new Map<string, ReviewComposer>();

export function homeDraftSlot(search: Pick<URLSearchParams, "get">): string | null {
  const id = search.get("draft");
  return !search.get("conversation") && search.get("new") === "1" && id && /^[0-9a-f]{24}$/u.test(id)
    ? "new-" + id : null;
}

/** Call on a Home form submission, then router.push the returned URL in this tab. */
export function prepareJarvisHomeDraft(text: string, pasteMode?: ReviewComposer["pasteMode"]): string {
  if (text.length > JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS) throw new RangeError("Vivienne messages can contain up to 2,000 characters.");
  if (text === "") return "/jarvis?new=1#jarvis-chat-composer";
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, "0")).join("");
  const slot = "new-" + id;
  const draft: ReviewComposer = { text, keepLocal: readComposerDraft(null)?.keepLocal ?? false, contextMode: "none",
    ...(pasteMode && { pasteMode }) };
  // Permission follows this navigation in memory. A later reload restores only the reference.
  if (!writeComposerDraft(slot, draft) || pasteMode === "remember-preference") volatileDrafts.set(slot, draft);
  return "/jarvis?new=1&draft=" + id + "#jarvis-chat-composer";
}

export function takeVolatileHomeDraft(slot: string | null): ReviewComposer | undefined {
  if (!slot) return;
  const draft = volatileDrafts.get(slot);
  volatileDrafts.delete(slot);
  return draft;
}
