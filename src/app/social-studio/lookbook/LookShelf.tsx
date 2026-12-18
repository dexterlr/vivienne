"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { LibraryKind, LibraryVersion } from "@/lib/codexforge/social-library/types";
import { libraryHref } from "../studio-client";
import { fields, maxNote, newLook, planningText, prefix, readLooks, saveLook, type Look, type LookDraft } from "./look-store";
import styles from "./lookbook.module.css";

const changed = "vivienne-lookbook-change";
type Clip = { clipId: string; onSeek: (seconds: number) => void };
type Editor = { draft: LookDraft; original?: Look };
const sceneChoices: Record<string, string[]> = {
  timeOfDay: ["Day", "Night", "Dawn", "Dusk"], weather: ["Clear", "Overcast", "Rain", "Fog", "Snow"],
  camera: ["Eye-level medium shot", "Wide establishing shot", "Over the shoulder", "Low-angle close-up"],
};

function Transfer({ draft }: { draft: LookDraft }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const fallback = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (state === "manual") { fallback.current?.focus(); fallback.current?.select(); }
  }, [state]);
  async function copy() {
    try { await navigator.clipboard.writeText(planningText(draft)); setState("copied"); }
    catch { setState("manual"); }
  }
  return <div>
    <button type="button" onClick={copy}>Copy planning notes</button>
    {state === "copied" && <span role="status"> Copied. Paste into another production brief.</span>}
    {state === "manual" && <label>Copy these notes into your production brief
      <textarea readOnly ref={fallback} rows={5} value={planningText(draft)} /></label>}
  </div>;
}

function LookEditor({ edit, clip, done, cancel }: { edit: Editor; clip?: Clip; done: (look: Look) => void; cancel: () => void }) {
  const [draft, setDraft] = useState(edit.draft);
  const [seconds, setSeconds] = useState(clip && draft.cue?.clipId === clip.clipId ? String(draft.cue.seconds) : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  useEffect(() => { nameInput.current?.focus(); }, []);
  const cue = clip && seconds !== "" ? { clipId: clip.clipId, seconds: Number(seconds) } :
    clip && draft.cue?.clipId === clip.clipId ? null : draft.cue;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (guard.current) return;
    guard.current = true; setBusy(true); setError("");
    try {
      if (!navigator.locks) throw new Error("Saving is unavailable in this browser. You can still copy the planning notes.");
      const submit = (event.nativeEvent as SubmitEvent).submitter;
      const separate = submit instanceof HTMLButtonElement && submit.value === "separate";
      const old = separate ? undefined : edit.original;
      const id = old?.id ?? crypto.randomUUID();
      const look = await navigator.locks.request(prefix + id, () => saveLook(localStorage, id, old?.revision ?? 0, { ...draft, cue }));
      window.dispatchEvent(new Event(changed));
      done(look);
    } catch (e) {
      setError(e instanceof Error && e.name === "Error" ? e.message : "Saving failed in this browser. Keep the editor open to retry or copy your planning notes.");
    } finally { guard.current = false; setBusy(false); }
  }
  return <form onSubmit={save}>
    <fieldset disabled={busy}>
      <legend>{edit.original ? "Edit" : "New"} {draft.kind === "character" ? "character look" : "scene variation"}</legend>
      <label>Look name<input ref={nameInput} required maxLength={120} value={draft.title}
        onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
      {draft.source && <p>Based on {draft.source.name} · v{draft.source.version}</p>}
      <div className={styles.fields}>
        {Object.entries(fields[draft.kind]).map(([key, label]) => {
          const choices = draft.kind === "scene" && sceneChoices[key];
          const update = (value: string) => setDraft({ ...draft, notes: { ...draft.notes, [key]: value } });
          return <label key={key}>{label}
            {choices ? <><input list={fieldId + key} maxLength={maxNote} value={draft.notes[key] ?? ""} onChange={e => update(e.target.value)} />
              <datalist id={fieldId + key}>{choices.map(value => <option key={value} value={value} />)}</datalist></> :
              <textarea rows={2} maxLength={maxNote} value={draft.notes[key] ?? ""} onChange={e => update(e.target.value)} />}
          </label>;
        })}
      </div>
      {clip && <label>Reference time in this clip (seconds, optional)
        <input type="number" min="0" step="any" value={seconds} onChange={e => setSeconds(e.target.value)} />
        {draft.cue && draft.cue.clipId !== clip.clipId && <small>Enter a time here to replace the reference to the other clip.</small>}
      </label>}
      <div className={styles.actions}>
        <button type="submit" className={styles.primary}>{busy ? "Saving…" : "Save look"}</button>
        {edit.original && error && <button type="submit" value="separate">Save as separate variation</button>}
        <button type="button" onClick={cancel}>Cancel</button>
      </div>
      {error && <><p role="alert">{error}</p><Transfer draft={{ ...draft, cue }} /></>}
    </fieldset>
  </form>;
}

export function LookDetails({ look, clip }: { look: Look; clip?: Clip }) {
  const cue = look.cue;
  return <>
    {look.source && <LocalAnchor href={libraryHref(look.kind, look.source)}>Source · {look.source.name} · v{look.source.version}</LocalAnchor>}
    <dl className={styles.fields}>{Object.entries(fields[look.kind]).filter(([key]) => look.notes[key]?.trim()).map(([key, title]) =>
      <div key={key}><dt>{title}</dt><dd>{look.notes[key]}</dd></div>)}</dl>
    {cue && clip?.clipId === cue.clipId && <button type="button" onClick={() => clip.onSeek(cue.seconds)}>Jump to reference · {cue.seconds}s</button>}
  </>;
}

export function LookShelf({ kind, entry, clip }: { kind: LibraryKind; entry?: LibraryVersion; clip?: Clip }) {
  const [shelf, setShelf] = useState<ReturnType<typeof readLooks> | "unavailable">();
  const [selectedId, select] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [status, setStatus] = useState("");
  const selection = useRef<HTMLSelectElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!editor && restoreFocus.current) {
      restoreFocus.current = false;
      (selection.current ?? create.current)?.focus();
    }
  }, [editor]);
  useEffect(() => {
    function load() {
      try { setShelf(readLooks(localStorage)); } catch { setShelf("unavailable"); }
    }
    const storage = (e: StorageEvent) => { if (e.key === null || e.key.startsWith(prefix)) load(); };
    load();
    window.addEventListener("storage", storage);
    window.addEventListener(changed, load);
    return () => { window.removeEventListener("storage", storage); window.removeEventListener(changed, load); };
  }, []);
  const items = shelf && shelf !== "unavailable" ? shelf.looks.filter(look => look.kind === kind &&
    (!entry || (look.source?.assetId === entry.assetId && look.source.version === entry.version))) : [];
  const selected = items.find(item => item.id === selectedId) ?? items[0];
  const label = kind === "character" ? "Character looks" : "Scene variations";
  const edit = (draft: LookDraft, original?: Look) => { restoreFocus.current = true; setStatus(""); setEditor({ draft, original }); };
  return <section className={styles.shelf} aria-label={label}>
    <header><h2>{label}</h2><p>{entry ? "Create a variation of this version in your browser and copy its notes into another brief." :
      "Save reusable planning notes in this browser and copy them into another brief."}</p></header>
    {!shelf && <p role="status">Opening saved looks…</p>}
    {shelf === "unavailable" && <p role="alert">This browser’s lookbook storage is unavailable.</p>}
    {shelf && shelf !== "unavailable" && shelf.skipped > 0 && <p>Some saved looks couldn’t be read.</p>}
    {editor ? <LookEditor edit={editor} clip={clip} cancel={() => setEditor(undefined)} done={look => {
      setEditor(undefined); select(look.id); setStatus("Saved “" + look.title + "” in this browser.");
    }} /> : <>
      {selected ? <>
        <label>Saved {label.toLowerCase()}<select ref={selection} value={selected.id} onChange={e => { select(e.target.value); setStatus(""); }}>
          {items.map(item => <option key={item.id} value={item.id}>{item.title}{items.some(other => other.id !== item.id && other.title === item.title) && " · " + item.id.slice(0,8)}</option>)}
        </select></label>
        <LookDetails look={selected} clip={clip} />
        <div className={styles.actions}><button type="button" onClick={() => edit(selected, selected)}>Edit look</button>
          <button type="button" onClick={() => edit({ ...selected, title: selected.title.slice(0, 108) + " · variation" })}>Create variation</button>
          <Transfer key={selected.id + ":" + selected.revision} draft={selected} /></div>
      </> : shelf && shelf !== "unavailable" && <p>{entry ? "No looks saved for this version yet." : "Your first saved look will appear here."}</p>}
      <button ref={create} type="button" className={styles.primary} onClick={() => edit(newLook(kind, entry))}>
        {kind === "character" ? "New character look" : "New scene variation"}
      </button>
    </>}
    {status && <p role="status">{status}</p>}
  </section>;
}
