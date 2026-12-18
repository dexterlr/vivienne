import { clipIdPattern } from "./shot-plan";

function waitFor(video: HTMLVideoElement, event: string, signal: AbortSignal, start: () => void) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new Error("Canceled")); return; }
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener("error", failed);
      signal.removeEventListener("abort", failed);
    };
    const ready = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error("The local clip could not be decoded.")); };
    const timer = setTimeout(failed, 12000);
    video.addEventListener(event, ready);
    video.addEventListener("error", failed);
    signal.addEventListener("abort", failed, { once: true });
    try { start(); } catch { failed(); }
  });
}

async function withVideo<T>(clipId: string, signal: AbortSignal, frames: boolean, work: (video: HTMLVideoElement) => Promise<T>) {
  if (!clipIdPattern.test(clipId)) throw Error("Invalid saved clip.");
  const video = document.createElement("video");
  video.preload = frames ? "auto" : "metadata";
  video.muted = true;
  video.playsInline = true;
  try {
    await waitFor(video, frames ? "loadeddata" : "loadedmetadata", signal, () => {
      video.src = "/api/codexforge/social-clips/" + clipId + "/video";
      video.load();
    });
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) throw Error("Missing video metadata.");
    return await work(video);
  } finally { video.removeAttribute("src"); video.load(); }
}

export function readDuration(clipId: string, signal: AbortSignal) {
  return withVideo(clipId, signal, false, async video => Math.floor(video.duration * 1000));
}

export async function sampleFrames(clipId: string, times: readonly number[], signal: AbortSignal, received: (ms: number, url: string) => void) {
  await withVideo(clipId, signal, true, async video => {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw Error("Frame preview unavailable.");
    for (const ms of times) {
      if (signal.aborted) return;
      if (!Number.isSafeInteger(ms) || ms < 0 || ms / 1000 >= video.duration) throw Error("Frame outside clip.");
      if (ms / 1000 !== video.currentTime) {
        await waitFor(video, "seeked", signal, () => { video.currentTime = ms / 1000; });
      }
      if (signal.aborted) return;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", 0.8);
      if (!url.startsWith("data:image/jpeg;")) throw Error("Frame capture unavailable.");
      received(ms, url);
    }
  });
}
