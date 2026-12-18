import { useEffect, useRef, useState } from "react";
import s from "./Workbench.module.css";

type Notes = { observation:string; camera:string; coverage:string; continuity:string };
type Picture = { frame: string; seconds: number };
export function frameAt(video:HTMLVideoElement | null): Picture | null {
  if (!video || video.readyState < 2 || video.seeking) return null;
  video.pause();
  const canvas = document.createElement("canvas");
  const scale = Math.min(1,448/Math.max(video.videoWidth,video.videoHeight));
  canvas.width = Math.round(video.videoWidth*scale);
  canvas.height = Math.round(video.videoHeight*scale);
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(video,0,0,canvas.width,canvas.height);
  for (const quality of [.86,.74,.58,.4,.25]) {
    const frame = canvas.toDataURL("image/jpeg",quality);
    if (frame.length <= 30023) return {frame,seconds:video.currentTime};
  }
  return null;
}

export function Vision({clipId, capture, apply}: {
  clipId:string; capture:()=>Picture | null; apply?:(v:Omit<Notes,"observation">)=>void;
}) {
  const [review,setReview] = useState<{notes:Notes; seconds:number}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(),[]);
  async function inspect() {
    if (controller.current) return;
    const picture = capture();
    if (!picture || !picture.frame.startsWith("data:image/jpeg;base64,") || picture.frame.length > 30023) {
      setError("Pause on a loaded frame and try again."); return;
    }
    const request = new AbortController();
    controller.current = request;
    setReview(undefined); setError(""); setBusy(true);
    try {
      const response = await fetch("/api/codexforge/social-studio/frame-review", {
        method:"POST",mode:"same-origin",cache:"no-store",redirect:"error",signal:request.signal,
        headers:{"Content-Type":"application/json","X-Vivienne-Review":"frame-v1"},
        body:JSON.stringify({clipId,frame:picture.frame.slice(23)}),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw Error(result.error?.message || "Couldn’t read that frame.");
      if (!request.signal.aborted) setReview({notes:result.notes,seconds:picture.seconds});
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Local review unavailable.");
    } finally { controller.current = null; setBusy(false); }
  }
  return <section className={s.stack} aria-label="Local frame review">
    <div className={s.inline}>
      <button type="button" className={s.button} onClick={() => busy ? controller.current?.abort() : void inspect()}>
        {busy ? "Cancel frame review" : apply ? "Ask local director" : "Inspect current frame with AI"}
      </button>
      <small className={s.soft}>Qwen 3.5 · one still on this PC</small>
    </div>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Reviewing the still on your GPU…</p>}
    {review && <div className={s.stack} role="status">
      <strong>Director’s notes · {review.seconds.toFixed(2)} s</strong>
      <p>{review.notes.observation}</p>
      <p><b>Camera</b> · {review.notes.camera}</p><p><b>Coverage</b> · {review.notes.coverage}</p>
      <p><b>Continuity</b> · {review.notes.continuity}</p>
      {apply && <button type="button" className={s.button} onClick={() => apply({
        camera:review.notes.camera,coverage:review.notes.coverage,continuity:review.notes.continuity,
      })}>Use direction in this shot</button>}
    </div>}
  </section>;
}
