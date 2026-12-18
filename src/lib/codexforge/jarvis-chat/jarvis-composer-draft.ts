import type { ReviewComposer } from "../chatgpt/review-handoff";
import { containsPrivateAlphaSecretLikeContent } from "../private-alpha/private-alpha-validation";
import { JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS } from "./jarvis-chat-policy";

const prefix = "jarvis.chat.composer.v1.";
const tabMarker = "jarvisChatComposerTab";
let initialized = false;

function tabStorage(): Storage {
  const storage = window.sessionStorage;
  if (!initialized) {
    // A window opened by another tab starts with a copy of its sessionStorage,
    // but has a fresh history entry. Discard only Jarvis's inherited composers.
    if (window.opener && !window.history.state?.[tabMarker]) {
      const keys = Object.keys(storage).filter(key => key.startsWith(prefix));
      for (const key of keys) storage.removeItem(key);
    }
    initialized = true;
  }
  if (window.opener && !window.history.state?.[tabMarker]) {
    window.history.replaceState({ ...window.history.state, [tabMarker]: true }, "");
  }
  return storage;
}

function storageKey(id: string | null) {
  if (id !== null && !/^(?:new-)?[0-9a-f]{24}$/u.test(id)) throw new Error("Invalid composer source.");
  return prefix + (id ?? "new");
}

export function readComposerDraft(id: string | null): ReviewComposer | null {
  try {
    const key = storageKey(id);
    const storage = tabStorage();
    const raw = storage.getItem(key);
    if (!raw) return null;
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      storage.removeItem(key);
      return null;
    }
    if (value && typeof value.text === "string" && value.text.length <= JARVIS_CHAT_MAX_USER_MESSAGE_CHARACTERS &&
      !containsPrivateAlphaSecretLikeContent(value.text) &&
      (value.contextMode === "none" || value.contextMode === "conversation") && typeof value.keepLocal === "boolean") {
      return { text: value.text, contextMode: value.contextMode, keepLocal: value.keepLocal,
        ...(value.pasteMode && { pasteMode: "reference" }) };
    }
    storage.removeItem(key);
  } catch { /* The composer remains usable if this tab cannot read storage. */ }
  return null;
}

export function writeComposerDraft(id: string | null, draft: ReviewComposer | null): boolean {
  try {
    const key = storageKey(id);
    const storage = tabStorage();
    const keepText = !draft || !containsPrivateAlphaSecretLikeContent(draft.text);
    // Restore the paste warning after a refresh. Permission belongs to the visible draft only.
    const saved = draft && { ...draft, text: keepText ? draft.text : "", pasteMode: keepText && draft.pasteMode ? "reference" : undefined };
    if (!saved || (!saved.text && !saved.keepLocal && saved.contextMode === "none")) {
      storage.removeItem(key);
    } else {
      try {
        storage.setItem(key, JSON.stringify(saved));
      } catch {
        // A previous edit in this slot must not reappear after a quota failure.
        storage.removeItem(key);
        return false;
      }
    }
    return keepText;
  } catch { return false; }
}
