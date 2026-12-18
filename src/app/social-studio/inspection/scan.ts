import { inspector, samplePlan, type Zones } from "./analysis";

export function clipPath(id: string) {
  if (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) return null;
  return "/api/codexforge/social-clips/" + id + "/video";
}

export class InspectionError extends Error {}

async function registeredVideo(id: string, signal: AbortSignal) {
  const path = clipPath(id);
  if (!path) throw new InspectionError("Choose a registered local clip.");
  const response = await fetch(path, {
    mode: "same-origin", redirect: "error", cache: "no-store", signal,
  });
  const length = Number(response.headers.get("Content-Length"));
  if (response.status !== 200 || response.headers.get("Content-Type") !== "video/mp4" ||
    !Number.isSafeInteger(length) || length <= 0 || length > 64 * 1024 * 1024) {
    await response.body?.cancel();
    throw new InspectionError("Open a registered MP4 up to 64 MB in Saved Clips and try again.");
  }
  const blob = await response.blob();
  if (blob.size !== length) throw new InspectionError("The video was incomplete. Reopen the clip and try again.");
  return blob;
}

function waitFor(video: HTMLVideoElement, event: "loadeddata" | "seeked", signal: AbortSignal, begin: () => void) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { clean(); reject(new InspectionError("The decoder stopped responding. Retry the inspection.")); }, 15000);
    const clean = () => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener("error", fail);
      signal.removeEventListener("abort", fail);
    };
    function ready() { clean(); resolve(); }
    function fail() { clean(); reject(new InspectionError("Could not decode this MP4. Check that it plays in Saved Clips.")); }
    video.addEventListener(event, ready);
    video.addEventListener("error", fail);
    signal.addEventListener("abort", fail);
    try { begin(); } catch { fail(); }
  });
}

export async function scan(id: string, zones: Zones, cancel: AbortSignal,
  progress: (percent: number) => void) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(120_000)]);
  let url: string | undefined;
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    const blob = await registeredVideo(id, signal);
    signal.throwIfAborted();
    url = URL.createObjectURL(blob);
    const source = url;
    await waitFor(video, "loadeddata", signal, () => { video.src = source; });
    const { duration, videoWidth, videoHeight } = video;
    const plan = samplePlan(videoWidth, videoHeight, duration);
    const { width, height, count, step } = plan;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new InspectionError("Local pixel inspection requires a browser with canvas support.");
    const analysis = inspector(width, height, zones);
    // Keep a few small reference frames for placing the three review regions.
    const stills: { image: ImageData; time: number; tracks: ReturnType<typeof analysis.push> }[] = [];
    let extraStills = 0;
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      // Seek inside the interval rather than exactly on a frame boundary.
      await waitFor(video, "seeked", signal, () => { video.currentTime = (i + .5) * step; });
      signal.throwIfAborted();
      context.drawImage(video, 0, 0, width, height);
      const image = context.getImageData(0, 0, width, height);
      const tracks = analysis.push(i * step, image.data);
      const reference = i % Math.ceil(count / 10) === 0;
      if (reference || (tracks.anomaly && extraStills < 8)) {
        if (!reference) extraStills++;
        stills.push({ image, time: i * step, tracks });
      }
      if (i % 4 === 0 || i + 1 === count) progress(Math.round(100 * (i + 1) / count));
    }
    return { ...analysis.finish(), count, step, stills };
  } catch (error) {
    if (signal.aborted) throw new InspectionError("Inspection stopped. Try a shorter clip or check local playback.");
    if (error instanceof InspectionError) throw error;
    throw new InspectionError("Check that this saved MP4 plays locally and is at most 120 seconds and 4K.");
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (url) URL.revokeObjectURL(url);
  }
}
