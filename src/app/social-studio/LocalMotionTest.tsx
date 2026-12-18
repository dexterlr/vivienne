"use client";

import { useRef, useState } from "react";
import type { ProductionView } from "@/lib/codexforge/social-studio/production-types";
import { studioEndpoint, studioRequest } from "./studio-client";
import { localWorkflow, models, motionTest, type MotionTest } from "./local-motion";
import styles from "./SocialStudio.module.css";

function download(name:string, file:Blob) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.download = name;
  a.href = url;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}

async function verifyStill(test:MotionTest, ref:MotionTest["actor"],signal:AbortSignal) {
  const r=await fetch(`/api/codexforge/social-previews/${test.production}/${ref.stage}/${ref.id}`,
    {cache:"no-store",mode:"same-origin",redirect:"error",signal});
  if(!r.ok) throw Error();
  const bytes=await r.arrayBuffer();
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  if (hash!==ref.sha256) throw Error();
  return new Blob([bytes],{type:ref.extension==="png"?"image/png":"image/jpeg"});
}

export function LocalMotionTest({production,busy}:{production:ProductionView;busy:boolean}) {
  const [index,setIndex]=useState(0);
  const [reading,setReading]=useState(false);
  const [message,setMessage]=useState("");
  const pending=useRef(false);
  const panel=useRef<HTMLDetailsElement>(null);
  const test=motionTest(production,index);
  if(!test)return null;
  async function save(current:MotionTest,still:boolean) {
    if(pending.current || busy)return;
    pending.current=true;
    setReading(true);
    setMessage("");
    try {
      const signal=AbortSignal.timeout(20000);
      const [actor]=await Promise.all([verifyStill(current,current.actor,signal),verifyStill(current,current.place,signal)]);
      const {production:latest}=await studioRequest<{production:ProductionView}>(studioEndpoint+"/"+current.production,"GET",undefined,signal);
      if(!panel.current?.isConnected || JSON.stringify(motionTest(latest,index))!==JSON.stringify(current)) throw Error();
      if(still)download(current.image,actor);
      else download(current.stem+".json",new Blob([JSON.stringify(localWorkflow(current),null,2)],{type:"application/json"}));
      setMessage(still?"Character reference verified. Choose this file in Load Image.":"Workflow prepared locally. No render started.");
    } catch {
      setMessage("Couldn’t verify both approved stills and this revision. Reload the brief before downloading.");
    } finally {pending.current=false;setReading(false);}
  }
  return <details ref={panel} className={styles.shot}>
    <summary className={styles.summary}>Prepare an offline motion test in ComfyUI</summary>
    <div className={styles.stack}>
      <p>Use the approved character as the first frame. The scene guides the text prompt only. Check the setting, face and movement before approving the result.</p>
      <label className={styles.field}>Test shot
        <select disabled={reading||busy} value={index} onChange={e=>{setIndex(Number(e.target.value));setMessage("");}}>
          {production.brief.video.shots.map((shot,i)=><option key={i} value={i}>Shot {i+1} · {shot.durationSeconds} s</option>)}
        </select>
      </label>
      <p>Portrait · 704 × 1280 · {test.frames} frames at 24 fps · silent. Trim to {test.seconds} s. This test covers up to five seconds.</p>
      <details><summary className={styles.summary}>Review direction and required models</summary>
        <p className={styles.copy}>{test.prompt}</p>
        <ul>{models.map(name=><li key={name}>{name}</li>)}</ul>
      </details>
      <p>Requires the local Wan 2.2 5B models. Save both files, open the workflow in ComfyUI and select the saved still in Load Image. Review the graph before running it.</p>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={reading||busy} onClick={()=>void save(test,true)}>Save approved still</button>
        <button type="button" className={styles.secondary} disabled={reading||busy} onClick={()=>void save(test,false)}>Save ComfyUI workflow</button>
      </div>
      <p role="status">{reading?"Checking both approved images and the current brief…":message}</p>
    </div>
  </details>;
}
