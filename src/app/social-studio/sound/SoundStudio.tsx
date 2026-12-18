"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { chime, clipPath, inspectVoice, maxSeconds, mix, rate, roles, wav, type Channel, type Role } from "./mixer";
import styles from "../SocialStudio.module.css";
import s from "./SoundStudio.module.css";

type Props = {clipId: string; onSeek: (seconds: number) => void};
type Track = Channel & {name: string};
const defaults = {dialogue:100, music:35, ambience:25, effects:70};
const roleKeys = Object.keys(roles) as Role[];
const limit = 32 * 1024 * 1024;
const time = (seconds: number) => seconds.toFixed(3) + " s";

export default function SoundStudio({clipId,onSeek}: Props) {
  const path = clipPath(clipId);
  if (!path) return <p role="alert">Choose a saved local clip to edit sound.</p>;
  return <Editor key={clipId} path={path} onSeek={onSeek} />;
}

function Editor({path,onSeek}: {path:string; onSeek:Props["onSeek"]}) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const buffer = useRef<AudioBuffer | null>(null);
  const anchor = useRef(0);
  const lifecycle = useRef<AbortController | null>(null);
  const [tracks,setTracks] = useState<Partial<Record<Role,Track>>>({});
  const [duration,setDuration] = useState(0);
  const [cursor,setCursor] = useState(0);
  const [duck,setDuck] = useState(65);
  const [playing,setPlaying] = useState(false);
  const [busy,setBusy] = useState("");
  const [error,setError] = useState("");
  const [note,setNote] = useState("");
  const [clipError,setClipError] = useState("");
  const [cueIndex,setCueIndex] = useState(0);
  const voice = tracks.dialogue;
  const samples = voice?.channels;
  const offset = voice?.offset ?? 0;
  const analysis = useMemo(() => samples && duration ? inspectVoice({
    channels:samples, offset, role:"dialogue", level:100, muted:false,
  },duration) : null,[samples,offset,duration]);
  const cues = analysis?.cues ?? [];
  const cue = cues[Math.min(cueIndex,cues.length-1)];
  const active = Object.values(tracks).filter(t => !t.muted && t.level > 0 &&
    t.offset < duration * rate && t.offset + t.channels[0].length > 0);
  const ready = duration > 0 && !clipError && !busy;
  const playable = ready && active.length > 0;

  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    const player = video.current;
    const opened = () => {
      if (!player || !player.readyState || controller.signal.aborted) return;
      const length = player.duration;
      if (Number.isFinite(length) && length > 0 && length <= maxSeconds) {
        setDuration(Math.round(length*rate)/rate);
        setClipError("");
      } else setClipError("Choose a clip up to two minutes long.");
    };
    player?.addEventListener("loadedmetadata", opened);
    player?.addEventListener("loadeddata", opened);
    player?.addEventListener("durationchange", opened);
    queueMicrotask(opened);
    return () => {
      controller.abort();
      player?.removeEventListener("loadedmetadata", opened);
      player?.removeEventListener("loadeddata", opened);
      player?.removeEventListener("durationchange", opened);
      player?.pause();
      source.current?.stop();
      source.current = null;
      buffer.current = null;
      void audio.current?.close();
      audio.current = null;
    };
  },[]);

  function context() {
    return audio.current ??= new AudioContext({sampleRate:rate});
  }

  function hush() {
    source.current?.stop();
    source.current?.disconnect();
    source.current = null;
  }

  function pause() {
    video.current?.pause();
    hush();
    setPlaying(false);
  }

  function seek(value:number) {
    pause();
    const target = Math.max(0,Math.min(value,duration));
    if (video.current) video.current.currentTime = target;
    setCursor(target);
    onSeek(target);
  }

  function edit(role:Role, track?:Track) {
    pause();
    buffer.current = null;
    setError("");
    setNote("");
    setTracks(current => {
      const next = {...current};
      if (track) next[role] = track;
      else delete next[role];
      return next;
    });
    if (role === "dialogue" && track?.channels !== voice?.channels) setCueIndex(0);
  }

  async function importTrack(role:Role, file?:File) {
    const signal = lifecycle.current?.signal;
    if (busy || !signal || signal.aborted) return;
    pause();
    setBusy("Reading " + roles[role].toLowerCase() + " locally…");
    setError("");
    setNote("");
    try {
      if (file && (!file.size || file.size > limit)) {
        setError("Choose a non-empty audio file up to 32 MiB.");
        return;
      }
      const ctx = context();
      let bytes: ArrayBuffer;
      if (file) bytes = await file.arrayBuffer();
      else {
        const response = await fetch(path,{mode:"same-origin",redirect:"error",cache:"no-store",signal});
        if (!response.ok || response.headers.get("Content-Type") !== "video/mp4" ||
            Number(response.headers.get("Content-Length")) > 64 * 1024 * 1024) throw Error();
        bytes = await response.arrayBuffer();
      }
      if (signal.aborted) return;
      const decoded = await ctx.decodeAudioData(bytes);
      if (signal.aborted) return;
      if (decoded.length < 1 || decoded.length > maxSeconds * rate ||
          ![1,2].includes(decoded.numberOfChannels) || decoded.sampleRate !== rate) {
        setError("Use mono or stereo audio up to two minutes long.");
        return;
      }
      const channels = Array.from({length:decoded.numberOfChannels},(_,i) => decoded.getChannelData(i));
      edit(role,{role,channels,name:file?.name ?? "Original clip audio",offset:0,muted:false,level:defaults[role]});
    } catch {
      if (!signal.aborted) setError(file ? "Couldn’t decode that file. Try a WAV or MP3." :
        "No readable soundtrack found. Import a separate dialogue file instead.");
    } finally {
      if (!signal.aborted) setBusy("");
    }
  }

  // The muted picture is the clock. Re-cue a single buffer on play, recovery
  // from buffering, or clock drift. Never play both the MP4 audio and the mix.
  function sync(player:HTMLVideoElement) {
    const ctx = audio.current;
    const sound = buffer.current;
    if (!ctx || !sound || player.paused || player.seeking || player.currentTime >= sound.duration) return;
    if (source.current && Math.abs(ctx.currentTime - anchor.current - player.currentTime) < 0.065) return;
    hush();
    const node = ctx.createBufferSource();
    node.buffer = sound;
    node.connect(ctx.destination);
    anchor.current = ctx.currentTime - player.currentTime;
    node.start(0,player.currentTime);
    source.current = node;
  }

  async function preview() {
    const player = video.current;
    const signal = lifecycle.current?.signal;
    if (!playable || !player || !signal) return;
    setError("");
    setBusy("Preparing preview…");
    try {
      const ctx = context();
      await ctx.resume();
      if (signal.aborted) return;
      if (!buffer.current) {
        const {left,right,gain} = mix(active,duration,duck);
        const sound = ctx.createBuffer(2,left.length,rate);
        sound.getChannelData(0).set(left);
        sound.getChannelData(1).set(right);
        buffer.current = sound;
        setNote(gain < 1 ? "Mix level reduced to avoid clipping." : "");
      }
      if (player.ended || player.currentTime >= duration) seek(0);
      await player.play();
    } catch {
      if (!signal.aborted) {
        pause();
        setError("Couldn’t play this mix. Check local audio support and the saved video.");
      }
    } finally {
      if (!signal.aborted) setBusy("");
    }
  }

  function download() {
    pause();
    setError("");
    try {
      const output = mix(active,duration,duck);
      const link = document.createElement("a");
      link.download = "vivienne-mix.wav";
      link.href = URL.createObjectURL(new Blob([wav(output)],{type:"audio/wav"}));
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href),10000);
      setNote("WAV prepared locally." + (output.gain < 1 ? " Mix level reduced to avoid clipping." : ""));
    } catch {
      setError("Couldn’t prepare the WAV. Check your tracks and available memory.");
    }
  }

  function changeCue(index:number) {
    setCueIndex(index);
    seek(cues[index]);
  }

  return <section className={s.editor} aria-label="Voice and sound">
    <div className={styles.row}>
      <h3>Voice &amp; sound</h3>
      <strong className={s.badge}>On this PC</strong>
    </div>
    <p>Load the clip’s soundtrack or add local audio. Edits stay in this tab. Download your mix before leaving.</p>
    <div className={s.monitor}>
      <video className={styles.player} ref={video} muted playsInline preload="auto"
        src={path} aria-label="Local picture for sound sync" disableRemotePlayback
        onError={() => {pause(); setClipError("Can’t open this local clip. Check the saved video.");}}
        onPlaying={e => {setPlaying(true); sync(e.currentTarget);}}
        onPause={() => {hush(); setPlaying(false);}}
        onWaiting={hush} onSeeking={hush}
        onSeeked={e => sync(e.currentTarget)}
        onTimeUpdate={e => {
          const player = e.currentTarget;
          setCursor(player.currentTime);
          if (player.readyState >= 3) sync(player);
        }} />
      <div className={s.panel}>
        <div className={styles.row}>
          <strong>Picture sync</strong>
          <span>{time(cursor)} / {time(duration)}</span>
        </div>
        <div className={s.wave}>
          {analysis ? <svg viewBox="0 0 480 80" preserveAspectRatio="none" role="img" aria-label="Dialogue peaks across the clip">
            {Array.from(analysis.peaks,(value,i) => {
              const size = Math.min(39,Math.max(0.6,value*40));
              return <line key={i} x1={i*2+1} x2={i*2+1} y1={40-size} y2={40+size} stroke="currentColor"/>;
            })}
          </svg> : <span>Add dialogue to see its waveform</span>}
          <i aria-hidden="true" style={{left:(duration ? cursor/duration*100 : 0)+"%"}} />
        </div>
        <input type="range" min={0} max={duration} step={0.001} aria-label="Picture position"
          aria-valuetext={time(cursor)} value={cursor} disabled={!ready}
          onChange={e => seek(e.currentTarget.valueAsNumber)} />
        <div className={styles.actions}>
          <button className={styles.primary} type="button" disabled={!playing && !playable}
            onClick={() => playing ? pause() : void preview()}>{playing ? "Pause mix" : "Preview mix"}</button>
          <button className={styles.secondary} type="button" disabled={!ready || cursor<=0} onClick={() => seek(0)}>To start</button>
          {[-1,1].map(sign => <button key={sign} className={styles.secondary} type="button"
            disabled={!ready} onClick={() => seek(cursor + sign*0.04)}>{sign<0?"−":"+"}40 ms</button>)}
        </div>
        <p>Picture audio is muted. Only the tracks below are heard and exported.</p>
        {voice && <div className={s.panel}>
          <strong>Lip timing</strong>
          <p>Estimated sound starts, not face detection. Seek to a cue, then nudge the dialogue until it matches the mouth.</p>
          {cue === undefined ? <p>No clear onsets in this clip.</p> :
            <div className={styles.actions}>
              <label>Voice cue
                <select value={Math.min(cueIndex,cues.length-1)} disabled={!ready}
                  onChange={e => changeCue(Number(e.target.value))}>
                  {cues.map((value,i) => <option value={i} key={i}>{i+1} · {time(value)}</option>)}
                </select>
              </label>
              <button className={styles.secondary} type="button" disabled={!ready} onClick={() => seek(cue)}>Go to cue</button>
              <button className={styles.secondary} type="button" disabled={!ready}
                onClick={() => edit("dialogue",{...voice,offset:Math.min(Math.round(duration*rate),
                  Math.max(-voice.channels[0].length,voice.offset + Math.round((cursor-cue)*rate)))})}>
                Align cue to picture
              </button>
            </div>}
        </div>}
      </div>
    </div>
    {(clipError || error) && <p role="alert">{clipError || error}</p>}
    <div role="status">{busy || note || (!clipError && !duration ? "Opening local clip…" : "")}</div>
    <div className={styles.row}>
      <h4>Mix tracks</h4>
      <button className={styles.secondary} type="button" disabled={!ready || !!voice}
        onClick={() => void importTrack("dialogue")}>Use clip audio as dialogue</button>
    </div>
    <p>One file per track · mono or stereo · 32 MiB and 2 minutes each. Negative offsets trim the start. The mix ends with the picture.</p>
    <div className={s.tracks}>
      {roleKeys.map(role => {
        const track = tracks[role];
        const label = roles[role];
        const start = track ? track.offset / rate : 0;
        const end = start + (track?.channels[0].length ?? 0)/rate;
        const nudge = (ms:number) => {
          if (!track) return;
          const offset = Math.max(-track.channels[0].length,Math.min(Math.round(duration*rate),Math.round(ms * rate/1000)));
          edit(role,{...track,offset});
        };
        return <section className={s.track} key={role} aria-label={label}>
          <div className={styles.row}>
            <h4>{label}</h4>
            {track && <button className={styles.secondary} type="button" disabled={!ready}
              aria-label={"Remove "+label} onClick={() => edit(role)}>Remove</button>}
          </div>
          {track ? <>
            <span>{track.name} · {time(track.channels[0].length/rate)}</span>
            <div className={s.strip} aria-hidden="true">
              <i style={{left:100*Math.max(0,start)/duration+"%",
                width:100*Math.max(0,Math.min(duration,end)-Math.max(0,start))/duration+"%"}} />
            </div>
            {end<=0 || start>=duration ? <p role="alert">Outside the picture. Adjust the offset.</p> :
              <p>{time(Math.max(0,start))} – {time(Math.min(duration,end))} on picture</p>}
            <label>{label} level · {track.level}%
              <input type="range" min={0} max={200} value={track.level} disabled={!ready}
                onChange={e => edit(role,{...track,level:e.target.valueAsNumber})}/>
            </label>
            <div className={styles.actions}>
              <button type="button" className={styles.segment} aria-pressed={track.muted} disabled={!ready}
                onClick={() => edit(role,{...track,muted:!track.muted})}>Mute {label}</button>
              <button type="button" className={styles.secondary} disabled={!ready}
                aria-label={"Place "+label+" at playhead"} onClick={() => nudge(cursor*1000)}>Place here</button>
            </div>
            <label>{label} offset · {Math.round(start*1000)} ms
              <input type="range" min={-Math.floor(track.channels[0].length*1000/rate)}
                max={Math.floor(duration*1000)} value={Math.round(start*1000)} disabled={!ready}
                aria-valuetext={Math.round(start*1000)+" milliseconds"} onChange={e => nudge(e.target.valueAsNumber)}/>
            </label>
            <div className={styles.actions}>
              {[-10,10].map(ms => <button key={ms} className={styles.secondary} type="button" disabled={!ready}
                aria-label={label+(ms<0?" 10 milliseconds earlier":" 10 milliseconds later")}
                onClick={() => nudge(start*1000+ms)}>{ms<0?"−":"+"}10 ms</button>)}
              <button className={styles.secondary} type="button" disabled={!ready}
                aria-label={"Reset "+label+" offset"} onClick={() => nudge(0)}>Reset</button>
            </div>
          </> : <>
            <label className={s.file}>Import {label}
              <input type="file" accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg" disabled={!ready}
                onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void importTrack(role,file);
                }} />
            </label>
            {role === "effects" && <button className={styles.secondary} type="button" disabled={!ready || cursor>=duration}
              onClick={() => edit("effects",{role,name:"Chime",channels:[chime()],level:70,
                offset:Math.round(cursor*rate),muted:false})}>Add chime at playhead</button>}
          </>}
        </section>;
      })}
    </div>
    <label>Dialogue ducking · {duck}%
      <input type="range" disabled={!ready} min={0} max={100} value={duck}
        onChange={e => {pause(); buffer.current=null; setDuck(e.target.valueAsNumber); setNote("");}}/>
    </label>
    <p>Lowers music and ambience when dialogue is audible. Set to 0% to turn off. Edits pause playback.</p>
    <div className={styles.row}>
      <span>Audio only · 48 kHz stereo · original video unchanged</span>
      <button type="button" disabled={!playable} className={styles.primary} onClick={download}>Download mix (.wav)</button>
    </div>
  </section>;
}
