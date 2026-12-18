import type { LocalQueue, QueueView } from "../local-jobs/queue";
import { jobs, type Kind } from "../local-jobs/analysis";

export const channelName = "vivienne.jobs.1";
export type QueueSnapshot = {
  type:"queue"; owner:string; revision:number; paused:boolean; running:boolean; waiting:boolean;
  items: {id:string; kind:Kind}[];
};
type Command = {type:"control"; owner:string; revision:number; action:"pause"|"resume"|"cancel"; job?:string};
type Port = Pick<BroadcastChannel, "onmessage"|"postMessage"|"close">;
const validId = (v:unknown) => typeof v==="string" && /^[a-f0-9-]{36}$/iu.test(v);
export function isQueue(v:unknown):v is QueueSnapshot {
  if(!v || typeof v!=="object")return false;
  const item = v as QueueSnapshot;
  return item.type==="queue" && validId(item.owner) && Number.isSafeInteger(item.revision) && item.revision>0 &&
    [item.paused,item.running,item.waiting].every(value=>typeof value==="boolean") &&
    Array.isArray(item.items) && item.items.length<=8 &&
    item.items.every(row=>row && validId(row.id) && typeof row.kind==="string" && Object.hasOwn(jobs,row.kind));
}

// The queue owner is the only writer. No filenames, data, prompts or job
// results are shared. A command is valid for one observed revision only.
export function publishQueue(port:Port, queue:Pick<LocalQueue,"pause"|"resume"|"cancel">, owner=crypto.randomUUID()){
  let state:QueueSnapshot|undefined;
  let prior="",revision=0;
  port.onmessage=({data})=>{
    if(!state||!data)return;
    if(data.type==="inspect"){port.postMessage(state);return;}
    const cmd=data as Command;
    if(cmd.type!=="control" || cmd.owner!==owner)return;
    if(cmd.revision!==state.revision){port.postMessage(state);return;}
    const cancel=cmd.action==="cancel" && state.items.some(item=>item.id===cmd.job);
    const pause=cmd.action==="pause" && !state.paused && state.items.length>0;
    const resume=cmd.action==="resume" && state.paused;
    if(!cancel&&!pause&&!resume)return;
    state=undefined;
    prior="";
    if(cancel)queue.cancel(cmd.job!);
    else if(pause)queue.pause();
    else queue.resume();
  };
  return {
    update(view:QueueView){
      const metadata={running:view.running,paused:view.paused,waiting:Boolean(view.waiting),
        items:view.items.map(({id,kind})=>({id,kind}))};
      const key=JSON.stringify(metadata);
      if(prior===key)return;
      prior=key;
      state={type:"queue",owner,revision:++revision,...metadata};
      port.postMessage(state);
    },
    close(){port.postMessage({type:"closed",owner});port.onmessage=null;port.close();}
  };
}
