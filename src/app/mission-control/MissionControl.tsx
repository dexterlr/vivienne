"use client";
import { LocalAnchor } from "@/LocalLink";
import { Fragment, useEffect, useRef, useState } from "react";
import Link from "@/LocalLink";
import type { Overview } from "@/lib/codexforge/mission-control/snapshot.server";
import { nextDirection, securityReview } from "@/lib/codexforge/mission-control/priority";
import { resultHash } from "@/lib/codexforge/agents/runtime/verified-results";
import { type Snapshot, pressure, requestResources } from "@/lib/codexforge/local-jobs/resources";
import { teamRoles, type Workflow, type TeamCommand } from "@/lib/codexforge/agents/runtime/team-workflow";
import type { AgentProgress } from "@/lib/codexforge/agents/runtime/agent-progress";
import { requestProgress } from "../agent-progress/progress-request";
import Queues from "./Queues";
import s from "./control.module.css";

const time=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",hour:"2-digit",minute:"2-digit",second:"2-digit"});
const date=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
type TeamAction=Exclude<TeamCommand["action"],"team_start">;
async function statusRead(signal:AbortSignal):Promise<Overview>{
  const res=await fetch("/api/codexforge/mission-control",{signal,cache:"no-store",mode:"same-origin",redirect:"error",headers:{"X-Vivienne-View":"mission"}});
  if(!res.ok)throw Error("Status unavailable.");
  return res.json();
}

function Team({team,source,send,disabled}:{team:Workflow;source:string;disabled:boolean;send:(action:TeamAction)=>void}){
  const [stop,setStop]=useState(false);
  const step=team.steps.at(-1);
  const count=team.steps.filter(item=>item.acceptedAt!==null).length;
  return <article className={s.item} id={"team-"+team.id} tabIndex={-1}>
    <div className={s.row}><strong>{team.goal}</strong><span className={s.tag}>{team.status==="review"?"Review needed":team.status==="paused"?"Paused":"Ready"}</span></div>
    <p>{team.order.map(task=>teamRoles[task]).join(" → ")} · {count} of {team.order.length} accepted</p>
    <LocalAnchor href={"/agent-progress"+resultHash(team.sourceRevision)}>Review source check →</LocalAnchor>
    {team.status==="review"&&step&&<details>
      <summary>Review {teamRoles[step.task]}’s work</summary>
      <p>Project check · {source}</p><p className={s.output}>{step.output}</p>
      {step.receipt?<div>
        <LocalAnchor href={"/agent-progress#specialist-performance-"+step.task}>
          {step.receipt.checks.filter(check=>check.passed).length} of {step.receipt.checks.length} output checks passed →
        </LocalAnchor>
        {step.receipt.checks.filter(check=>!check.passed).map(check=><p key={check.label}>Needs review · {check.label}</p>)}
      </div>:<p>No verified producer record for this step.</p>}
      <strong>Handoff</strong><p>{step.handoff}</p><p>{step.next}</p>
      <button disabled={disabled} className={s.primary} onClick={()=>send("team_accept")}>Approve this step</button>
      <p>Accepts this plan only. No file, post or trade is submitted.</p>
    </details>}
    <div className={s.actions}>
      {team.status==="ready"&&<button className={s.primary} disabled={disabled} onClick={()=>send("team_produce")}>Prepare {teamRoles[team.order[count]]} step</button>}
      <button disabled={disabled} onClick={()=>send(team.status==="paused"?"team_resume":"team_pause")}>{team.status==="paused"?"Resume team":"Pause team"}</button>
      {stop?<><button disabled={disabled} onClick={()=>send("team_cancel")}>Confirm stop team</button>
        <button onClick={()=>setStop(false)}>Keep team</button></>:<button disabled={disabled} onClick={()=>setStop(true)}>Stop team</button>}
    </div>
  </article>;
}

const workLabel:Record<string,string>={
  proposed:"Review exact change",approved:"Open approved change",applying:"Check pending change",applied:"Run file check",
  failed:"Review failed check",blocked:"Review blocked check",passed:"Reopen passed check",
  awaiting_approval:"Review chat request",approvedChat:"Open approved chat",binding:"Preparing chat",executing:"Running chat",stopping:"Stopping chat"
};
const tools={editor:"Unreal editor",unreal:"Unreal source",blender:"Blender material",image:"Image variation"};
const meter=(n?:number|null)=>n==null?"—":Math.round(n)+"%";
const gib=(bytes:number)=>(bytes/1024**3).toFixed(1)+" GiB";
export default function MissionControl(){
  const [status,setStatus]=useState<Overview|null>(null);
  const [progress,setProgress]=useState<AgentProgress|null>(null);
  const [pc,setPC]=useState<Snapshot|null>(null);
  const [busy,setBusy]=useState(true);
  const [notice,setNotice]=useState("");
  const lock=useRef(false);
  const live=useRef<AbortController|null>(null);
  async function refresh(){
    if(lock.current)return;
    lock.current=true;
    const ctrl=new AbortController();
    live.current=ctrl;
    setBusy(true);setNotice("");
    const signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(30000)]);
    const [overview,teams,resources]=await Promise.all([statusRead(signal).catch(()=>null),requestProgress({signal}).catch(()=>null),
      requestResources(signal).catch(()=>null)]);
    if(ctrl.signal.aborted)return;
    setStatus(overview);setProgress(teams);setPC(resources);
    setBusy(false);lock.current=false;
    setNotice(overview?"Updated at "+time.format(overview.at)+" UK":"Some records are unavailable. Refresh to try again.");
  }
  useEffect(()=>{
    let active=true;
    queueMicrotask(()=>{if(active)void refresh();});
    const control=new AbortController();
    const onReturn=()=>{if(active && !document.hidden)void refresh();};
    const restore=(event:PageTransitionEvent)=>{if(event.persisted)onReturn();};
    document.addEventListener("visibilitychange",onReturn);
    window.addEventListener("pageshow",restore);
    const id=setInterval(async()=>{
      if(lock.current || document.hidden)return;
      const prior=live.current;
      const reading=await requestResources(AbortSignal.any([control.signal,AbortSignal.timeout(6000)])).catch(()=>null);
      if(active && !lock.current && live.current===prior)setPC(reading);
    },15000);
    return ()=>{
      active=false; clearInterval(id);control.abort();live.current?.abort();lock.current=false;
      document.removeEventListener("visibilitychange",onReturn);
      window.removeEventListener("pageshow",restore);
    };
  },[]);
  async function send(team:Workflow,action:TeamAction){
    if(lock.current)return;
    lock.current=true;setBusy(true);setNotice("Saving team status…");
    try{
      const result=await requestProgress({action,id:team.id,expectedRevision:team.revision});
      setProgress(result);
      const next=result.teams.find(t=>t.id===team.id);
      setNotice(next?"Team status · "+next.status:"Refresh to confirm the saved status.");
    } catch {
      setProgress(null);setNotice("Couldn’t confirm the change. Refresh before continuing.");
    } finally {lock.current=false;setBusy(false);}
  }
  const open=progress?.teams.filter(t=>t.status!=="completed"&&t.status!=="cancelled");
  const plan=status?.plan;
  const next=nextDirection(status,open);
  const count=status?.chats && status?.work && open
    ? status.work.length+status.chats.filter(row=>row.state==="awaiting_approval").length+open.filter(t=>t.status==="review").length:null;
  const problem=pressure(pc);
  const changed=status?.work && status.chats ? [...status.work,...status.chats.map(row=>({...row,state:row.state==="approved"?"approvedChat":row.state}))]:null;
  const rows=changed??[...(status?.work??[]),...(status?.chats??[])];
  return <div className={s.page}>
    <header className={s.top}>
      <div><Link className={s.home} href="/" prefetch={false}>← Vivienne Home</Link><h1>Mission Control</h1>
      </div>
      <div className={s.refresh}><button onClick={refresh} disabled={busy}>Refresh status</button><small role="status">{notice||"Reading local records…"}</small></div>
    </header>
    <section className={s.next} aria-labelledby="mission-next" aria-busy={busy}>
      <div><span className={s.tag}>Up next</span>
        <h2 id="mission-next">{busy?"Checking saved work…":next.title}</h2>
        {!busy&&<p>{next.detail}</p>}
      </div>
      {!busy&&<LocalAnchor href={next.href}>{next.label} <span aria-hidden="true">→</span></LocalAnchor>}
    </section>
    <div className={s.metrics}>
      <LocalAnchor href="#reviews"><span>Chat, code and team reviews</span><strong>{count??"—"}</strong></LocalAnchor>
      <LocalAnchor href="#teams"><span>Open teams</span><strong>{open?.length??"—"}</strong></LocalAnchor>
      <LocalAnchor href="/ai-efficiency"><span>GPT answers left today</span><strong>{plan?plan.enabled?plan.remaining+" / "+plan.limit:"Off":"—"}</strong></LocalAnchor>
      <LocalAnchor href="/security-centre#safety"><span>AI pause switch</span><strong>{status?.paused==null?"Unknown":status.paused?"On":"Off"}</strong></LocalAnchor>
    </div>
    <div className={s.grid}>
      <div className={s.stack}>
        <section id="reviews" className={s.card}>
          <div className={s.row}><h2>Changes and active chats</h2><LocalAnchor href="/jarvis">Open chat →</LocalAnchor></div>
          {!changed&&<p>{busy?"Reading…":"Some chat or review records are unavailable."}</p>}
          {changed&&!rows.length&&<p className={s.empty}>No active chats or pending changes.</p>}
          {rows.map(r=><LocalAnchor href={r.href} key={r.href} className={s.linkRow}><span>{workLabel[r.state]??r.state}</span><small>{date.format(Date.parse(r.at))} →</small></LocalAnchor>)}
          {!!status?.history?.length&&<details><summary>Recent passed checks</summary>{status.history.map(r=>
            <LocalAnchor key={r.href} className={s.linkRow} href={r.href}>{workLabel[r.state]}<small>{date.format(Date.parse(r.at))} →</small></LocalAnchor>)}</details>}
        </section>
        <section id="teams" className={s.card}>
          <div className={s.row}><h2>Specialist teams</h2><LocalAnchor href="/agent-progress#specialist-performance">Performance →</LocalAnchor></div>
          {!!open?.length&&<LocalAnchor href="/agent-progress">Team workspace →</LocalAnchor>}
          {!progress?<p>{busy?"Reading…":"Team records are unavailable."}</p>:!open?.length?
            <p className={s.empty}>No open plans. <LocalAnchor href="/agent-progress">Choose a goal and specialists</LocalAnchor></p>:
            open.map(team=><Team key={team.id+"-"+team.revision} team={team} disabled={busy}
              source={progress.memory.find(m=>m.sourceId===team.sourceId)?.check??"Unavailable"} send={action=>send(team,action)}/>)}
        </section>
        <section className={s.card}>
          <div className={s.row}><h2>Creative work</h2><LocalAnchor href="/unreal#creative-director">Creative Director →</LocalAnchor></div>
          {status?.planning?<div className={s.item}><strong>{status.planning.total} saved plans · {status.planning.pending} awaiting review</strong>
            {status.planning.recent?.map(item=><LocalAnchor key={item.href} href={item.href} className={s.linkRow}>
              <span>Resume revision {item.revision} · {item.approved}/7 approved</span>
              <small>{date.format(Date.parse(item.at))} →</small>
            </LocalAnchor>)}
            {status.planning.pending>(status.planning.recent?.length??0)&&<p>Find earlier plans in Creative Director.</p>}</div>:
            !busy&&<p>Plan totals unavailable.</p>}
          <p>Last saved job states. Open Studio to check the current status before starting anything.</p>
          {!status?.creative?<p>{busy?"Reading…":"Creative history is unavailable."}</p>:!status.creative.length?
            <p className={s.empty}>No saved creative jobs.</p>:status.creative.map((job,i)=><div key={i} className={s.row}>
              <span>{tools[job.tool]} · {job.state}</span><small>{date.format(Date.parse(job.at))}</small></div>)}
          <LocalAnchor href="/unreal">Review in Creative Studio →</LocalAnchor>
        </section>
      </div>
      <div className={s.stack}>
        <Queues/>
        <section className={s.card}>
          <div className={s.row}><h2>PC resources</h2><span className={s.tag}>{pc?time.format(pc.sampledAt):"No reading"}</span></div>
          <dl className={s.gauges}>
            <div><dt>CPU</dt><dd>{meter(pc?.cpuPercent)}</dd></div>
            <div><dt>RAM free</dt><dd>{pc?.freeBytes==null || pc.totalBytes==null
              ? "—" : <><span>{gib(pc.freeBytes)}</span> of <span>{gib(pc.totalBytes)}</span></>}</dd></div>
            {!pc?.gpus.length&&<div><dt>GPU</dt><dd>—</dd></div>}
            {pc?.gpus.map((gpu,i)=><Fragment key={i}>
              <div><dt>GPU {i+1}</dt><dd>{meter(gpu.percent)}</dd></div>
              <div><dt>GPU {i+1} memory used</dt>
                <dd>{gpu.usedMiB==null || gpu.totalMiB==null ? "—" : `${gpu.usedMiB} of ${gpu.totalMiB} MiB`}</dd>
              </div>
            </Fragment>)}
          </dl>
          <p>{busy?"Checking…":problem??"No pressure detected in the available readings."}</p>
          <small>Updated every 15 seconds while visible. A dash means no reading was available.</small>
          <LocalAnchor href="/local-jobs" target="_blank" rel="noreferrer">View limits and jobs ↗</LocalAnchor>
        </section>
        <nav className={s.card} aria-label="Control settings"><h2>Activity and settings</h2>
          {!!status?.warnings&&<LocalAnchor className={s.item} href={securityReview}>{status.warnings} security {status.warnings===1?"item needs":"items need"} review →</LocalAnchor>}
          <LocalAnchor className={s.linkRow} href="/agent-progress#verified-results">Verified project checks <span>→</span></LocalAnchor>
          <LocalAnchor className={s.linkRow} href="/ai-efficiency#token-comparison">Token comparison <span>→</span></LocalAnchor>
          {[["Security Centre","/security-centre"],["Model comparison","/model-checks"],["Weekly efficiency","/ai-efficiency"],["Project memory","/brain"],["Daily briefing","/work-assistant?view=agenda#work-inbox-title"]].map(([label,href])=>
            <LocalAnchor href={href} key={href} className={s.linkRow}>{label}<span>→</span></LocalAnchor>)}
        </nav>
      </div>
    </div>
  </div>;
}
