"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createBlankSocialBrief, cutLength, timingIssue, SCENE_SETTINGS, SOCIAL_PLATFORMS, TIMES_OF_DAY, type SocialBrief, type SocialPlatform } from "@/lib/codexforge/social-studio/social-studio";
import type { DesignCopy } from "@/lib/codexforge/creative-director/social-copy";
import { CutPreview } from "./CutPreview";
import { suggestTimings } from "@/lib/codexforge/social-studio/cut-preview";
import { MAX_POST_LENGTH } from "@/lib/codexforge/social-clips/social-clips";
import { platformLabel, StudioRequestError } from "./studio-client";
import styles from "./SocialStudio.module.css";

export type BriefSection = "post" | "character" | "scene" | "video";

function localTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function BriefEditor({ initial, firstSection, clipId, reviewStarted, scheduled, designCopy, onSave, onCancel, onReload }: {
  designCopy?: DesignCopy | null;
  initial?: SocialBrief; firstSection: BriefSection; clipId?: string;
  reviewStarted?: boolean; scheduled?: boolean;
  onSave: (brief: SocialBrief, key: string) => Promise<void>;
  onCancel: () => void; onReload?: () => void;
}) {
  const [brief, setBrief] = useState(() => initial ?? createBlankSocialBrief());
  const [section, setSection] = useState(firstSection);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [included, setIncluded] = useState(false);
  const titleField = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const attempt = useRef({ payload: "", key: "" });
  const dirty = JSON.stringify(brief) !== JSON.stringify(initial ?? createBlankSocialBrief());
  const changedDesign = initial ? (["character","scene","video"] as const).filter(part => JSON.stringify(initial[part]) !== JSON.stringify(brief[part])) : [];
  const suggested = section==="video" ? suggestTimings(brief.video) : null;
  const reopened: string[] = changedDesign.filter(part => part !== "video").map(part => part === "scene" ? "the scene and lighting" : "the character");
  if (changedDesign.length) reopened.push("the test shot");

  useEffect(() => { titleField.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function updateCharacter(key: keyof SocialBrief["character"], value: string) {
    setBrief(b => ({ ...b, character: { ...b.character, [key]: value } }));
  }
  function updateVideo(patch: Partial<SocialBrief["video"]>) {
    setBrief(b => ({ ...b, video: { ...b.video, ...patch } }));
  }
  function updateScene(patch: Partial<SocialBrief["scene"]>) {
    setBrief(b => ({ ...b, scene: { ...b.scene, ...patch } }));
  }
  function updatePost(patch: Partial<SocialBrief["post"]>) {
    setBrief(b => ({ ...b, post: { ...b.post, ...patch } }));
  }
  function changeShot(index: number, patch: Partial<SocialBrief["video"]["shots"][number]>) {
    updateVideo({ shots: brief.video.shots.map((shot, i) => i === index ? { ...shot, ...patch } : shot) });
  }
  function toggleDesign() {
    if (!initial || !designCopy) return;
    const previous = included ? designCopy : initial;
    if ((["character","scene","video"] as const).some(k => JSON.stringify(brief[k]) !== JSON.stringify(previous[k])) &&
      !window.confirm("Replace your character, scene and video edits? Your title and post will stay as they are.")) return;
    const {character,scene,video} = included ? initial : designCopy;
    setBrief({...brief,character,scene,video});
    setIncluded(!included);
    setSection(included ? "post" : "character");
    setError("");
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    if (!brief.title.trim()) { setError("Give your brief a title so you can find it again."); titleField.current?.focus(); return; }
    const issue = timingIssue(brief.video);
    if (issue) { setSection("video"); setError(issue); return; }
    const normalized = { ...brief, video: { ...brief.video,
      beats: brief.video.beats.filter(line => line.trim()), captions: brief.video.captions.filter(line => line.trim()),
    } };
    if ([normalized.video.beats, normalized.video.captions].some(lines => lines.length > 20 || lines.some(line => line.length > 280))) {
      setSection("video"); setError("Use up to 20 beats and 20 captions, with up to 280 characters on each line."); return;
    }
    if (normalized.video.shots.some(shot => !shot.description.trim() || !Number.isFinite(shot.durationSeconds) || shot.durationSeconds <= 0 || shot.durationSeconds > 120)) {
      setSection("video"); setError("Give each shot a description and a length between 0.1 and 120 seconds, or remove the shot."); return;
    }
    const payload = JSON.stringify(normalized);
    if (designCopy && new TextEncoder().encode(JSON.stringify({requestKey:"0".repeat(32),brief:normalized})).length > 32768) {
      setError("This draft is too large to save. Shorten it to fit 32 KB."); return;
    }
    if (attempt.current.payload !== payload) attempt.current = { payload, key: crypto.randomUUID().replaceAll("-", "") };
    pending.current = true; setBusy(true); setError(""); setConflict(false);
    try { await onSave(normalized, attempt.current.key); }
    catch (e) {
      setError(e instanceof Error ? e.message : "The brief couldn’t be saved.");
      setConflict(e instanceof StudioRequestError && e.status === 409);
    } finally { pending.current = false; setBusy(false); }
  }

  return (
    <form className={styles.editor} onSubmit={save} aria-label="Creative brief">
      <fieldset disabled={busy} className={styles.stack}>
        {designCopy && <div className={styles.stack}>
          <div className={styles.row}>
            <button type="button" className={included ? styles.secondary : styles.primary} onClick={toggleDesign}>
              {included ? "Return to post only" : "Include production plan"}
            </button>
            <span>{designCopy.character.name} · {designCopy.video.shots.length} shots · {cutLength(designCopy.video.shots)/1000} s · {designCopy.video.captions.length} timed captions</span>
          </div>
          {included && <p role="status">Plan added. Confirm the wardrobe, setting and time of day in this brief. Review the character, scene and test shot separately after saving.</p>}
        </div>}
        <label className={styles.field}>Title
          <input ref={titleField} required maxLength={120} value={brief.title} onChange={e => setBrief({ ...brief, title: e.target.value })} />
        </label>
        <div className={styles.segments} role="group" aria-label="Brief sections">
          {(["post", "character", "scene", "video"] as const).map(part =>
            <button type="button" className={styles.segment} key={part} aria-pressed={section === part} onClick={() => setSection(part)}>
              {{ post: "Post", character: "Character", scene: "Scene", video: "Video" }[part]}
            </button>)}
        </div>
        {section === "post" && <div className={styles.stack} aria-label="Post details">
          {clipId ? <LocalAnchor className={styles.textLink} href={"/clips/" + clipId + "#post-draft"}>Edit post text in Saved Clips</LocalAnchor> :
            <label className={styles.field}>Post text
              <textarea rows={5} maxLength={MAX_POST_LENGTH} value={brief.post.copy} onChange={e => updatePost({ copy: e.target.value })} />
            </label>}
          <div className={styles.columns}>
            <label className={styles.field}>Platform
              <select value={brief.post.platform} onChange={e => updatePost({ platform: e.target.value as SocialPlatform })}>
                {SOCIAL_PLATFORMS.map(p => <option key={p} value={p}>{platformLabel(p)}</option>)}
              </select>
            </label>
            <label className={styles.field}>Planned time (local)
              <input type="datetime-local" value={localTime(brief.post.plannedAt)} onChange={e => {
                const value = e.target.value && new Date(e.target.value);
                updatePost({ plannedAt: value && Number.isFinite(value.getTime()) ? value.toISOString() : null });
              }} />
            </label>
          </div>
        </div>}
        {section === "character" && <div className={styles.stack} aria-label="Character details">
          <label className={styles.field}>Character name<input maxLength={100} value={brief.character.name} onChange={e => updateCharacter("name", e.target.value)} /></label>
          <label className={styles.field}>Appearance
            <small>Describe the face, skin, hair and details that should stay consistent across shots.</small>
            <textarea rows={3} maxLength={800} value={brief.character.appearance} onChange={e => updateCharacter("appearance", e.target.value)} />
          </label>
          <label className={styles.field}>Wardrobe<textarea rows={2} maxLength={500} value={brief.character.wardrobe} onChange={e => updateCharacter("wardrobe", e.target.value)} /></label>
          <label className={styles.field}>Action<textarea rows={2} maxLength={800} value={brief.character.action} onChange={e => updateCharacter("action", e.target.value)} /></label>
        </div>}
        {section === "video" && <div className={styles.stack} aria-label="Video details">
          <label className={styles.field}>Script<textarea rows={4} maxLength={4000} value={brief.video.script} onChange={e => updateVideo({ script: e.target.value })} /></label>
          {brief.video.shots.length>0 && <CutPreview video={brief.video} />}
          {!brief.video.captionTimes && brief.video.captions.some(c=>c.trim()) && <div className={styles.stack}>
            {suggested ? <>
              <p>Space captions by text length across the planned cut. Adjust the times to match speech or action before saving.</p>
              <div><button type="button" className={styles.secondary} onClick={()=>updateVideo({captionTimes:suggested})}>Suggest caption timings</button></div>
            </> : <p>To suggest times, add your shots and up to 20 non-empty caption lines. Allow at least half a second per line.</p>}
          </div>}
          <details open={brief.video.captionTimes ? true : undefined}>
            <summary className={styles.summary}>Story beats and captions</summary>
            <div className={styles.stack}>
              {(["beats", "captions"] as const).filter(key => key !== "captions" || !brief.video.captionTimes).map(key =>
                <label className={styles.field} key={key}>{key === "beats" ? "Story beats" : "On-screen captions"} (one per line)
                  <textarea rows={3} value={brief.video[key].join("\n")} onChange={e => updateVideo({ [key]: e.target.value.split("\n") })} />
              </label>)}
              {brief.video.captionTimes?.map((cue,i)=><div key={i} className={styles.shot}>
                <label className={styles.field}>Caption {i+1}
                  <input maxLength={280} value={brief.video.captions[i]} onChange={e=>updateVideo({captions:brief.video.captions.map((line,j)=>i===j?e.target.value:line)})}/>
                </label>
                <div className={styles.columns}>
                  {(["startMs","endMs"] as const).map(key=><label key={key} className={styles.field}>
                    Caption {i+1} {key==="startMs"?"start":"end"} (seconds)
                    <input type="number" required min={0} step="0.001" value={Number.isFinite(cue[key])?cue[key]/1000:""} onChange={e=>{
                      const value=Math.round(e.target.valueAsNumber*1000);
                      updateVideo({captionTimes:brief.video.captionTimes?.map((t,j)=>i===j?{...t,[key]:value}:t)});
                    }}/>
                  </label>)}
                </div>
              </div>)}
              {brief.video.captionTimes && <button type="button" className={styles.secondary} onClick={()=>{
                if(!window.confirm("Remove timing from all captions and keep their text?"))return;
                const video={...brief.video};
                delete video.captionTimes;
                setBrief({...brief,video});
              }}>Keep text without timing</button>}
            </div>
          </details>
          <h3>Shot list</h3>
          {brief.video.shots.map((shot, i) => <div key={i} className={styles.shot}>
            <label className={styles.field}>Shot {i + 1} description
              <textarea rows={2} maxLength={500} value={shot.description} onChange={e => changeShot(i, { description: e.target.value })} />
            </label>
            <div className={styles.row}>
              <label className={styles.field}>Shot {i + 1} length (seconds)
                <input type="number" step="any" min="0.1" max="120" value={shot.durationSeconds || ""} onChange={e => changeShot(i, { durationSeconds: Number(e.target.value) })} />
              </label>
              <button type="button" className={styles.secondary} onClick={() => updateVideo({ shots: brief.video.shots.filter((_, index) => i !== index) })}>Remove shot {i + 1}</button>
            </div>
          </div>)}
          {brief.video.shots.length < 20 && <div><button type="button" className={styles.secondary} onClick={() => updateVideo({ shots: [...brief.video.shots, { description: "", durationSeconds: 3 }] })}>Add shot</button></div>}
        </div>}
        {section === "scene" && <div className={styles.stack} aria-label="Scene and lighting details">
          <div className={styles.columns}>
            <label className={styles.field}>Setting
              <select value={brief.scene.setting} onChange={e => updateScene({ setting: e.target.value as SocialBrief["scene"]["setting"] })}>
                {SCENE_SETTINGS.map(value => <option key={value} value={value}>{value === "unspecified" ? "Choose later" : value[0].toUpperCase() + value.slice(1)}</option>)}
              </select>
            </label>
            <label className={styles.field}>Time of day
              <select value={brief.scene.timeOfDay} onChange={e => updateScene({ timeOfDay: e.target.value as SocialBrief["scene"]["timeOfDay"] })}>
                {TIMES_OF_DAY.map(value => <option key={value} value={value}>{value === "unspecified" ? "Choose later" : value[0].toUpperCase() + value.slice(1)}</option>)}
              </select>
            </label>
          </div>
          <label className={styles.field}>Scene description<textarea rows={3} maxLength={800} value={brief.scene.description} onChange={e => updateScene({ description: e.target.value })} /></label>
          <label className={styles.field}>Lighting notes<textarea rows={2} maxLength={500} value={brief.scene.lighting} onChange={e => updateScene({ lighting: e.target.value })} /></label>
        </div>}
        {reviewStarted && reopened.length > 0 && <p role="status">Saving this design reopens review for {new Intl.ListFormat("en").format(reopened)}.</p>}
        {clipId && onReload && initial && (changedDesign.length > 0 || initial.title !== brief.title) &&
          <p className={styles.note}>Saving this change will unlink the finished clip from this brief. You can still open the original in Saved Clips.</p>}
        {scheduled && dirty && <p className={styles.note}>Saving an edit clears the confirmed schedule. Review the planned time and confirm it again.</p>}
        <div className={styles.actions}>
          <button className={styles.primary} type="submit">{busy ? "Saving…" : "Save brief"}</button>
          <button className={styles.secondary} type="button" onClick={() => {
            if (!dirty || window.confirm("Discard your unsaved edits?")) onCancel();
          }}>Cancel</button>
        </div>
      </fieldset>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {conflict && onReload && <button type="button" className={styles.secondary} onClick={() => {
        if (window.confirm("Replace your unsaved edits with the latest saved brief?")) onReload();
      }}>Reload saved version</button>}
    </form>
  );
}
