"use client";

import { useLayoutEffect, useRef, type ChangeEvent, type ClipboardEvent } from "react";
import { pastedProjectPreference } from "../../brain/learning/project-preference";
import type { JarvisChatPasteMode } from "../jarvis-chat-types";
import styles from "./JarvisChatPanel.module.css";

type Edit = (text: string, pasteMode?: JarvisChatPasteMode) => void;

// Use the browser's edit events, never read the clipboard. A mixed draft stays
// a reference until cleared, completely retyped, or deliberately adopted.
export function usePasteAwareInput(value: string, mode: JarvisChatPasteMode | undefined, edit: Edit, draftKey?: string | null) {
  const pendingPaste = useRef<{ afterTypedPrefix: boolean } | null>(null);
  const typedTail = useRef(0);
  const sawPaste = useRef(false);

  useLayoutEffect(() => {
    pendingPaste.current = null;
    typedTail.current = 0;
    sawPaste.current = false;
  }, [draftKey]);

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    sawPaste.current = true;
    typedTail.current = 0;
    const paste = { afterTypedPrefix: !mode && event.currentTarget.selectionStart === value.length };
    pendingPaste.current = paste;
    // Replacing selected text with identical text can fire paste without change.
    if (value) edit(value, "reference");
    setTimeout(() => {
      if (pendingPaste.current === paste) pendingPaste.current = null;
    }, 0);
  }

  function onChange(event: ChangeEvent<HTMLTextAreaElement>) {
    const text = event.currentTarget.value;
    const { inputType, data } = event.nativeEvent as InputEvent;
    const paste = pendingPaste.current;
    pendingPaste.current = null;
    const pasted = paste !== null || inputType === "insertFromPaste" || inputType === "insertFromPasteAsQuotation" ||
      inputType === "insertFromDrop";
    const history = inputType === "historyUndo" || inputType === "historyRedo";
    const typed = !pasted && inputType === "insertText" && typeof data === "string";
    if (mode || pasted) sawPaste.current = true;
    typedTail.current = mode && typed && text === value + data ? typedTail.current + data.length : 0;
    if (!text.trim() || (typed && data === text) || (!mode && !pasted && !(history && sawPaste.current))) {
      edit(text);
      return;
    }

    const preference = pastedProjectPreference(text);
    // An instruction copied along with the statement cannot authorize itself.
    const askedBefore = preference?.prefix && paste?.afterTypedPrefix && value.trim() === preference.prefix;
    const askedAfter = preference?.suffix && text.endsWith(preference.suffix) && typedTail.current >= preference.suffix.length;
    edit(text, askedBefore || askedAfter ? "remember-preference" : "reference");
  }

  return { onPaste, onChange };
}

export function PastedPreference({ text, mode, disabled, onChange }: {
  text: string;
  mode?: JarvisChatPasteMode;
  disabled: boolean;
  onChange: (mode: JarvisChatPasteMode) => void;
}) {
  if (!mode || !pastedProjectPreference(text)) return null;
  return (
    <label className={styles.localChoiceLabel}>
      <input type="checkbox" disabled={disabled} checked={mode === "remember-preference"}
        onChange={event => onChange(event.target.checked ? "remember-preference" : "reference")} />
      Remember this pasted text as my project preference
    </label>
  );
}
