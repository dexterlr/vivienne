import { cutLength, timingIssue, type SocialBrief, type CaptionTime } from "./social-studio";

type Video = SocialBrief["video"];

/** A rough reading pass when no speech timings exist. Never override an author's cues. */
export function suggestTimings(video: Video): CaptionTime[] | null {
  if (video.captionTimes || !video.captions.length || video.captions.length > 20 ||
      video.captions.some(line => line.length > 280 || !line.trim()) ||
      video.shots.some(s => !Number.isFinite(s.durationSeconds) || s.durationSeconds < 0.1 || s.durationSeconds > 120)) return null;
  const total = cutLength(video.shots);
  if (total < video.captions.length * 500) return null;
  const weights = video.captions.map(line => Array.from(line.trim()).length);
  const sum = weights.reduce((a,b) => a+b, 0);
  const remaining = total - weights.length * 500;
  let cumulative = 0, previous = 0;
  const captionTimes = weights.map((weight, i) => {
    cumulative += weight;
    const startMs = previous;
    previous = (i+1)*500 + Math.round(remaining*cumulative/sum);
    return {startMs, endMs:previous};
  });
  return timingIssue({...video,captionTimes}) ? null : captionTimes;
}

function stamp(ms: number) {
  const clock = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];
  return clock.map(n => String(n).padStart(2, "0")).join(":") + "," + String(ms % 1000).padStart(3, "0");
}

// Escape subtitle markup. Line breaks in a Director cue are preserved.
export function subtitles(times: CaptionTime[], lines: string[]) {
  return times.map(({ startMs, endMs }, i) => {
    const text = lines[i].replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    return [i + 1, stamp(startMs) + " --> " + stamp(endMs), text, ""].join("\n");
  }).join("\n");
}

export function cutPreview(video: Video) {
  if (!video.shots.length || video.shots.some(s => !Number.isFinite(s.durationSeconds) ||
    s.durationSeconds < 0.1 || s.durationSeconds > 120)) return null;
  let total = 0;
  const shots = video.shots.map(shot => {
    const start = total;
    total += Math.round(shot.durationSeconds * 1000);
    return { start, end: total, description: shot.description };
  });
  const issue = timingIssue(video);
  const times = !issue && video.captionTimes;
  const cues = times ? times.map((t, i) => ({ ...t, text: video.captions[i] })) : [];
  // This is a reading-speed prompt for human review, not a quality score.
  const fast = cues.flatMap((cue,i) =>
    Array.from(cue.text.trim()).length * 1000 > 20 * (cue.endMs - cue.startMs) ? [i+1] : []);
  return { total, shots, cues, issue, fast, srt: times ? subtitles(times, video.captions) : null };
}
