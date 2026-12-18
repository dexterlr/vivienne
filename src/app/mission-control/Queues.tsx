"use client";
import { LocalAnchor } from "@/LocalLink";
import { useEffect, useRef, useState } from "react";
import { jobs } from "@/lib/codexforge/local-jobs/analysis";
import { channelName, isQueue, type QueueSnapshot } from "@/lib/codexforge/mission-control/queues";
import s from "./control.module.css";

type Receipt = QueueSnapshot & { seen:number };
export default function Queues(){
  const port=useRef<BroadcastChannel|null>(null);
  const [offline,setOffline]=useState(false);
  const [pending,setPending]=useState("");
  const [confirm,setConfirm]=useState("");
  const [issue,setIssue]=useState("");
  const [snapshots,setSnapshots]=useState<Receipt[]>([]);
  useEffect(()=>{
    let bc:BroadcastChannel;
    try{bc=new BroadcastChannel(channelName);}catch{queueMicrotask(()=>setOffline(true));return;}
    port.current=bc;
    bc.onmessage=({data})=>{
      if(data?.type==="closed")setSnapshots(rows=>rows.filter(row=>row.owner!==data.owner));
      if(!isQueue(data))return;
      setPending(key=>{
        const [owner,rev]=key.split("/");
        return data.owner===owner && data.revision>Number(rev)?"":key;
      });
      const seen=Date.now();
      setSnapshots(rows=>{
        const previous=rows.find(row=>row.owner===data.owner);
        const next={...data,seen};
        if(previous && previous.revision>data.revision)return rows;
        return previous?rows.map(row=>row.owner===data.owner?next:row):[...rows,next];
      });
    };
    const inspect=()=>{
      setSnapshots(rows=>rows.filter(row=>Date.now()-row.seen<15000));
      bc.postMessage({type:"inspect"});
    };
    inspect();
    const id=setInterval(inspect,4000);
    return ()=>{clearInterval(id);port.current=null;bc.close();};
  },[]);
  useEffect(()=>{
    if(!pending)return;
    const timer=setTimeout(()=>{setIssue("No new status received. Check the original jobs tab.");setPending("");},4000);
    return ()=>clearTimeout(timer);
  },[pending]);
  function send(q:Receipt,action:"pause"|"resume"|"cancel",job?:string){
    if(!port.current||pending)return;
    setIssue("");setConfirm("");setPending(q.owner+"/"+q.revision);
    port.current.postMessage({type:"control",owner:q.owner,revision:q.revision,action,job});
  }
  return <section className={s.card}>
    <div className={s.row}><h2>Local queues</h2><LocalAnchor href="/local-jobs" target="_blank" rel="noreferrer">Open Local jobs ↗</LocalAnchor></div>
    <p>Keep the jobs tab open in this browser. Pausing stops the worker and resumes its job from the beginning.</p>
    {offline?<p role="alert">Cross-tab controls are unavailable. Manage each queue in its own tab.</p>:
      !snapshots.length?<p className={s.empty}>No Local jobs tabs reporting.</p>:snapshots.map((q,i)=>
      <div className={s.item} key={q.owner}>
        <div className={s.row}><strong>Queue {i+1} · {q.paused?"Paused":q.running?"Running":q.waiting?"Waiting for resources":q.items.length?"Queued":"Idle"}</strong>
          {(q.paused||q.items.length>0)&&<button disabled={!!pending} onClick={()=>send(q,q.paused?"resume":"pause")}>{q.paused?"Resume":"Pause"}</button>}
        </div>
        {q.items.map((item,index)=>{
          const key=q.owner+"/"+q.revision+"/"+item.id;
          return <div className={s.row} key={item.id}>
            <span>{index+1}. {jobs[item.kind]}</span>
            {confirm===key?<div className={s.actions}>
              <button disabled={!!pending} onClick={()=>send(q,"cancel",item.id)}>Confirm stop</button>
              <button onClick={()=>setConfirm("")}>Keep job</button>
            </div>:<button disabled={!!pending} onClick={()=>setConfirm(key)}>Stop job</button>}
          </div>;
        })}
      </div>)}
    <span role="status">{pending?"Waiting for queue status…":issue}</span>
  </section>;
}
