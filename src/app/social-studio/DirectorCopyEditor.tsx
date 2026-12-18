"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { CreateProduction, ProductionView } from "@/lib/codexforge/social-studio/production-types";
import type { SocialBrief } from "@/lib/codexforge/social-studio/social-studio";
import { planTransfer, type PostSource, type Transfer } from "@/lib/codexforge/creative-director/social-copy";
import { directorReviewPath } from "@/lib/codexforge/creative-director/review-link";
import { BriefEditor } from "./BriefEditor";
import { productionHref, studioEndpoint, studioRequest, platformLabel } from "./studio-client";
import styles from "./SocialStudio.module.css";

async function readCopy(source:PostSource, signal:AbortSignal) {
  const reply = await studioRequest<{draft:unknown}>("/api/codexforge/creative-director","POST",
    {action:"open",id:source.plan},signal);
  const copy=planTransfer(source,reply.draft);
  if(!copy)throw Error("This plan or its approval changed. Review the latest revision in Creative Director.");
  return copy;
}

export function DirectorCopyEditor({source}:{source:PostSource | null}) {
  const router=useRouter();
  const [initial,setInitial]=useState<Transfer | null>(null);
  const [problem,setProblem]=useState("");
  useEffect(()=>{
    if(!source)return;
    const controller=new AbortController();
    queueMicrotask(()=>{
      if (controller.signal.aborted)return;
      void readCopy(source,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])).then(brief=>{
        if(!controller.signal.aborted)setInitial(brief);
      }).catch(()=>{
        if(!controller.signal.aborted)setProblem("This approved revision couldn’t be verified. Check the plan and reopen the post from there.");
      });
    });
    return ()=>controller.abort();
  },[source]);
  const back=source?directorReviewPath({id:source.plan,revision:Number(source.revision)}):"/unreal#creative-director";
  async function save(brief:SocialBrief,key:string){
    if(!source || !initial)return;
    const current=await readCopy(source,AbortSignal.timeout(15000));
    if(JSON.stringify(current)!==JSON.stringify(initial))
      throw Error("The source plan changed. Your edits are still here. Check Creative Director before saving.");
    const body:CreateProduction={requestKey:key,brief};
    const result=await studioRequest<{production:ProductionView}>(studioEndpoint,"POST",body);
    router.replace(productionHref(result.production.id));
  }
  return <div className={styles.studio}>
    <header className={styles.intro}><h1>Post from Creative Director</h1>
      <LocalAnchor className={styles.textLink} href={back} target="_blank" rel="noreferrer">Review source plan ↗</LocalAnchor>
    </header>
    {!source||problem ? <p role="alert" className={styles.error}>{problem||"This post link is incomplete. Choose a post in Creative Director."}</p>
    : !initial ? <p role="status">Checking the approved copy…</p>
    : <>
      <div className={styles.panel}>
        <strong>Unsaved copy · {platformLabel(initial.post.post.platform)} · Plan revision {source.revision}</strong>
        <p>Save a separate local draft. The original stays unchanged. Review the visuals before rendering. Nothing will be posted.</p>
        {initial.issue && <p role="status">Only post text can be copied from this plan. {initial.issue}</p>}
      </div>
      <BriefEditor firstSection="post" initial={initial.post} designCopy={initial.design} onSave={save} onCancel={()=>router.push("/social-studio")} />
    </>}
  </div>;
}
