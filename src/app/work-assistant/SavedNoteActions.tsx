"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { fetchJarvisChatConversation } from "@/lib/codexforge/jarvis-chat/jarvis-chat-api-client";
import {
  buildWorkNoteActionIdempotencyKey,
  createSavedWorkNoteAction,
  listSavedWorkNoteActions,
  updateSavedWorkNoteAction,
} from "@/lib/codexforge/work-assistant/work-note-action-api-client";
import {
  findSavedWorkNote,
  workNoteSentenceAnchor,
  type WorkNoteAction,
  type WorkNoteActionStatus,
  type WorkNoteSentence,
} from "@/lib/codexforge/work-assistant/work-note-actions";
import styles from "./SavedNoteActions.module.css";

type SavedNote = NonNullable<ReturnType<typeof findSavedWorkNote>>;

type ActionDraft = Readonly<{
  sentence: WorkNoteSentence;
  sourceConversationId: string;
  sourceMessageId: string;
  actionId: string | null;
  expectedRevision: number | null;
  text: string;
  owner: string;
  dueDate: string;
  status: WorkNoteActionStatus;
  idempotencyKey: string;
}>;

function draftFromAction(action: WorkNoteAction, sentence: WorkNoteSentence): ActionDraft {
  return {
    sentence,
    sourceConversationId: action.source.conversationId,
    sourceMessageId: action.source.messageId,
    actionId: action.actionId,
    expectedRevision: action.revision,
    text: action.text,
    owner: action.owner ?? "",
    dueDate: action.dueDate ?? "",
    status: action.status,
    idempotencyKey: buildWorkNoteActionIdempotencyKey(),
  };
}

export function SavedNoteActions({ conversationId }: { conversationId: string }) {
  const activeConversation = useRef(conversationId);
  activeConversation.current = conversationId;
  const [note, setNote] = useState<SavedNote | null>(null);
  const [actions, setActions] = useState<readonly WorkNoteAction[]>([]);
  const [draft, setDraft] = useState<ActionDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [loadRevision, setLoadRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setNote(null);
    setActions([]);
    setDraft(null);
    setSaving(false);
    setLoadError("");
    setSaveError("");
    setNotice("");
    fetchJarvisChatConversation(conversationId).then(async (conversation) => {
      if (!current) return;
      const savedNote = findSavedWorkNote(conversation);
      if (!savedNote) {
        setLoading(false);
        return;
      }
      setNote(savedNote);
      try {
        const savedActions = await listSavedWorkNoteActions(conversationId);
        if (!current) return;
        setActions(savedActions);
      } catch {
        if (!current) return;
        setLoadError("Couldn’t open saved-note actions. The note and conversation are unchanged.");
      } finally {
        if (current) setLoading(false);
      }
    }).catch(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [conversationId, loadRevision]);

  function matchingAction(sentence: WorkNoteSentence): WorkNoteAction | undefined {
    return actions.find((action) => note && action.source.messageId === note.messageId &&
      action.source.sentenceId === sentence.sentenceId);
  }

  function openSentence(sentence: WorkNoteSentence) {
    if (saving) return;
    const existing = matchingAction(sentence);
    setDraft(existing ? draftFromAction(existing, sentence) : {
      sentence,
      sourceConversationId: conversationId,
      sourceMessageId: note?.messageId ?? "",
      actionId: null,
      expectedRevision: null,
      text: sentence.text,
      owner: "",
      dueDate: "",
      status: "open",
      idempotencyKey: buildWorkNoteActionIdempotencyKey(),
    });
    setSaveError("");
    setNotice(existing ? "Opened the saved action for this sentence." : "Sentence selected. Review the action before saving.");
    globalThis.requestAnimationFrame(() => {
      document.getElementById("work-note-action-text")?.focus();
    });
  }

  function editAction(action: WorkNoteAction) {
    if (saving) return;
    const sentence = note?.sentences.find((entry) => entry.sentenceId === action.source.sentenceId);
    if (!sentence) return;
    setDraft(draftFromAction(action, sentence));
    setSaveError("");
    setNotice("Opened the saved action.");
    globalThis.requestAnimationFrame(() => {
      document.getElementById("work-note-action-text")?.focus();
    });
  }

  function changeDraft(change: Partial<Pick<ActionDraft, "text" | "owner" | "dueDate" | "status">>) {
    setDraft((current) => current ? { ...current, ...change } : current);
    setSaveError("");
    setNotice("");
  }

  async function saveAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !note || saving || !draft.text.trim()) return;
    if (draft.sourceConversationId !== conversationId || draft.sourceMessageId !== note.messageId) {
      setDraft(null);
      setSaveError("");
      setNotice("That draft belonged to a different saved note. Select a sentence from the note now open.");
      return;
    }
    const requestedConversationId = conversationId;
    const requestedMessageId = note.messageId;
    setSaving(true);
    setSaveError("");
    setNotice("");
    try {
      const result = draft.actionId && draft.expectedRevision
        ? await updateSavedWorkNoteAction(draft.actionId, {
            text: draft.text,
            owner: draft.owner.trim() || null,
            dueDate: draft.dueDate || null,
            status: draft.status,
            expectedRevision: draft.expectedRevision,
          }, draft.idempotencyKey)
        : await createSavedWorkNoteAction({
            source: {
              conversationId,
              turnId: note.turnId,
              messageId: note.messageId,
              messageTextDigest: note.messageTextDigest,
              sentenceOrdinal: draft.sentence.ordinal,
            },
            text: draft.text,
            owner: draft.owner.trim() || null,
            dueDate: draft.dueDate || null,
          }, draft.idempotencyKey);
      if (activeConversation.current !== requestedConversationId || requestedMessageId !== draft.sourceMessageId) return;
      setActions((earlier) => [result.action, ...earlier.filter((action) => action.actionId !== result.action.actionId)]);
      setDraft(draftFromAction(result.action, draft.sentence));
      setNotice(result.replayed ? "The original save was confirmed. No duplicate action was created." : "Action saved locally.");
    } catch (error) {
      if (activeConversation.current !== requestedConversationId) return;
      const conflict = error && typeof error === "object" && "code" in error && error.code === "source_action_exists";
      if (conflict) {
        try {
          const refreshed = await listSavedWorkNoteActions(conversationId);
          if (activeConversation.current !== requestedConversationId) return;
          setActions(refreshed);
          const existing = refreshed.find((action) => action.source.messageId === note.messageId &&
            action.source.sentenceId === draft.sentence.sentenceId);
          if (existing) {
            setDraft(draftFromAction(existing, draft.sentence));
            setNotice("This sentence already had an action, so the existing action was reopened.");
            return;
          }
        } catch { /* Keep the original bounded error below. */ }
      }
      setSaveError("Couldn’t confirm the action save. Your edits are still here; choose Save again to retry the same action.");
    } finally {
      if (activeConversation.current === requestedConversationId) setSaving(false);
    }
  }

  if (loading) return null;
  if (loadError) {
    return (
      <section className={styles.panel} aria-labelledby="saved-note-actions-title">
        <h2 id="saved-note-actions-title">Actions from this note</h2>
        <p className={styles.error} role="alert">{loadError}</p>
        <button className={styles.secondaryButton} type="button" onClick={() => setLoadRevision((value) => value + 1)}>Try again</button>
      </section>
    );
  }
  if (!note) return null;

  return (
    <section className={styles.panel} aria-labelledby="saved-note-actions-title">
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>Saved note</p>
          <h2 id="saved-note-actions-title">Turn a sentence into an action</h2>
        </div>
        <p>Select one sentence. Its action stays local and keeps a link to this exact saved note.</p>
      </header>

      <div className={styles.layout}>
        <div>
          <h3 className={styles.subheading}>Choose a source sentence</h3>
          <div className={styles.sentences} role="group" aria-label="Sentences in this saved note">
            {note.sentences.map((sentence) => {
              const existing = matchingAction(sentence);
              const selected = draft?.sentence.sentenceId === sentence.sentenceId;
              return (
                <button
                  id={workNoteSentenceAnchor(sentence.ordinal)}
                  key={sentence.sentenceId}
                  type="button"
                  className={styles.sentence}
                  aria-pressed={selected}
                  disabled={saving}
                  onClick={() => openSentence(sentence)}
                >
                  <span>{sentence.text}</span>
                  <small>{existing ? "Action saved — open it" : "Select sentence"}</small>
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.editorColumn}>
          {draft ? (
            <form className={styles.actionForm} onSubmit={saveAction} aria-label={draft.actionId ? "Edit local action" : "Create local action"}>
              <div className={styles.formHeading}>
                <h3>{draft.actionId ? "Edit action" : "New action"}</h3>
                <span className={styles.localBadge}>Local only</span>
              </div>
              <label htmlFor="work-note-action-text">Action</label>
              <textarea
                id="work-note-action-text"
                rows={3}
                maxLength={500}
                required
                value={draft.text}
                disabled={saving}
                onChange={(event) => changeDraft({ text: event.target.value })}
              />
              <div className={styles.optionalFields}>
                <label>
                  <span>Owner <small>Optional</small></span>
                  <input
                    type="text"
                    maxLength={100}
                    autoComplete="off"
                    value={draft.owner}
                    disabled={saving}
                    onChange={(event) => changeDraft({ owner: event.target.value })}
                  />
                </label>
                <label>
                  <span>Due date <small>Optional</small></span>
                  <input
                    type="date"
                    value={draft.dueDate}
                    disabled={saving}
                    onChange={(event) => changeDraft({ dueDate: event.target.value })}
                  />
                </label>
              </div>
              {draft.actionId && (
                <label className={styles.completeToggle}>
                  <input
                    type="checkbox"
                    checked={draft.status === "done"}
                    disabled={saving}
                    onChange={(event) => changeDraft({ status: event.target.checked ? "done" : "open" })}
                  />
                  Completed
                </label>
              )}
              {saveError && <p className={styles.error} role="alert">{saveError}</p>}
              <div className={styles.formActions}>
                <button type="button" className={styles.secondaryButton} disabled={saving} onClick={() => { setDraft(null); setSaveError(""); setNotice(""); }}>Cancel</button>
                <button type="submit" className={styles.primaryButton} disabled={saving || !draft.text.trim()}>
                  {saving ? "Saving…" : draft.actionId ? "Save changes" : "Save action"}
                </button>
              </div>
            </form>
          ) : (
            <div className={styles.emptyEditor}>
              <h3>Choose one sentence</h3>
              <p>You can edit the action text before saving. Owner and due date can stay empty.</p>
            </div>
          )}
          <p className={styles.notice} role="status" aria-live="polite">{notice}</p>
        </div>
      </div>

      {actions.length > 0 && (
        <div className={styles.savedActions}>
          <h3>Saved actions</h3>
          <ul>
            {actions.map((action) => (
              <li key={action.actionId}>
                <div>
                  <strong className={action.status === "done" ? styles.done : undefined}>{action.text}</strong>
                  <p>
                    {action.owner ? `Owner: ${action.owner}` : "No owner"}
                    <span aria-hidden="true"> · </span>
                    {action.dueDate ? `Due ${action.dueDate}` : "No due date"}
                  </p>
                </div>
                <div className={styles.savedActionLinks}>
                  <LocalAnchor href={`/work-assistant?conversation=${encodeURIComponent(action.source.conversationId)}#${workNoteSentenceAnchor(action.source.sentenceOrdinal)}`}>
                    Source sentence
                  </LocalAnchor>
                  <button type="button" disabled={saving} onClick={() => editAction(action)}>Edit</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
