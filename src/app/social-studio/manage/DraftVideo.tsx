"use client";

import Link from "@/LocalLink";
import { useState } from "react";
import type { StudioClipBinding } from "@/lib/codexforge/social-studio/clip-binding.server";
import s from "./Manager.module.css";

export function DraftVideo({clip, title, draft}: {clip: StudioClipBinding; title: string; draft: string}) {
  const [failed, setFailed] = useState(false);
  const [info, setInfo] = useState("");
  const [attempt, setAttempt] = useState(0);
  const id = encodeURIComponent(clip.clipId);
  return <div className={s.media}>
    {failed ? <div className={s.notice} role="alert">
      <p>Couldn’t play the attached video. Your draft is still saved.</p>
      <button type="button" className={s.secondary} onClick={() => {
        setInfo(""); setFailed(false); setAttempt(n => n + 1);
      }}>Retry video</button>
    </div> : <video key={attempt} className={s.video} aria-label={"Draft video for " + title}
      src={"/api/codexforge/social-clips/" + id + "/video"} preload="auto" playsInline controls
      onError={() => setFailed(true)} onLoadedMetadata={({currentTarget: v}) => {
        if (Number.isFinite(v.duration)) setInfo(Number(v.duration.toFixed(2)) + " s · " + v.videoWidth + " × " + v.videoHeight);
      }} />}
    <div className={s.mediaMeta}>
      <span>{failed ? "Video unavailable" : info || "Attached video"}</span>
      <Link prefetch={false} className={s.link} href={"/clips/" + id}>Open clip</Link>
    </div>
    <Link prefetch={false} className={s.studioLink} href={"/social-studio/workbench?clip="+id+"&draft="+encodeURIComponent(draft)}>Open Creative Studio <span aria-hidden="true">↗</span></Link>
  </div>;
}
