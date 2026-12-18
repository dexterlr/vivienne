import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { openCreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { readPrivateAlphaKillSwitchState } from "../private-alpha/private-alpha-kill-switch.server";
import { createBridges, ControlError, digest } from "./bridge.server";
import { target, hash, requestSchema, studioOrigin, type Job, type Reply } from "./contract";

const conflict=()=>new ControlError(409,"The review or job changed. Read saved status before taking another action.");
const receipt=z.object({id:hash,digest:hash,target,title:z.string().max(200),at:z.iso.datetime(),
  state:z.enum(["approved","handed-off","claimed","submitted","available","uncertain"])}).strict();
const directory=[".codexforge","creative-control-v1"], file=["receipts.json"];
const code=(e:unknown)=>typeof e==="object" && e!==null && "code" in e?e.code:null;
type Ledger = {list():Job[]; change(fn:(rows:Job[])=>Job[]):void};
function records(raw:Buffer):Job[] {
  const rows=z.array(receipt).max(256).parse(JSON.parse(raw.toString("utf8")));
  if(new Set(rows.map(j=>j.id)).size!==rows.length || rows.some(j=>j.id!==digest(["action/1",j.target,j.digest]))) throw conflict();
  return rows;
}
export const savedCreativeJobs:Ledger={
  list() {
    try {const root=openCreatorNativeRoot(directory,"existing");
      try{return records(root.readFile(file,256*1024));} finally{root.close();}
    } catch(e){if(code(e)==="not_found")return [];throw e;}
  },
  change(fn) {
    const root=openCreatorNativeRoot(directory,"persistent");
    try {
      let prior:Buffer|null=null;
      try{prior=root.readFile(file,256*1024);} catch(e){if(code(e)!=="not_found")throw e;}
      const next=fn(prior?records(prior):[]);
      if(next.length>256) throw new ControlError(409,"The local job history is full. No job was submitted.");
      const output=Buffer.from(JSON.stringify(next));
      if(output.length>256*1024)throw conflict();
      if(prior?.equals(output))return;
      if(prior)root.writeAtomicReplace(file,randomUUID()+".tmp",output,prior,null,null);
      else root.writeAtomicExclusive(file,randomUUID()+".tmp",output);
    }catch(e){if(["compare_mismatch","conflict","already_exists","busy"].includes(String(code(e))))throw conflict();throw e;}
    finally{root.close();}
  }
};

export function createControl(bridge:ReturnType<typeof createBridges>,store:Ledger,allowed:()=>Promise<boolean>) {
  const guard=async()=>{if(!await allowed())throw new ControlError(423,"Local creative actions are paused by the kill switch.");};
  const get=(id:string)=>{const j=store.list().find(r=>r.id===id);if(!j)throw new ControlError(404,"Saved job not found.");return j;};
  function transition(before:Job,state:Job["state"]){
    const after={...before,state};
    store.change(rows=>{if(rows.find(j=>j.id===before.id)?.state!==before.state)throw conflict();return rows.map(j=>j.id===before.id?after:j);});
    return after;
  }
  return async (input:unknown, actualOrigin:string|null):Promise<Reply>=>{
    const parsed=requestSchema.safeParse(input);
    if(!parsed.success)throw new ControlError(400,"Choose a listed action and its exact saved identifiers.");
    const q=parsed.data,direct=actualOrigin===studioOrigin;
    if(q.action==="jobs")return {jobs:store.list().reverse()};
    if(q.action==="projects")return {projects:await bridge.picker()};
    if(q.action==="shots")return {shots:await bridge.picker(q.projectId)};
    if(q.action==="library")return {choices:await bridge.choices()};
    if(q.action==="choices")return {choices:await bridge.choices({kind:q.kind,projectId:q.projectId,shotId:q.shotId})};
    if(q.action==="preview"){const snap=await bridge.inspect(q.target);return {review:snap.review,direct:direct && !!snap.command};}
    if(q.action==="status"){
      const job=get(q.id);
      try {
        const {review,command}=await bridge.inspect(job.target,job.state!=="approved");
        if(review.digest===job.digest)return {job,review,direct:direct && !!command};
      }catch{/* Saved consent still exists, but never present an unverified output or a Run button. */}
      return {job,notice:"Saved receipt only. The bridge or exact reviewed version could not be verified. No action was repeated."};
    }
    await guard();
    if(q.action==="approve"){
      const {review,command}=await bridge.inspect(q.target);
      if(!review.ready || q.digest!==review.digest)throw conflict();
      await guard();
      const id=digest(["action/1",q.target,q.digest]);
      store.change(rows=>rows.some(j=>j.id===id)?rows:[...rows,{id,target:q.target,digest:q.digest,title:review.title,state:"approved",at:new Date().toISOString()}]);
      return {job:get(id),review,direct:direct && !!command};
    }
    const job=get(q.id);
    if(job.state!=="approved" || job.digest!==q.digest)throw conflict();
    const {review,command}=await bridge.inspect(job.target);
    if(!review.ready || review.digest!==job.digest)throw conflict();
    await guard();
    if(job.target.kind==="unreal"){
      const snapshot=await bridge.inspect(job.target,true);
      if(snapshot.review.digest!==job.digest || !snapshot.review.resultHref)throw conflict();
      await guard();
      return {job:transition(job,"available"),review:snapshot.review,direct};
    }
    if((!direct || !command) && job.target.kind!=="editor")return {job:transition(job,"handed-off"),review,direct:false};
    if(!command && job.target.kind!=="editor")throw conflict();
    const claimed=transition(job,"claimed");
    // Persist intent before I/O. A timeout, crash, or lost acknowledgement is never retried.
    try{await guard();}catch(e){transition(claimed,"approved");throw e;}
    try{if(job.target.kind==="editor")await bridge.openEditor();else await bridge.send(command!,job.id,actualOrigin);}
    catch{return {job:transition(claimed,"uncertain"),review,direct};}
    return {job:transition(claimed,"submitted"),review,direct};
  };
}
export const control=createControl(createBridges(),savedCreativeJobs,async()=>!(await readPrivateAlphaKillSwitchState()).killSwitchEngaged);
