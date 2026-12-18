import { useEffect, useRef } from "react";
import type { TrialResults } from "@/lib/codexforge/model-checks/token-results.server";
import s from "./efficiency.module.css";

const n=new Intl.NumberFormat("en-GB");
const dayLabel=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",day:"numeric",month:"long",year:"numeric"});

function Pair({pair, label, fullName}:{pair:TrialResults["first"];label:string;fullName:string}) {
  if (!pair) return <div className={s.pair}><h3>{label}</h3><p>No complete, verified pair of token counts.</p></div>;
  const {full,compact,percent}=pair;
  const max=Math.max(full.total,compact.total);
  const delta=percent===null?"Quality check failed":percent===0?"No measurable difference":
    Math.abs(percent)+"% "+(percent>0?"fewer":"more")+" tokens";
  return <div className={s.pair}>
    <h3>{label}</h3>
    <strong>{delta}</strong>
    {([ [fullName,full],["Vivienne",compact] ] as const).map(([name,row])=>
      <div key={name} className={s.sample}>
        <div><span>{name}</span><b>{n.format(row.total)} tokens</b></div>
        <div className={s.track} aria-hidden="true"><span style={{width:(100*row.total/max)+"%"}}/></div>
        <small>{row.correct}/10 correct · {n.format(row.input)} in · {n.format(row.output)} out</small>
      </div>)}
    {!pair.matched&&<p>A score was below 10/10. This run can’t establish savings at full accuracy.</p>}
  </div>;
}

function Cloud({cloud}:{cloud:TrialResults["cloud"]}) {
  if(cloud.state==="complete")return <Pair label="GPT Sol" fullName="Direct GPT" pair={cloud.pair}/>;
  const day="day" in cloud ? dayLabel.format(new Date(cloud.day)) : "";
  const detail={
    waiting:"Waiting for the allowance reset on "+day+".",
    due:"The comparison window is "+day+". No complete result is saved yet.",
    expired:"The "+day+" window passed without a saved pair.",
    missing:"No paired test is saved here.",
    incomplete:"A test started without two verified results. Check usage before repeating it.",
    unavailable:"The saved comparison couldn’t be verified for this account.",
  }[cloud.state];
  const label={waiting:"Awaiting reset",due:"Awaiting results",expired:"Window closed",missing:"No test yet",
    unavailable:"Check unavailable",incomplete:"Incomplete test"}[cloud.state];
  return <div className={s.pair}><h3>Direct GPT vs Vivienne</h3><strong>{label}</strong>
    <p>{detail}</p><p>Local measurements don’t establish GPT savings.</p>
  </div>;
}

export default function TokenComparison({trial}:{trial:TrialResults}) {
  const ref=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(window.location.hash==="#token-comparison")ref.current?.focus();
  },[]);
  return <section ref={ref} tabIndex={-1} className={s.card} id="token-comparison" aria-labelledby="token-heading">
    <h2 id="token-heading">Does shorter context save tokens?</h2>
    <p>Each test uses the same ten sample questions. Only the amount of chat history changes.</p>
    <div className={s.pairs}>
      <Cloud cloud={trial.cloud}/>
      <Pair label="Local 120B" fullName="Full history" pair={trial.first}/>
      <Pair label="Local 120B · reverse order" fullName="Full history" pair={trial.repeat}/>
    </div>
    <p className={s.muted}>Each bar compares total input and output tokens within one pair. The second local test ran Vivienne first. These samples use fictional messages. Refresh reads saved results without calling a model.</p>
  </section>;
}
