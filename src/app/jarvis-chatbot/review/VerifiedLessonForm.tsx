"use client";

import Link from "@/LocalLink";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { VerifiedLessonInput } from "@/lib/codexforge/brain/learning/verified-lesson";
import styles from "./ExpertReview.module.css";

const MAX_FIELD_LENGTH = 480;
const SAVE_FAILURE = "The lesson could not be saved. Your entries are still here.";

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function VerifiedLessonForm({ profileId, reviewId }: { profileId: string; reviewId: string }) {
  const fieldId = useId();
  const activeRequest = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<"new" | "replayed" | null>(null);
  const [error, setError] = useState("");

  useEffect(() => () => activeRequest.current?.abort(), []);

  async function saveLesson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeRequest.current || saved) return;

    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const decision = text("decision");
    const evidence = text("evidence");
    const worked = text("worked");
    const failed = text("failed");
    if (!decision || !evidence || (!worked && !failed)) {
      setError("Enter a decision, a check reference, and at least one outcome.");
      return;
    }
    if ([decision, evidence, worked, failed].some((value) => value.length > MAX_FIELD_LENGTH || /[\r\n]/u.test(value))) {
      setError("Use one line of up to 480 characters in each field.");
      return;
    }
    const input: VerifiedLessonInput = {
      profileId,
      reviewId,
      decision,
      evidence,
      ...(worked ? { worked } : {}),
      ...(failed ? { failed } : {}),
    };
    const controller = new AbortController();
    activeRequest.current = controller;
    setSaving(true);
    setError("");

    try {
      const response = await fetch("/api/codexforge/brain/learning/verified-lesson", {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      const payload = asObject(await response.json().catch(() => null));
      if (controller.signal.aborted) return;

      const result = asObject(payload?.result);
      if ((response.status === 201 || response.status === 200) && payload?.ok === true &&
        typeof result?.lessonId === "string" && result.lessonId.length > 0 &&
        typeof result?.replayed === "boolean") {
        setSaved(result.replayed ? "replayed" : "new");
      } else {
        const message = asObject(payload?.error)?.message;
        setError(!response.ok && payload?.ok === false && typeof message === "string" && message.trim()
          ? message
          : SAVE_FAILURE);
      }
    } catch {
      if (!controller.signal.aborted) setError(SAVE_FAILURE);
    } finally {
      activeRequest.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <details className={styles.lesson}>
      <summary>Save a verified lesson</summary>
      {saved ? (
        <div className={styles.fields}>
          <p role="status" className={styles.status}>
            {saved === "new" ? "Lesson saved to Brain." : "This lesson is already saved in Brain."}
          </p>
          <Link href="/brain" className={styles.link} prefetch={false}>Open Brain</Link>
        </div>
      ) : (
        <form onSubmit={saveLesson} className={styles.fields} aria-describedby={`${fieldId}-help`} aria-busy={saving}>
          <p className={styles.help} id={`${fieldId}-help`}>
            Use one line of up to 480 characters per field. Enter at least one outcome you checked.
          </p>
          <div className={styles.field}>
            <label htmlFor={`${fieldId}-decision`}>Decision or correction</label>
            <textarea id={`${fieldId}-decision`} name="decision" rows={2} maxLength={MAX_FIELD_LENGTH} required disabled={saving} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${fieldId}-evidence`}>Check reference</label>
            <input id={`${fieldId}-evidence`} name="evidence" maxLength={MAX_FIELD_LENGTH} required disabled={saving} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${fieldId}-worked`}>What worked</label>
            <textarea id={`${fieldId}-worked`} name="worked" rows={2} maxLength={MAX_FIELD_LENGTH} disabled={saving} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${fieldId}-failed`}>What failed</label>
            <textarea id={`${fieldId}-failed`} name="failed" rows={2} maxLength={MAX_FIELD_LENGTH} disabled={saving} />
          </div>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button className={styles.primary} type="submit" disabled={saving}>
            {saving ? "Saving lesson…" : "Save verified lesson"}
          </button>
        </form>
      )}
    </details>
  );
}
