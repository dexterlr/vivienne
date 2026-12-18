import { box, motionReview } from "./motion";

// Operates on downscaled RGBA samples only. Coordinates are fractions of the image.
export type Point = { x: number; y: number };
export const defaults = {
  Face: { x: .5, y: .28 }, Hand: { x: .38, y: .62 }, Tool: { x: .62, y: .56 },
};
export type Zones = typeof defaults;
export const zoneNames = Object.keys(defaults) as (keyof Zones)[];
export { box };
export type Finding = { time: number; label: string; detail: string };
export const maxFindings = 60;

export function samplePlan(width: number, height: number, duration: number) {
  if (![width, height, duration].every(Number.isFinite) || Math.min(width, height) < 32 ||
    Math.max(width, height) > 4096 || width * height > 4096 * 2160 || duration < .125 || duration > 120) {
    throw new Error("Use a clip between 0.125 and 120 seconds, up to 4K.");
  }
  const scale = Math.min(1, 160 / Math.max(width, height));
  if (Math.min(width, height) * scale < 16) throw new Error("Unsupported aspect ratio.");
  const count = Math.min(480, Math.ceil(duration * 24));
  return { width: Math.round(width * scale), height: Math.round(height * scale), count, step: duration / count };
}

type Frame = { time: number; luma: Uint8Array; pixels: Uint8ClampedArray };
function frame(time: number, pixels: Uint8ClampedArray): Frame {
  const luma = new Uint8Array(pixels.length / 4);
  for (let i = 0; i < luma.length; i++) {
    const p = i * 4;
    luma[i] = (54 * pixels[p] + 183 * pixels[p + 1] + 19 * pixels[p + 2]) >> 8;
  }
  return { time, luma, pixels };
}

// Use largest channel difference so equally bright colour cuts do not look frozen.
function difference(a: Frame, b: Frame) {
  let total = 0, changed = 0, light = 0;
  for (let i = 0; i < a.luma.length; i++) {
    const j = 4 * i;
    const delta = Math.max(Math.abs(a.pixels[j] - b.pixels[j]),
      Math.abs(a.pixels[j + 1] - b.pixels[j + 1]), Math.abs(a.pixels[j + 2] - b.pixels[j + 2]));
    total += delta;
    if (delta > 24) changed++;
    light += b.luma[i] - a.luma[i];
  }
  const n = a.luma.length;
  return { mean: total / n, fraction: changed / n, light: light / n };
}

// Best luma match across small translations discounts ordinary subject movement.
function patchError(a: Frame, b: Frame, w: number, h: number, at: Point) {
  const left = Math.max(2, Math.round((at.x - box.x) * w));
  const top = Math.max(2, Math.round((at.y - box.y) * h));
  const right = Math.min(w - 2, Math.round((at.x + box.x) * w));
  const bottom = Math.min(h - 2, Math.round((at.y + box.y) * h));
  let best = Infinity;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const offset = dx + dy * w;
    let sum = 0, n = 0;
    for (let y = top; y < bottom; y += 2) for (let x = left; x < right; x += 2) {
      const i = y * w + x;
      sum += Math.abs(a.luma[i + offset] - b.luma[i]);
      n++;
    }
    if (n) best = Math.min(best, sum / n);
  }
  return Number.isFinite(best) ? best : 0;
}

export function inspector(width: number, height: number, zones: Zones = defaults) {
  const motion = motionReview(width, height, zones);
  const findings: Finding[] = [];
  const recent = new Map<string, number>();
  let omitted = 0;
  let previous: Frame | undefined, older: Frame | undefined;
  let pending: Finding | undefined;
  let stillSince: number | undefined;
  let lastLight = 0, lastReversal = -Infinity;
  function flag(finding: Finding) {
    const last = recent.get(finding.label);
    recent.set(finding.label, finding.time);
    if (last !== undefined && finding.time - last < .35) return;
    if (findings.length < maxFindings) findings.push(finding);
    else omitted++;
  }
  function endStill(end: number) {
    if (stillSince !== undefined && end - stillSince >= .5) {
      flag({ time: stillSince, label: "Possible freeze", detail: `Nearly identical pixels for ${(end - stillSince).toFixed(2)} s.` });
    }
    stillSince = undefined;
  }
  function push(time: number, pixels: Uint8ClampedArray) {
    if (pixels.length !== 4 * width * height || !Number.isFinite(time) || time < 0 ||
      (previous && previous.time >= time)) throw new Error("Invalid video sample.");
    const next = frame(time, pixels);
    let anomaly: "Hand" | "Tool" | undefined;
    if (previous) {
      const d = difference(previous, next);
      if (d.mean < 1.2 && d.fraction < .001) stillSince ??= previous.time;
      else endStill(previous.time);

      // Delay a candidate cut one sample: a quick return is more likely a flash or dropped insert.
      const reversal = older && time - older.time <= .26 && d.mean >= 14 &&
        difference(older, next).mean < d.mean * .42;
      const boundary = d.mean >= 18 && d.fraction >= .24;
      motion.step(previous, next, d.mean, boundary || !!reversal, (name, observed, expected) => {
        const count = findings.length;
        flag({ time, label: name + " motion anomaly",
          detail: `Tracked patch changed by ${observed.toFixed(1)}/255 vs ${expected.toFixed(1)} predicted from this shot. Check movement or occlusion.` });
        if (findings.length > count) anomaly ??= name;
      });
      if (reversal) {
        const bright = Math.abs(d.light) >= 22 && lastLight * d.light < 0;
        const repeat = previous.time - lastReversal < .4;
        if (bright) lastReversal = previous.time;
        flag({ time: previous.time, label: bright ? (repeat ? "Flicker" : "Flash") : "Brief discontinuity",
          detail: bright ? `Brightness swung back by ${Math.round(Math.abs(d.light))}/255.` : "The image changed and immediately returned." });
        pending = undefined;
      } else {
        if (pending) flag(pending);
        pending = undefined;
        if (boundary) {
          pending = { time, label: d.mean >= 32 && d.fraction >= .55 ? "Possible scene cut" : "Abrupt change",
            detail: `${Math.round(100 * d.fraction)}% of pixels shifted by more than 24/255.` };
        } else if (d.fraction >= .002) {
          for (const name of zoneNames) {
            const error = patchError(previous, next, width, height, zones[name]);
            if (error >= 14 && error > 2.5 * d.mean) {
              flag({ time, label: name + " area", detail: `Local brightness mismatch ${Math.round(error)}/255 after motion adjustment. Check for a jump.` });
            }
          }
        }
      }
      lastLight = d.light;
    }
    older = previous;
    previous = next;
    return { ...motion.tracks, anomaly };
  }
  function finish() {
    if (!previous || !older) throw new Error("Not enough frames to inspect.");
    if (pending) flag(pending);
    endStill(previous.time);
    return { findings: findings.sort((a, b) => a.time - b.time), omitted, checked: { ...motion.checked } };
  }
  return { push, finish };
}
