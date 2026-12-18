"use client";

import Link from "@/LocalLink";
import dynamic from "next/dynamic";
import { Component, type ReactNode, useRef, useState } from "react";
import type { SocialStudioCollection } from "@/lib/codexforge/social-studio/production-types";
import type { StudioClipOption } from "@/lib/codexforge/social-studio/clip-binding.server";
import { productionHref, studioEndpoint, useStudioRead } from "../studio-client";
import type { Benchmark } from "./benchmark.server";
import { ShotReview } from "./ShotReview";
import { type Focus, windowFor } from "./realism";
import Preview from "./Preview";
import { Vision, frameAt } from "./Vision";
import s from "./Workbench.module.css";

const Inspector = dynamic(() => import("../inspection/Inspection"));
const Looks = dynamic(() => import("../lookbook/Looks"));
const Director = dynamic(() => import("../director/Director"));
const Timeline = dynamic(() => import("../timeline/Timeline"));
const Sound = dynamic(() => import("../sound/SoundStudio"));

const tools = ["Review","Inspector","Storyboard","Timeline","Sound","Cast & sets","Rendering"] as const;
type Tool = typeof tools[number];

class Panel extends Component<{children:ReactNode}, {failed:boolean}> {
  state = {failed:false};
  static getDerivedStateFromError() { return {failed:true}; }
  render() {
    return this.state.failed ? <p role="alert">This tool couldn’t open. Your original video is safe.
      <button className={s.button} type="button" onClick={() => this.setState({failed:false})}>Try again</button></p> : this.props.children;
  }
}

type WorkbenchProps = { initial?: string; draft: string; benchmark: Benchmark | null };
export function Workbench({ initial, draft, benchmark }: WorkbenchProps) {
  const {data, error, reload} = useStudioRead<SocialStudioCollection>(studioEndpoint);
  const [selected,select] = useState(initial);
  const clip = selected === undefined ? data?.clips[0] : data?.clips.find(c => c.clipId === selected);
  const owner = clip && data?.productions.find(p => p.clipId === clip.clipId);
  const dirty = useRef(false);
  function choose(id:string) {
    if (dirty.current && !window.confirm("Switch clips? Save your notes, cut and mix first. Unsaved edits in this workspace will close.")) return;
    dirty.current = false;
    select(id);
    const url = new URL(location.href);
    url.searchParams.set("clip",id);
    window.history.replaceState(null,"",url);
  }
  return <section className={s.studio} aria-label="Creative Studio">
    <header className={s.spread}>
      <div><div className={s.kicker}>Vivienne  /  Social Studio</div><h1>Creative Studio</h1></div>
      <nav className={s.inline} aria-label="Production links">
        <Link className={s.link} prefetch={false} href="/unreal">Plan a film</Link>
        <Link className={s.link} prefetch={false} href={owner ? productionHref(owner.id) : "/social-studio"}>{owner ? "Production" : "Social Studio"}</Link>
        <Link className={s.button} prefetch={false} href={"/social-studio/manage"+(draft ? "?draft="+draft : "")}>{draft ? "Back to draft" : "Post drafts"}</Link>
      </nav>
    </header>
    {error ? <p role="alert">{error} <button type="button" className={s.button} onClick={reload}>Retry</button></p> :
      !data ? <p role="status">Finding saved videos…</p> : !data.clips.length ?
      <div className={s.box}><h2>Start your first film</h2><p>Bring a saved clip here to inspect frames, plan shots and edit sound.</p>
        <Link className={s.link} prefetch={false} href="/social-studio?new=video">Plan a video</Link></div> :
      <>
        <div className={s.source}>
          <label className={s.label}>Saved video
            <select className={s.select} value={clip?.clipId || ""} onChange={e => choose(e.target.value)}>
              {!clip && <option value="" disabled>Choose a saved video</option>}
              {data.clips.map((c,i) => <option key={c.clipId} value={c.clipId}>{i+1}. {c.title}</option>)}
            </select>
          </label>
          <span className={s.soft}>{!clip ? "The requested video is unavailable." :
            owner ? "Linked to production · review only" : "Separate clip · drafts unchanged"}</span>
        </div>
        {clip && <Session key={clip.clipId} clip={clip} clips={data.clips} benchmark={benchmark} dirty={() => {dirty.current=true;}} />}
      </>}
  </section>;
}

function Session({clip, clips, benchmark, dirty}: {clip: StudioClipOption; clips: StudioClipOption[]; benchmark: Benchmark | null; dirty: () => void}) {
  const [tool, setTool] = useState<Tool>("Review");
  const [visited, setVisited] = useState<Set<Tool>>(() => new Set(["Review"]));
  const [duration,setDuration] = useState(0);
  const [loop,setLoop] = useState<{focus:Focus; range:[number,number]} | null>(null);
  const [notice,setNotice] = useState("");
  const media = useRef<HTMLVideoElement>(null);
  const pending = useRef<number | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const separate = tool === "Sound" || tool === "Timeline";
  function stop() {
    media.current?.pause();
    setLoop(null);
  }
  function seek(seconds:number) {
    const v = media.current;
    if (!v || !Number.isFinite(seconds)) return;
    stop();
    if (v.readyState === 0) pending.current = seconds;
    else v.currentTime = Math.min(v.duration, Math.max(0,seconds));
    if (!separate && v.getBoundingClientRect().bottom < 90) v.scrollIntoView({block:"center"});
  }
  function start(focus:Focus) {
    const v = media.current;
    if (!v || !duration) return;
    const range = windowFor(clip.sha256,focus,v.currentTime,duration);
    if (!range) return;
    setNotice("");
    v.currentTime = range[0];
    v.playbackRate = .5;
    setLoop({focus,range});
    void v.play().catch(() => { setNotice("Press Play to start the loop."); });
    if (v.getBoundingClientRect().bottom < 120) v.scrollIntoView({block:"center"});
  }
  function open(next:Tool) {
    if (next === tool) return;
    stop(); setNotice("");
    area.current?.querySelectorAll("video,audio").forEach(v => (v as HTMLMediaElement).pause());
    setVisited(prev => new Set([...prev,next]));
    setTool(next);
  }
  const props = {clipId:clip.clipId,onSeek:seek};
  return <>
    <nav className={s.nav} aria-label="Creative tools">
      {tools.map(item => <button key={item} type="button" aria-pressed={tool === item} onClick={() => open(item)}>{item}</button>)}
    </nav>
    <div className={separate ? s.full : s.workspace}>
      <div className={s.sticky} hidden={separate}>
        <Preview media={media} clip={clip} clips={clips} loop={loop?.range ?? null} stopLoop={stop}
          onSeek={seek} onReady={value => {
            setDuration(value);
            if (value && pending.current !== null) {seek(pending.current); pending.current = null;}
          }} />
        {notice && <p role="status">{notice}</p>}
      </div>
      <div ref={area} className={s.panels} onChangeCapture={dirty} onPlayCapture={e => {
        if (e.target instanceof HTMLMediaElement && e.target.closest("[hidden]")) e.target.pause();
      }}>
        {tools.map(item => visited.has(item) && <div key={item} hidden={item !== tool}><Panel>
          {item === "Review" ? <ShotReview clip={clip} looping={loop?.focus ?? null} loop={start} stop={stop} seek={seek} ready={duration>0}
            getTime={() => media.current?.currentTime || 0}/> :
            item === "Inspector" ? <div className={s.stack}><Inspector {...props}/><div className={s.box}>
              <h3>Look closer</h3><p className={s.soft}>Pause on a hand, a prop or a reflection. The local director examines the selected video, even in split view.</p>
              <Vision clipId={clip.clipId} capture={() => { stop(); return frameAt(media.current); }}/>
            </div></div> : item === "Storyboard" ? <Director {...props} sha256={clip.sha256}/> :
            item === "Cast & sets" ? <Looks {...props}/> : item === "Timeline" ? <Timeline {...props} visible={tool === item}/> :
            item === "Sound" ? <Sound {...props}/> : <Rendering result={benchmark}/>}
        </Panel></div>)}
      </div>
    </div>
  </>;
}

function Rendering({result}: {result:Benchmark | null}) {
  return <section className={s.box}>
    <h2>Local rendering</h2>
    {!result ? <p>No completed two-card benchmark on this PC yet.</p> : <>
      <p>Two Wan previews · {result.width} × {result.height} · {result.frames} frames each</p>
      <div className={s.tiles}>
        {[["One GPU",result.serial],["Two GPUs",result.dual]].map(([title, t]) =>
          <div key={title} className={s.tile}><span>{title}</span><strong>{Number(t).toFixed(2)} s</strong>
            <progress value={Number(t)} max={Math.max(result.serial,result.dual)} aria-label={title+" time"} /></div>)}
      </div>
      <p>{result.equal ? "Both outputs matched byte for byte." : "The outputs differed. Check both before choosing."}</p>
      <p className={s.soft}>{result.equal && result.serial <= result.dual ? "Use one GPU for short previews on this PC. " : ""}
        These times include model loading. Longer shots need their own comparison.</p>
    </>}
    <Link className={s.link} href="/social-studio" prefetch={false}>Open production and design reviews</Link>
  </section>;
}
