"use client";
/* eslint-disable @next/next/no-img-element -- Review the verified local bytes, never a transformed thumbnail from an image optimizer. */

import { LocalAnchor } from "@/LocalLink";
import { useRef, useState } from "react";
import { studioHome, type Choice, type Job, type PickerRow, type Reply, type Review, type Target } from "@/lib/codexforge/creative-control/contract";
import styles from "./creative-control.module.css";

export function CreativeControlPanel(){
  const [kind,setKind]=useState<Target["kind"]>("editor"),[project,setProject]=useState(""),[shot,setShot]=useState("");
  const [projects,setProjects]=useState<PickerRow[]>([]),[shots,setShots]=useState<PickerRow[]>([]);
  const [choices,setChoices]=useState<Choice[]>([]),[jobs,setJobs]=useState<Job[]>([]),[review,setReview]=useState<Review|null>(null);
  const [job,setJob]=useState<Job|null>(null),[message,setMessage]=useState("Choose a tool to review a saved item."),[busy,setBusy]=useState(false);
  const [direct,setDirect]=useState(false),[seen,setSeen]=useState<string|null>(null),locked=useRef(false);
  function clear(){setChoices([]);setReview(null);setJob(null);setSeen(null);setMessage("");}
  async function act(body:Record<string,unknown>){
    if(locked.current)return;
    locked.current=true;setBusy(true);setMessage("Reading local state…");
    try{
      const res=await fetch("/api/codexforge/creative-control",{method:"POST",cache:"no-store",redirect:"error",
        credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const data:Reply & {ok:boolean;error?:string}=await res.json();
      if(!res.ok||!data.ok)throw Error(data.error||"Local action unavailable.");
      if(data.choices){setChoices(data.choices);setReview(null);setJob(null);setSeen(null);}
      if(data.jobs)setJobs(data.jobs);
      if(data.projects){clear();setProjects(data.projects);setShots([]);setProject("");setShot("");}
      if(data.shots){clear();setShots(data.shots);setShot("");}
      if(data.review){if(review?.digest!==data.review.digest)setSeen(null);setReview(data.review);}
      if(data.notice && !data.review){setReview(null);setSeen(null);}
      if(data.job)setJob(data.job);else if(body.action==="preview")setJob(null);
      if(data.direct!==undefined)setDirect(data.direct);
      setMessage(data.notice??(data.job?("Saved job: "+data.job.state+".") : data.review?"Check this exact item before approving." :
        data.projects?"Choose a project, then read its shots.":data.shots?"Choose a saved shot.":data.choices? (data.choices.length? "Choose an item to see its preview.":"No eligible saved items found.") :
        data.jobs?.length?"Choose a saved job to reopen its status.":"No saved creative jobs."));
    }catch(e){setReview(null);setJob(null);setSeen(null);setMessage((e instanceof Error?e.message:"Local request failed.")+" Read saved jobs before another action.");}
    finally{locked.current=false;setBusy(false);}
  }
  const scopeOK=[["project",project],["shot",shot]].every(([prefix,v])=>v.length<=128 && new RegExp("^"+prefix+"_[a-z0-9]+(?:_[a-z0-9]+)*$").test(v));
  const witnessed=review && (review.visual.kind==="swatches" || seen===review.digest);
  return <section className={styles.panel} aria-labelledby="creative-control-heading">
    <h1 id="creative-control-heading">Local creative controls</h1>
    <p>Review one saved item, approve that action, then run it or continue in the Studio that owns it. Nothing opens or runs automatically.</p>
    <fieldset disabled={busy}><legend>1. Choose a saved item</legend>
      <label>Tool <select value={kind} onChange={e=>{clear();setKind(e.target.value as Target["kind"]);}}>
        <option value="editor">Unreal · open blank review project</option><option value="unreal">Unreal · editable source</option><option value="blender">Blender · material colour</option>
        <option value="image">Local generation · image variation</option></select></label>
      {kind==="editor"?<p>Use one fresh local workspace from Epic’s Blank Blueprint descriptor. No existing project is opened. Review checks the installation but does not launch the editor.</p>:
       kind==="unreal"?<p>Use a version from the local library with a still and an editable Unreal archive. This does not launch Unreal.</p>:
        <><p>Choose the saved project and shot from Animation Studio. Only existing prepared actions are eligible.</p>
        <button onClick={()=>act({action:"projects"})}>Read Studio projects</button>
        <label>Project <select value={project} onChange={e=>{clear();setProject(e.target.value);setShots([]);setShot("");}}>
          <option value="">Choose a project</option>{projects.map(p=><option key={p.id} value={p.id}>{p.label} · {p.id}</option>)}</select></label>
        <button disabled={!project} onClick={()=>act({action:"shots",projectId:project})}>Read shots</button>
        <label>Shot <select value={shot} onChange={e=>{clear();setShot(e.target.value);}}><option value="">Choose a shot</option>
          {shots.map(p=><option key={p.id} value={p.id}>{p.label} · {p.id}</option>)}</select></label></>}
      <button disabled={kind!=="unreal" && kind!=="editor" && !scopeOK} onClick={()=>act(kind==="editor"?{action:"preview",target:{kind:"editor",preset:"blank-blueprint-574"}}:kind==="unreal"?{action:"library"}:{action:"choices",kind,projectId:project,shotId:shot})}>{kind==="editor"?"Review editor launch":"Find saved items"}</button>
      {choices.length>0 && <ul>{choices.map(c=><li key={JSON.stringify(c.target)}><button onClick={()=>act({action:"preview",target:c.target})}>{c.title}</button></li>)}</ul>}
    </fieldset>
    <p aria-live="polite" role="status">{message}</p>
    {!review && job && <p>{job.title} · {job.state} · <code>{job.id}</code></p>}
    {review && <fieldset disabled={busy}><legend>2. Review the exact action</legend>
      <h2>{review.title}</h2>
      {review.visual.kind==="swatches"? <div className={styles.swatches}>{(["before","after"] as const).map(k=>{
        const visual=review.visual;if(visual.kind!=="swatches")return null;
        return <span key={k}><i aria-hidden style={{backgroundColor:visual[k]}}/>{k}: {visual[k]}</span>;})}</div>:
        <figure><img key={review.digest} src={review.visual.href} alt={review.target.kind==="image"?"Exact input image, not a prediction of the generated result":"Saved preview of this source version"}
          onLoad={()=>setSeen(review.digest)} onError={()=>{setSeen(null);setMessage("The visual could not be displayed. Approval is unavailable.");}}/>
        <figcaption>{review.target.kind==="image"?"Input only. The result does not exist until the owner completes the job.":review.target.kind==="editor"?"Epic’s template illustration. This opens a blank project, not a rendered scene.":"Registered preview, not a new render."}</figcaption></figure>}
      <details><summary>Exact settings and identifiers</summary><dl>{Object.entries({...review.target,...review.detail,digest:review.digest}).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl></details>
      <p>Native status: {review.nativeState}. {review.target.kind==="image"?"Execution spends one of Studio’s existing local image jobs. Approval here does not spend it.":""}</p>
      {!job && <><button disabled={!review.ready || !witnessed} onClick={()=>act({action:"approve",target:review.target,digest:review.digest,approved:true})}>Approve this action only</button>
      <button onClick={()=>{setReview(null);setSeen(null);setMessage("Dismissed without approval.");}}>Dismiss</button></>}
      {job && <><p>Job <code>{job.id}</code> · {job.state}</p>
        {job.state==="approved" && <button disabled={!witnessed || !review.ready} onClick={()=>act({action:"run",id:job.id,digest:job.digest})}>
          {job.target.kind==="editor"?"Open this blank review project":job.target.kind==="unreal"?"Make editable source available":direct?"Run approved local action":"Prepare handoff to Animation Studio"}</button>}
        {job.state==="handed-off" && <div><p>Nothing was submitted here. Open <LocalAnchor href={studioHome} target="_blank" rel="noreferrer">Animation Studio</LocalAnchor> and choose the same project and shot.</p>
          <p>{job.target.kind==="blender"?"In Blender material edits, match the prepared job, material and before/after colours. Tick the exact native colour-change approval, then choose “Apply approved native change”.":"In Creative Chat, match the saved proposal, reference, prompt, model and seed. Tick “Approve this exact plan for one local image job”, then choose “Generate approved image”."}</p>
          <p>Return here and read saved status to see what actually happened.</p></div>}
        {["claimed","uncertain"].includes(job.state) && <p>Execution is not confirmed. Read native status; do not submit again.</p>}
        <button onClick={()=>act({action:"status",id:job.id})}>Read saved status</button>
        {review.result && <p>Output: {review.result}</p>}
        {review.resultHref && (review.target.kind==="image"?<figure><img src={review.resultHref} alt="Verified saved local generation output"/></figure>:<LocalAnchor href={review.resultHref}>Download this editable source</LocalAnchor>)}
      </>}
    </fieldset>}
    <fieldset disabled={busy}><legend>Reopen local jobs</legend><button onClick={()=>act({action:"jobs"})}>Read saved jobs</button>
      {jobs.length>0 && <ul>{jobs.map(j=><li key={j.id}><button onClick={()=>act({action:"status",id:j.id})}>{j.title} · {j.state} · {j.id.slice(0,10)}</button></li>)}</ul>}</fieldset>
  </section>;
}
