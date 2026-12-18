import { useEffect, useRef, useState, type RefObject } from "react";
import { clipUrl, comparisons, measuredCuts } from "./realism";
import type { StudioClipOption } from "@/lib/codexforge/social-studio/clip-binding.server";
import s from "./Workbench.module.css";

type Props = {
  clip: StudioClipOption; clips: StudioClipOption[];
  media: RefObject<HTMLVideoElement | null>; onSeek: (time: number) => void;
  onReady: (duration: number) => void; stopLoop: () => void;
  loop: [number, number] | null;
};

function updateRate(video: HTMLVideoElement, rate: number) { video.playbackRate = rate; }
function rewind(video: HTMLVideoElement, time: number) { video.currentTime = time; }

function Comparison({ id, media, split }: Pick<Props, "media"> & {id: string; split: number}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("Loading comparison…");
  useEffect(() => {
    const a = media.current, b = ref.current;
    if (!a || !b) return;
    function sync() {
      if (!a || !b || !b.readyState || !a.readyState) return;
      if (a.currentTime >= b.duration) {
        b.pause(); setMessage("Comparison ends here"); return;
      }
      setMessage("");
      b.playbackRate = a.playbackRate;
      if (a.paused || a.seeking || a.readyState < 3) b.pause();
      if (Math.abs(b.currentTime - a.currentTime) > (b.paused ? .002 : .065)) b.currentTime = a.currentTime;
      if (!a.paused && !a.seeking && a.readyState >= 3 && b.paused) {
        void b.play().catch(e => { if (e.name !== "AbortError") setMessage("Pause to compare stills."); });
      }
    }
    const events = ["timeupdate","seeked","seeking","pause","playing","ratechange","waiting","loadeddata"];
    events.forEach(event => a.addEventListener(event, sync));
    b.addEventListener("loadedmetadata", sync);
    sync();
    return () => {
      b.pause();
      events.forEach(event => a.removeEventListener(event, sync));
      b.removeEventListener("loadedmetadata", sync);
    };
  }, [id, media]);
  return <>
    <video ref={ref} className={s.compare} src={clipUrl(id)} playsInline muted preload="auto"
      aria-label="Comparison video, muted" onError={() => setMessage("Comparison video unavailable.")}
      style={{clipPath:"inset(0 0 0 "+split+"%)",visibility:message ? "hidden":"visible"}} />
    {message ? <span className={s.toast} role="status">{message}</span> :
      <div className={s.line} style={{left:split+"%"}} />}
  </>;
}

export default function Preview({ clip, clips, media, onSeek, onReady, stopLoop, loop }: Props) {
  const options = comparisons(clip, clips);
  const [other,setOther] = useState("");
  const [split,setSplit] = useState(50);
  const [time,setTime] = useState(0);
  const [speed,setSpeed] = useState(1);
  const [error,setError] = useState("");
  const [playing,setPlaying] = useState(false);
  const [duration,setDuration] = useState(0);
  const step = measuredCuts.has(clip.sha256) ? 1/24 : .04;
  const move = (d: number) => onSeek((media.current?.currentTime ?? 0) + d);
  useEffect(() => {
    const v = media.current;
    if (!v) return;
    updateRate(v, loop ? .5 : speed);
    if (!loop) return;
    const [start,end] = loop;
    let frame = 0;
    const tick = () => {
      if (v.currentTime >= end || v.currentTime < start - .01) {
        const resume = v.ended;
        rewind(v, start);
        if (resume) void v.play().catch(() => setError("Press play to continue."));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [loop, media, speed]);
  return <section className={s.viewer} aria-label="Video monitor">
    <div className={s.screen}>
      <video controls={!other} ref={media} playsInline preload="auto" src={clipUrl(clip.clipId)}
        aria-label={"Preview " + clip.title} onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
        onSeeked={e => setTime(e.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onLoadedMetadata={e => { setError(""); setDuration(e.currentTarget.duration); onReady(e.currentTarget.duration); }}
        onError={() => {onReady(0); setDuration(0); setError("This video couldn’t be read. Check the saved clip.");}} />
      {other && <Comparison key={other} id={other} media={media} split={split} />}
    </div>
    <div className={s.transport}>
      <button type="button" className={s.button} onClick={() => move(-step)} disabled={!duration}
        aria-label={step === .04 ? "Back 40 milliseconds" : "Previous frame"}>‹</button>
      <button type="button" className={s.button} disabled={!duration} onClick={() => {
        const v = media.current;
        if (!v) return;
        if (v.paused) void v.play().catch(() => setError("Playback couldn’t start. Try again."));
        else v.pause();
      }}>{playing ? "Pause" : "Play"}</button>
      <button type="button" className={s.button} onClick={() => move(step)} disabled={!duration}
        aria-label={step === .04 ? "Forward 40 milliseconds" : "Next frame"}>›</button>
      <output>{time.toFixed(2)} s</output>
      <select aria-label="Playback speed" className={s.select} value={loop ? .5 : speed}
        onChange={e => {stopLoop(); setSpeed(Number(e.target.value));}}>
        {[.25,.5,1,1.5].map(rate => <option value={rate} key={rate}>{rate}×</option>)}
      </select>
    </div>
    {error && <p role="alert">{error}</p>}
    {loop && <button type="button" className={s.button} onClick={stopLoop}>Stop loop · {loop[0].toFixed(2)} – {loop[1].toFixed(2)} s</button>}
    {options.length > 0 && <label className={s.label}>Compare versions
      <select className={s.select} aria-label="Compare versions" value={other} onChange={e => setOther(e.target.value)}>
        <option value="">Selected clip only</option>
        {options.map((c, i) => <option key={c.clipId} value={c.clipId}>{i+1}. {c.title}</option>)}
      </select>
    </label>}
    {other && <>
      <label className={s.label}>Left · selected clip &nbsp; / &nbsp; Right · comparison
        <input type="range" value={split} min={0} max={100} onChange={e => setSplit(+e.target.value)} aria-label="Comparison split" />
      </label>
      <label className={s.label}>Playhead · {time.toFixed(2)} / {duration.toFixed(2)} s
        <input type="range" value={time} max={duration || 1} step={.001} onChange={e => onSeek(+e.target.value)} aria-label="Seek both videos" />
      </label>
    </>}
  </section>;
}
