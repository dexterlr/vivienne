"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { linkedSource } from "./linked-source";
import { readDuration, sampleFrames } from "./frames";
import { Vision } from "../workbench/Vision";
import { measuredCuts } from "../workbench/realism";
import { clipIdPattern, createPlan, handoff, readPlan, savePlan, secondsLabel, shotLimit, storageKey, suggestions, type Plan, type Shot, type Source } from "./shot-plan";
import s from "./Director.module.css";

type Props = { clipId: string; sha256?: string; onSeek: (seconds: number) => void };

export default function Director(props: Props) {
  if (!clipIdPattern.test(props.clipId)) return <p role="status">Select a saved clip to open its shot plan.</p>;
  return <ClipDirector key={props.clipId} {...props} />;
}

function ClipDirector({ clipId, sha256, onSeek }: Props) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [backup, setBackup] = useState<Plan | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [sourceNote, setSourceNote] = useState("");
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const baseline = useRef<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [frames, setFrames] = useState<Record<number, string>>({});
  const frameCache = useRef(new Map<number, string>());
  const [frameStatus, setFrameStatus] = useState("");
  const [frameRetry, setFrameRetry] = useState(0);
  const [frameFailed, setFrameFailed] = useState(false);
  const marks = plan?.shots.map(shot => shot.atMs).join(",");

  useEffect(() => {
    const controller = new AbortController();
    async function open() {
      const [video, linked] = await Promise.allSettled([
        readDuration(clipId, controller.signal),
        linkedSource(clipId, AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])),
      ]);
      if (controller.signal.aborted) return;
      if (video.status !== "fulfilled") {
        try { setBackup(readPlan(localStorage.getItem(storageKey(clipId)) ?? "", clipId)); } catch { setBackup(null); }
        throw Error("Couldn’t read this saved video. Check that it plays in the clip player.");
      }
      const current = linked.status === "fulfilled" ? linked.value : null;
      const fresh = createPlan(clipId, video.value, "", current);
      if (sha256 && measuredCuts.has(sha256) && video.value === 10000) {
        const marks = [0,1500,3250,6500];
        const beats = ["Details and reflections","Establish the subject","Hand movement and grip","Hold the final reaction"];
        fresh.shots = marks.map((atMs,i) => ({ atMs, beat:beats[i], ...suggestions("", beats[i],i,4,current) }));
        fresh.timing = "Four shots from the measured cuts in this export.";
      }
      setSource(current);
      setSourceNote(linked.status === "rejected" ? "The production brief is unavailable. You can still plan from the clip." : "");
      let opened = fresh;
      try {
        const raw = localStorage.getItem(storageKey(clipId));
        baseline.current = raw;
        if (raw !== null) {
          const restored = readPlan(raw, clipId, video.value);
          if (restored) { opened = restored; setNotice("Loaded your saved shot plan."); }
          else setNotice("The saved plan is incompatible with this clip. Save the new plan to replace it.");
        }
      } catch { setNotice("Browser storage is unavailable. Download your plan to keep it."); }
      setPlan(opened);
      setProblem("");
    }
    void open().catch(e => { if (!controller.signal.aborted) setProblem(e.message); });
    return () => controller.abort();
  }, [clipId, retry, sha256]);

  useEffect(() => {
    if (marks === undefined) return;
    const times = marks.split(",").map(Number);
    const controller = new AbortController();
    async function load() {
      const cache = frameCache.current;
      for (const ms of cache.keys()) if (!times.includes(ms)) cache.delete(ms);
      setFrames(Object.fromEntries(cache));
      setFrameFailed(false);
      const missing = times.filter(ms => !cache.has(ms));
      if (!missing.length) { setFrameStatus(""); return; }
      setFrameStatus("Reading frames from the saved clip…");
      try {
        await sampleFrames(clipId, missing, controller.signal, (ms, url) => {
          if (!controller.signal.aborted) {
            cache.set(ms, url);
            setFrames(current => ({ ...current, [ms]: url }));
          }
        });
        if (!controller.signal.aborted) setFrameStatus("");
      } catch {
        if (!controller.signal.aborted) {
          setFrameStatus("Some frames couldn’t be read. You can still seek to each mark.");
          setFrameFailed(true);
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [clipId, marks, frameRetry]);

  function edit(next: Plan) { setPlan(next); setDirty(true); setNotice(""); }
  function save() {
    if (!plan) return;
    try { baseline.current = savePlan(localStorage, plan, baseline.current); setDirty(false); setNotice("Shot plan saved in this browser."); }
    catch (e) { setNotice(e instanceof Error && e.message.includes("saved plan changed") ? e.message : "Couldn’t save in this browser. Download the handoff to keep your edits."); }
  }
  function recall() {
    if (!plan) return;
    try {
      const raw = localStorage.getItem(storageKey(clipId));
      const saved = raw && readPlan(raw, clipId, plan.durationMs);
      if (!saved) { setNotice("There is no compatible saved plan for this clip."); return; }
      baseline.current = raw; setPlan(saved); setDirty(false); setNotice("Loaded your saved shot plan.");
    } catch { setNotice("Browser storage is unavailable."); }
  }
  function download() {
    const draft = plan ?? backup;
    if (!draft) return;
    try {
      const url = URL.createObjectURL(new Blob([handoff(draft)], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url; link.download = "director-" + clipId.slice(0, 12) + ".txt";
      try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
    } catch { setNotice("The handoff download could not start."); }
  }
  function changeShot(index: number, changes: Partial<Shot>) {
    if (plan) edit({ ...plan, ...(changes.atMs !== undefined && { timing: "Editor-adjusted shot marks." }),
      shots: plan.shots.map((shot, i) => i === index ? { ...shot, ...changes } : shot) });
  }
  function insertAfter(index: number) {
    if (!plan) return;
    const left = plan.shots[index].atMs, right = plan.shots[index+1]?.atMs ?? plan.durationMs;
    if (right - left < 2 || plan.shots.length >= shotLimit) return;
    const shot = { atMs: Math.floor((left + right) / 2), beat: "Additional coverage",
      ...suggestions(plan.intent, "", index + 1, plan.shots.length + 1, matchingSource) };
    edit({ ...plan, timing: "Editor-adjusted shot marks.", shots: [...plan.shots.slice(0, index + 1), shot, ...plan.shots.slice(index + 1)] });
  }
  const matchingSource = source && source.id === plan?.production?.id && source.revision === plan.production.revision ? source : null;

  return <section className={s.panel} aria-label="Film director">
    <header><h2>Film director</h2>{plan && <p>{plan.shots.length} shots · {secondsLabel(plan.durationMs)}{dirty && " · Unsaved edits"}</p>}</header>
    {problem ? <div role="alert">{problem} <button type="button" onClick={() => { setProblem(""); setRetry(n => n+1); }}>Retry clip</button>
      {backup && <button type="button" onClick={download}>Download last saved handoff</button>}</div> :
      !plan ? <p role="status">Opening the saved clip…</p> : <>
      <p>{plan.timing} Select a frame to seek in the clip player.</p>
      {plan.production && <p>Brief · {plan.production.title || "Untitled production"} · revision {plan.production.revision}
        {!matchingSource && " · saved plan source, current revision unavailable"}</p>}
      {sourceNote && <p>{sourceNote}</p>}
      <label>Your direction<textarea maxLength={800} value={plan.intent} placeholder="What should the audience notice or feel?"
        onChange={e => edit({ ...plan, intent: e.target.value })} /></label>
      <div className={s.actions}>
        <button type="button" className={s.primary} onClick={save}>Save shot plan</button>
        <button type="button" onClick={recall}>{dirty ? "Replace edits with saved plan" : "Load saved plan"}</button>
        <button type="button" onClick={download}>Download handoff</button>
      </div>
      <p role="status" className={s.status}>{frameStatus}</p>
      {frameFailed && <button type="button" onClick={() => setFrameRetry(n => n + 1)}>Retry frames</button>}
      <ol className={s.board}>{plan.shots.map((shot, i) => {
        const end = plan.shots[i+1]?.atMs ?? plan.durationMs;
        const advice = suggestions(plan.intent, shot.beat, i, plan.shots.length, matchingSource);
        return <li key={shot.atMs} className={s.card}>
          <button type="button" className={s.frame} aria-label={`Seek to shot ${i+1} at ${secondsLabel(shot.atMs)}`} onClick={() => onSeek(shot.atMs / 1000)}>
            {frames[shot.atMs] ? <Image src={frames[shot.atMs]} alt="" unoptimized width={320} height={180} /> : <span>Frame unavailable</span>}
            <span className={s.time}>Shot {i+1} · {secondsLabel(shot.atMs)}</span>
          </button>
          <div className={s.notes}>
            <label>Shot beat<input maxLength={900} value={shot.beat} onChange={e => changeShot(i, { beat: e.target.value })}/></label>
            {frames[shot.atMs] && <Vision clipId={clipId} capture={() => ({frame:frames[shot.atMs],seconds:shot.atMs/1000})}
              apply={changes => changeShot(i, changes)} />}
            <details><summary>Timing and direction</summary>
              <label>Start in seconds<input type="number" step="0.001" min={((plan.shots[i-1]?.atMs ?? -1)+1)/1000} max={(end-1)/1000}
                defaultValue={shot.atMs / 1000} onBlur={e => {
                  const ms = Math.round(e.currentTarget.valueAsNumber * 1000);
                  if (e.currentTarget.value && e.currentTarget.validity.valid && Number.isSafeInteger(ms) && ms >= 0 && ms > (plan.shots[i-1]?.atMs ?? -1) && ms < end) {
                    if (ms !== shot.atMs) changeShot(i, { atMs: ms });
                  } else { e.currentTarget.value = String(shot.atMs / 1000); setNotice("Choose a time inside this clip and between adjacent shots."); }
                }}/></label>
              {(["camera", "coverage", "continuity"] as const).map(key => <label key={key}>
                {{camera:"Camera movement", coverage:"Coverage", continuity:"Continuity"}[key]}
                <textarea maxLength={900} value={shot[key]} onChange={e => changeShot(i, { [key]: e.target.value })}/>
              </label>)}
              <details><summary>Suggested direction for this shot</summary>
                <p>{advice.camera}</p><p>{advice.coverage}</p><p>{advice.continuity}</p>
                <button type="button" onClick={() => changeShot(i, advice)}>Use these three notes</button>
              </details>
              <div className={s.actions}>
                <button type="button" disabled={plan.shots.length >= shotLimit || end - shot.atMs < 2} onClick={() => insertAfter(i)}>Add shot after</button>
                <button type="button" disabled={plan.shots.length <= 1} onClick={() => edit({ ...plan, timing: "Editor-adjusted shot marks.",
                  shots: plan.shots.filter((_, index) => index !== i) })}>Remove shot</button>
              </div>
            </details>
          </div>
        </li>;
      })}</ol>
    </>}
    <p role="status" className={s.status}>{notice}</p>
  </section>;
}
