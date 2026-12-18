"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { approvalIssue, captionSrt, labels, platformNames, reviewPacket, runTime, seedSchema, shotName, spec, stages, summary,
  type Command, type Draft, type Reply, type Seed, type Stage, type Summary } from "@/lib/codexforge/creative-director/plan";
import styles from "./creative-director.module.css";
import { directorReviewPath, parseReviewTarget, type ReviewTarget } from "@/lib/codexforge/creative-director/review-link";
import { socialDraftPath } from "@/lib/codexforge/creative-director/social-copy";

const empty:Seed={title:"",premise:"",lead:"",location:"",beats:""};
// Keep the server-rendered fields locked until React can preserve the first edit.
const subscribeToReady=()=>()=>{};
const readyInBrowser=()=>true;
const readyOnServer=()=>false;
const firstPending=(d:Draft)=>stages.find(k=>d.sheets[k].state!=="approved")??"posts";
const copyRows=(value:string[][])=>value.map(row=>[...row]);
const seedFields:{key:keyof Seed;label:string;hint:string;limit:number}[]=[
  {key:"title",label:"Working title",hint:"The Lost Frequency",limit:120},
  {key:"premise",label:"Your idea",hint:"What happens, to whom, and what changes?",limit:1400},
  {key:"lead",label:"Original character name",hint:"Name your fictional lead",limit:100},
  {key:"location",label:"Scene location",hint:"Where do we first meet them?",limit:160},
];
function download(text:string,name:string,type:string){
  const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement("a");
  try{a.href=url;a.download=name;document.body.appendChild(a);a.click();}finally{a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
async function postDirector(body:string,signal?:AbortSignal){
  const res=await fetch("/api/codexforge/creative-director",{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",
    headers:{"Content-Type":"application/json"},body,signal});
  const data:Reply & {ok:boolean;error?:string}=await res.json();
  if(!res.ok || !data.ok)throw Error(data.error||"The local request did not complete.");
  return data;
}
export function CreativeDirectorPanel(){
  const ready=useSyncExternalStore(subscribeToReady,readyInBrowser,readyOnServer);
  const [seed,setSeed]=useState<Seed>({...empty}),[draft,setDraft]=useState<Draft|null>(null),[shelf,setShelf]=useState<Summary[]|null>(null);
  const [stage,setStage]=useState<Stage>("idea"),[rows,setRows]=useState<string[][]>([]),[note,setNote]=useState("");
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState(false);
  const lock=useRef(false),createKey=useRef<{id:string;input:string}|null>(null),heading=useRef<HTMLHeadingElement>(null);
  const navigation=useRef({key:"",epoch:0,attached:false,reading:false,unsaved:false});
  const [heldLink,setHeldLink]=useState<ReviewTarget|null>(null),[linkBusy,setLinkBusy]=useState(false);
  const [resume,setResume]=useState(0),[manualLink,setManualLink]=useState("");
  const dirty=!!draft && (JSON.stringify(rows)!==JSON.stringify(draft.sheets[stage].rows)||note.length>0);
  const hasUnsaved=dirty || (!draft && Object.values(seed).some(v=>v.length>0));
  useEffect(()=>{navigation.current.unsaved=hasUnsaved;});
  useEffect(()=>{
    if(!hasUnsaved)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",warn);return ()=>window.removeEventListener("beforeunload",warn);
  },[hasUnsaved]);
  function show(d:Draft,k:Stage){setDraft(d);setStage(k);setRows(copyRows(d.sheets[k].rows));setNote("");}
  function focusStage(){requestAnimationFrame(()=>heading.current?.focus());}
  function say(text:string,bad=false){setMessage(text);setError(bad);}
  useEffect(()=>{
    if(!ready)return;
    const nav=navigation.current;
    nav.attached=true;
    function visit(){
      if("prerendering" in document && document.prerendering)return;
      const location=window.location, target=parseReviewTarget(location.pathname,location.hash);
      const key=target?directorReviewPath(target):"";
      if(nav.key===key)return;
      const wasReading=nav.reading;
      nav.key=key;const epoch=++nav.epoch;
      nav.reading=false;setLinkBusy(false);setHeldLink(null);
      if(wasReading)say("");
      if(!target)return;
      if(lock.current || nav.unsaved){setHeldLink(target);return;}
      nav.reading=true;setLinkBusy(true);say("Opening the saved plan for review…");
      document.getElementById("creative-director")?.scrollIntoView({block:"start"});
      const current=()=>{
        const actual=parseReviewTarget(window.location.pathname,window.location.hash);
        return nav.attached && nav.epoch===epoch && actual?.id===target.id && actual.revision===target.revision;
      };
      // Never use URL parameters as a command. A revision is a comparison, not authority to write.
      void postDirector(JSON.stringify({action:"open",id:target.id}),AbortSignal.timeout(10_000)).then(data=>{
        if(!current())return;
        if(nav.unsaved || lock.current){setHeldLink(target);say("");return;}
        const d=data.draft;
        if(!d || d.id!==target.id || !Number.isSafeInteger(d.revision) || d.revision<1)throw Error("The linked plan identity could not be verified.");
        if(d.revision<target.revision)throw Error("This link asks for revision "+target.revision+", but only revision "+d.revision+" is saved here. No plan was switched.");
        const k=firstPending(d);show(d,k);setShelf(null);
        say(d.revision>target.revision?"This link pointed to revision "+target.revision+". A newer revision ("+d.revision+") is saved; you are reviewing that newer revision.":
          "Opened saved revision "+d.revision+" for review.");
        requestAnimationFrame(()=>{if(current())heading.current?.focus();});
      }).catch(e=>{if(current())say(e instanceof Error?e.message:"The linked plan could not be opened.",true);})
        .finally(()=>{if(nav.attached && nav.epoch===epoch){nav.reading=false;setLinkBusy(false);}});
    }
    // Fragment-only browser navigation can emit both events. Strict-mode effect replay
    // also retains this key; neither constitutes another request for the same navigation.
    window.addEventListener("hashchange",visit);window.addEventListener("popstate",visit);
    document.addEventListener("prerenderingchange",visit);
    visit();
    return ()=>{nav.attached=false;window.removeEventListener("hashchange",visit);window.removeEventListener("popstate",visit);
      document.removeEventListener("prerenderingchange",visit);};
  },[ready,resume]);
  async function request(q:Command){
    if(lock.current||navigation.current.reading)return;
    const body=JSON.stringify(q);
    if(new TextEncoder().encode(body).byteLength>32_768){say("This stage exceeds the 32 KiB save limit. Copy your work or shorten the text; nothing was sent.",true);return;}
    lock.current=true;setBusy(true);say("Reading or saving this local plan…");
    try{
      const data=await postDirector(body);
      if(data.list){setShelf(data.list);say(data.list.length?"Choose a saved plan.":"No plans are saved here yet.");return;}
      if(!data.draft)throw Error("No saved revision was returned.");
      const d=data.draft,k=q.action==="open" || q.action==="create"?firstPending(d):stage;
      show(d,k);setShelf(null);
      if(q.action==="create"){setSeed({...empty});createKey.current=null;}
      say(q.action==="approve"?spec[k].label+" approved for planning only.":q.action==="return"?"Review note saved; this stage needs changes.":
        q.action==="open"?"Reopened saved revision "+d.revision+".":"Saved revision "+d.revision+".");
      if(q.action==="open"||q.action==="create")focusStage();
    }catch(e){say(e instanceof Error?e.message+" No automatic retry.":"No acknowledgement. Read the saved plan before retrying.",true);}
    finally{lock.current=false;setBusy(false);}
  }
  function create(){
    const input=JSON.stringify(seed);
    if(createKey.current?.input!==input)createKey.current={input,id:crypto.randomUUID()};
    void request({action:"create",id:createKey.current.id,seed});
  }
  function change(k:Stage){if(draft&&!dirty){show(draft,k);say("");focusStage();}}
  function cell(i:number,j:number,value:string){setRows(old=>old.map((r,n)=>n===i?r.map((v,m)=>m===j?value:v):r));}
  async function copyReviewLink(d:Draft){
    const path=directorReviewPath(d);
    try{await navigator.clipboard.writeText(window.location.origin+path);setManualLink("");say("Review link copied. Nothing was sent.");}
    catch{setManualLink(path);say("Clipboard access is unavailable. Select and copy the review link below.",true);}
  }
  async function copy(text:string){try{await navigator.clipboard.writeText(text);say("Copied. Nothing was sent.");}catch{say("Clipboard access is unavailable. Select the text or download the saved review packet instead.",true);}}
  const saved=draft?.sheets[stage],changed=!!saved&&JSON.stringify(saved.rows)!==JSON.stringify(rows);
  // A disabled fieldset doesn't disable anchors. Omit them until the saved revision
  // is stable; the shared helper verifies all seven approvals for each platform.
  const socialLinks=draft && stage==="posts" && ready && !busy && !linkBusy && !hasUnsaved
    ? draft.sheets.posts.rows.map((_,i)=>socialDraftPath(draft,i)) : [];
  const issue=draft?approvalIssue(draft,stage):null;
  const pins=draft?{id:draft.id,expectedRevision:draft.revision,stage}:null;
  const statusMessage=<p className={styles.notice} role="status" aria-live="polite" data-error={error}>{message}</p>;
  return <section id="creative-director" aria-labelledby="director-title" className={styles.panel}>
    <header><p className={styles.eyebrow}>Creative Studio / planning</p><h2 id="director-title">Creative Director</h2>
      <p>Take an original idea through a character, a scene and a shot-by-shot plan. Review each part before handing the work to Studio.</p></header>
    <fieldset disabled={!ready||busy||linkBusy} className={styles.controls} onChangeCapture={()=>{navigation.current.unsaved=true;}}><legend>{ready?"Local planning workspace":"Loading planning tools…"}</legend>
      {heldLink && <aside aria-label="Pending review link"><p role="status">The review link is waiting. Your current work was kept. Finish the current action and save or discard any edits before opening it.</p>
        <button type="button" disabled={hasUnsaved} onClick={()=>{navigation.current.key="";setResume(n=>n+1);}}>Open linked plan</button>
        <button type="button" onClick={()=>setHeldLink(null)}>Keep working here</button></aside>}
      {!draft && <form onSubmit={e=>{e.preventDefault();create();}}>
        <div className={styles.grid}>{seedFields.map(f=><label key={f.key}>{f.label}
          {f.key==="premise"?<textarea required rows={3} maxLength={f.limit} placeholder={f.hint} value={seed[f.key]} onChange={e=>setSeed({...seed,[f.key]:e.target.value})}/>:
          <input required maxLength={f.limit} placeholder={f.hint} value={seed[f.key]} onChange={e=>setSeed({...seed,[f.key]:e.target.value})}/>}</label>)}</div>
        <label>Storyboard beats (up to 12 optional actions, one per line)
          <textarea rows={3} maxLength={2000} placeholder="Use your own beats in order, or leave this blank for a three-panel starting point." value={seed.beats} onChange={e=>setSeed({...seed,beats:e.target.value})}/></label>
        <p>A local template creates your first draft. You can edit every stage.</p>
        <button type="submit" disabled={!seedSchema.safeParse(seed).success}>Create editable plan</button>
      </form>}
      <div className={styles.actions}><button type="button" disabled={dirty} onClick={()=>void request({action:"list"})}>Find saved plans</button>
        {draft && <button type="button" disabled={dirty} onClick={()=>{setDraft(null);setShelf(null);say("Plan closed. The saved revision stays on this PC.");}}>Close saved plan</button>}</div>
      {shelf && shelf.length>0 && <ul>{shelf.map(p=><li key={p.id}><button type="button" disabled={dirty} onClick={()=>void request({action:"open",id:p.id})}>
        {p.title} · {p.approved}/7 approved · revision {p.revision}</button></li>)}</ul>}
      {!draft && statusMessage}
      {draft && saved && pins && <>
        <h3>{summary(draft).title}</h3><p>Saved revision {draft.revision} · {summary(draft).approved} of 7 stages approved for planning · {draft.sheets.storyboard.rows.length} board panels · {runTime(draft)}</p>
        <button type="button" disabled={dirty} onClick={()=>void copyReviewLink(draft)}>Copy review link</button>
        {manualLink && manualLink===directorReviewPath(draft) && <label>Saved review link<input readOnly value={window.location.origin+manualLink} onFocus={e=>e.currentTarget.select()}/></label>}
        <details><summary>Original idea as entered</summary><p>{draft.createdFrom.premise}</p><p>{draft.createdFrom.lead} · {draft.createdFrom.location}</p>
          {draft.createdFrom.beats && <ol>{draft.createdFrom.beats.split(/\r?\n/).filter(b=>b.trim()).map((b,i)=><li key={i}>{b}</li>)}</ol>}</details>
        <nav aria-label="Creative plan stages" className={styles.steps}>{stages.map((k,i)=><button key={k} type="button" disabled={dirty} aria-current={stage===k?"step":undefined}
          onClick={()=>change(k)}>{i+1}. {spec[k].label}<small>{labels[draft.sheets[k].state]}</small></button>)}</nav>
        <h3 tabIndex={-1} ref={heading}>{spec[stage].label}</h3>
        <p>{spec[stage].help}</p><p><strong>{labels[saved.state]}</strong>{saved.note && <> · Review note: {saved.note}</>}</p>
        {spec[stage].needs.map(dep=><details key={dep}><summary>Consult {spec[dep].label.toLowerCase()} · {labels[draft.sheets[dep].state]}</summary>
          <ol>{draft.sheets[dep].rows.map((r,i)=><li key={i}>{r.join(" · ")}</li>)}</ol></details>)}
        {socialLinks.some(Boolean) && <p>Social Studio opens a separate unsaved copy. You can include the character, scene, shots and timed captions. Saving a draft never publishes your post.</p>}
        {rows.map((r,i)=><fieldset key={i} disabled={!!note.trim()} className={styles.row}><legend>{stage==="storyboard"?"Panel "+shotName(i):
          spec[stage].maxRows>1?spec[stage].label+" "+(i+1):"Editable brief"}</legend>
          <div className={styles.grid}>{spec[stage].columns.map((label,j)=><label key={label}>{label}
            {stage==="posts" && j===0?<select value={r[j]} onChange={e=>cell(i,j,e.target.value)}><option value="">Choose a platform</option>{platformNames.map(p=><option key={p}>{p}</option>)}</select>:
            <textarea rows={(stage==="clips"||stage==="captions")&&j<2?1:2} value={r[j]} maxLength={stage==="idea"&&j===0?120:2000} onChange={e=>cell(i,j,e.target.value)}/>}</label>)}</div>
          {spec[stage].maxRows>1 && <div className={styles.actions}>
            {i>0 && <button type="button" onClick={()=>setRows(old=>{const next=[...old];[next[i-1],next[i]]=[next[i],next[i-1]];return next;})}>Move row {i+1} up</button>}
            <button type="button" disabled={rows.length===1} onClick={()=>setRows(old=>old.filter((_,n)=>n!==i))}>Remove row {i+1}</button>
            {stage==="posts" && <button type="button" onClick={()=>void copy(r[1])}>Copy this post draft</button>}
            {socialLinks[i] && <LocalAnchor href={socialLinks[i]}>Edit {r[0]} draft in Social Studio</LocalAnchor>}
          </div>}</fieldset>)}
        {spec[stage].maxRows>1 && <button type="button" disabled={!!note.trim()||rows.length>=spec[stage].maxRows} onClick={()=>setRows(old=>[...old,spec[stage].columns.map((_,i)=>stage==="clips"&&i===0?shotName(old.length):"")])}>Add row</button>}
        {dirty && <p>Unsaved changes. Save your text or return your review note before switching stages.</p>}
        <div className={styles.actions}>
          <button type="button" disabled={!changed||!!note.trim()} onClick={()=>void request({action:"edit",...pins,rows})}>Save stage edits</button>
          {dirty && <><button type="button" onClick={()=>void copy(rows.map(r=>r.join(" | ")).join("\n")+(note?"\nReview note: "+note:""))}>Copy unsaved work</button>
            <button type="button" onClick={()=>{show(draft,stage);say("Discarded unsaved changes to this stage.");}}>Discard unsaved changes</button></>}
          <button type="button" disabled={dirty||!!issue||saved.state==="approved"} onClick={()=>void request({action:"approve",...pins})}>Approve this stage only</button>
          {saved.state==="approved" && summary(draft).approved<7 && <button type="button" disabled={dirty} onClick={()=>change(firstPending(draft))}>Continue to next review</button>}
        </div>
        {!dirty&&issue&&<p>{issue}</p>}
        <details><summary>Return this stage for changes</summary><label>What needs to change?
          <textarea disabled={changed} maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></label>
          <button type="button" disabled={changed||!note.trim()} onClick={()=>void request({action:"return",...pins,note:note.trim()})}>Save change request</button></details>
        {statusMessage}
        <fieldset className={styles.row}><legend>Take the plan to Studio</legend>
          <p>The review packet includes the saved text and approval status of every stage. It is not authority to generate, render or publish.</p>
          <div className={styles.actions}><button type="button" disabled={dirty} onClick={()=>void copy(reviewPacket(draft))}>Copy review packet</button>
            <button type="button" disabled={dirty} onClick={()=>download(reviewPacket(draft),"creative-plan-"+draft.id+"-r"+draft.revision+".txt","text/plain;charset=utf-8")}>Download review packet</button>
            <button type="button" disabled={dirty||draft.sheets.captions.state!=="approved"} onClick={()=>download(captionSrt(draft),"captions-r"+draft.revision+".srt","text/plain;charset=utf-8")}>Download approved captions (.srt)</button></div>
          <p><LocalAnchor href="#director-local-tools">Go to local creative controls</LocalAnchor> · <LocalAnchor href="http://127.0.0.1:3379/animation-studio" target="_blank" rel="noreferrer">Open Animation Studio</LocalAnchor></p>
        </fieldset>
      </>}
    </fieldset>
  </section>;
}
