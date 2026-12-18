"use client";

import { useEffect, useRef, useState } from "react";
import type { SocialBrief } from "@/lib/codexforge/social-studio/social-studio";
import { cutPreview } from "@/lib/codexforge/social-studio/cut-preview";
import s from "./CutPreview.module.css";
import styles from "./SocialStudio.module.css";

type Video = SocialBrief["video"];
function download(text: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([text], {type:"application/x-subrip;charset=utf-8"}));
  link.href = url;
  link.download = "vivienne-captions.srt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CutPreview({video,clipId}:{video:Video;clipId?:string}) {
  const cut = cutPreview(video);
  if (!cut) return <p>Enter a length between 0.1 and 120 seconds for each shot to preview the cut.</p>;
  return <Timeline key={cut.total} cut={cut} clipId={clipId}/>;
}

function Timeline({cut,clipId}:{cut:NonNullable<ReturnType<typeof cutPreview>>;clipId?:string}) {
  const {total, shots, cues, issue, fast, srt} = cut;
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [watch, setWatch] = useState(false);
  const [warning, setWarning] = useState("");
  const player = useRef<HTMLVideoElement>(null);
  const anchor = useRef(0);
  const index = Math.max(0, shots.findLastIndex(shot => shot.start <= cursor));
  const cue = cues.find(t => cursor >= t.startMs && cursor < t.endMs);
  const linked = clipId && /^[a-f0-9]{64}$/u.test(clipId);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      const next = Math.min(total, Math.round(performance.now() - anchor.current));
      setCursor(next);
      if (next === total) setPlaying(false);
    }, 40);
    return () => window.clearInterval(timer);
  }, [playing, total]);

  function seek(to:number) {
    setPlaying(false);
    setCursor(to);
    if (player.current) {
      player.current.pause();
      player.current.currentTime = to/1000;
    }
  }
  function toggle() {
    if (!playing) {
      const start = cursor === total ? 0 : cursor;
      anchor.current = performance.now() - start;
      setCursor(start);
    }
    setPlaying(!playing);
  }

  return <section aria-label="Cut preview" className={s.cut+" "+styles.stack}>
    <div className={s.head}>
      <h3>{watch ? "Linked clip" : "Storyboard timing"}</h3>
      <span className={s.clock}>{(cursor/1000).toFixed(2)} / {total/1000} s</span>
    </div>
    {watch && linked && <video aria-label="Linked local clip" ref={player} className={styles.player}
      controls playsInline preload="metadata" src={`/api/codexforge/social-clips/${clipId}/video`}
      onLoadedMetadata={e=>{
        const v=e.currentTarget;
        const messages=[];
        if (Math.abs(v.duration-total/1000)>0.1) messages.push(`Clip runs ${v.duration.toFixed(2)} s. Check the planned cut and subtitle end times.`);
        if (v.videoWidth*16!==v.videoHeight*9) messages.push(`Clip is ${v.videoWidth} × ${v.videoHeight}. Check the crop for a 9∶16 post.`);
        setWarning(messages.join(" "));
        v.currentTime=Math.min(v.duration,cursor/1000);
      }}
      onTimeUpdate={e=>setCursor(Math.min(total,Math.floor(e.currentTarget.currentTime*1000)))}
      onError={()=>setWarning("This linked clip could not play. Reload the saved brief and verify the export.")} />}
    {watch && <p role="status">{warning || "Use the player to check the planned captions below the clip."}</p>}
    <div className={s.panel}>
      <strong className={s.shot}>Shot {index+1} of {shots.length}</strong>
      <p>{shots[index].description || "Add a shot description"}</p>
      {!!cues.length && <p className={s.cue}>{cue?.text ?? "—"}</p>}
    </div>
    <div>
      <div className={s.track} aria-hidden="true">{shots.map((shot,i)=>
        <span key={i} className={index===i?s.current:undefined} style={{flexGrow:shot.end-shot.start}}/>)}</div>
      <input aria-label="Cut position" type="range" min={0} max={total} step={1} value={cursor}
        aria-valuetext={`${cursor/1000} seconds, shot ${index+1}`} onChange={e=>seek(e.target.valueAsNumber)}/>
    </div>
    <div className={s.controls}>
      {!watch && <button type="button" className={styles.primary} onClick={toggle}>{playing?"Pause timing":"Play timing"}</button>}
      <button type="button" className={styles.secondary} disabled={index===0} onClick={()=>seek(shots[index-1].start)}>Previous shot</button>
      <button type="button" className={styles.secondary} disabled={index===shots.length-1} onClick={()=>seek(shots[index+1].start)}>Next shot</button>
      {srt && <button type="button" className={styles.secondary} onClick={()=>download(srt)}>Download captions (.srt)</button>}
      {linked && <button type="button" className={styles.secondary} onClick={()=>{setPlaying(false);setWarning("");setWatch(!watch);}}>
        {watch?"Back to storyboard":"Check against linked clip"}
      </button>}
    </div>
    {issue && <p role="status">{issue}</p>}
    {fast.length>0 && <p>Check reading speed on {fast.length===1?"caption":"captions"} {fast.join(", ")}. These exceed 20 characters per second.</p>}
  </section>;
}
