import type { ProductionView } from "../../../lib/codexforge/social-studio/production-types";
import { cutPreview } from "../../../lib/codexforge/social-studio/cut-preview";

export const clipIdPattern = /^[a-f0-9]{64}$/u;
export const shotLimit = 20;
export type Shot = { atMs: number; beat: string; camera: string; coverage: string; continuity: string };
type Credit = { id: string; revision: number; title: string };
export type Plan = { version: 1; clipId: string; durationMs: number; intent: string; shots: Shot[]; production: Credit | null; timing: string };
export type Source = Pick<ProductionView, "id" | "revision" | "brief" | "clip" | "clipAvailability">;
export const storageKey = (clipId: string) => "vivienne.film-director.v1." + clipId;

export function secondsLabel(ms: number) {
  return (ms / 1000).toFixed(3).replace(/\.?0+$/, "") + " s";
}

export function suggestions(intent: string, beat: string, index: number, count: number, source: Source | null) {
  const cue = intent + " " + beat;
  let camera = "Keep the frame locked until the action settles.";
  let coverage = index === 0 ? "Establish both the subject and the space in a wide shot."
    : index === count - 1 ? "Hold a clean end frame with a little room to cut." : "Get a medium angle and a close detail of the same action.";
  if (/\b(grab|grip|pickup|tool|pinch)\b/i.test(cue)) {
    camera = "Hold a close three-quarter angle with the thumb and the tool tip both visible.";
    coverage = "Take the approach, contact and lift together. Match the same grip on the reverse angle.";
  } else if (/\b(clock|reflection|reflections|glass)\b/i.test(cue)) {
    camera = "Move a few degrees off axis so the glass catches a strip of light without obscuring the dial.";
    coverage = "Hold a macro insert through one change in the reflection. Match the dial position in the wide shot.";
  } else if (/\b(reveal|suspense|mystery|tension|discover)\b/i.test(cue)) {
    camera = "Hold on the clue, then push in slowly for the reveal.";
    coverage = "Pair the detail with a reaction shot. Leave a beat between them.";
  } else if (/\b(follow|race|chase|run|running|walk|dance|movement)\b/i.test(cue)) {
    camera = "Track alongside the subject while holding the same screen direction.";
    coverage = "Take a wide master and a matched side angle through the same movement.";
  } else if (/\b(explain|tutorial|demo|demonstrate|product|instruction)\b/i.test(cue)) {
    camera = "Lock the camera on the working area; move closer for the key detail.";
    coverage = "Capture the starting state, the hands performing the step and its result.";
  } else if (/\b(interview|dialogue|talk|conversation)\b/i.test(cue)) {
    camera = "Keep a steady eyeline and hold the listening angle through the reply.";
    coverage = "Pair a two-shot with matching singles from one side of the axis.";
  }
  if (/\b(locked[- ]off|static camera|fixed camera|no camera move(?:ment)?|keep (?:the )?camera (?:still|locked))\b/i.test(intent)) {
    camera = "Use a locked frame. Mark the tripod position before changing coverage.";
  }
  const prop = /\b(clock|watch|key|cup|case|letter)\b/i.exec(cue)?.[1]?.toLowerCase();
  const wardrobe = source?.brief.character.wardrobe.trim();
  const lighting = source?.brief.scene.lighting.trim();
  const continuity = [index ? "Match hand position and screen direction across the cut." : "Record the opening positions for the next setup.",
    prop && "Check the " + prop + " against the previous setup for orientation and hand placement.",
    wardrobe && "Match wardrobe to the brief: " + wardrobe.slice(0, 130), lighting && "Check lighting: " + lighting.slice(0, 130)].filter(Boolean).join(" ");
  return { camera, coverage, continuity };
}

export function createPlan(clipId: string, durationMs: number, intent: string, linked: Source | null): Plan {
  if (!clipIdPattern.test(clipId) || !Number.isSafeInteger(durationMs) || durationMs < 1) throw Error("Clip timing is unavailable.");
  const source = linked?.clip?.clipId === clipId && linked.clipAvailability === "available" ? linked : null;
  const cut = source && cutPreview(source.brief.video);
  // Plan times are proposed by an editor. Even a matching duration does not establish a detected cut.
  const useTiming = cut && Math.abs(cut.total - durationMs) <= 100 && cut.shots.every(s => s.start < durationMs);
  const count = Math.min(durationMs, shotLimit, cut?.shots.length || Math.max(1, Math.min(4, Math.ceil(durationMs / 2000))));
  const shots = Array.from({ length: count }, (_, i) => {
    const atMs = useTiming ? cut.shots[i].start : Math.floor(durationMs * i / count);
    const beat = cut?.shots[i]?.description || source?.brief.video.beats[i] ||
      (count === 1 ? "Establish the action" : i === 0 ? "Set the scene" : i === count - 1 ? "Hold the outcome" : "Develop the action");
    return { atMs, beat, ...suggestions(intent, beat, i, count, source) };
  });
  return { version: 1, clipId, durationMs, intent, shots,
    production: source ? { id: source.id, revision: source.revision, title: source.brief.title } : null,
    timing: useTiming ? "Proposed marks from the linked shot list." : cut ? "Brief and clip lengths differ. Marks are spaced across the clip." : "Suggested marks spaced across the clip." };
}

const bounded = (value: unknown, limit: number) => typeof value === "string" && value.length <= limit;

export function readPlan(raw: string, clipId: string, durationMs?: number): Plan | null {
  if (raw.length > 160000) return null;
  try {
    const p = JSON.parse(raw) as Plan;
    if (!p || p.version !== 1 || p.clipId !== clipId || !clipIdPattern.test(clipId) || (durationMs !== undefined && p.durationMs !== durationMs) ||
        !Number.isSafeInteger(p.durationMs) || p.durationMs < 1 || !bounded(p.intent, 800) || !bounded(p.timing, 180) ||
        !Array.isArray(p.shots) || !p.shots.length || p.shots.length > shotLimit) return null;
    if (p.production !== null && (!p.production || !clipIdPattern.test(p.production.id) || !Number.isSafeInteger(p.production.revision) ||
        p.production.revision < 1 || !bounded(p.production.title, 120))) return null;
    let previous = -1;
    for (const s of p.shots) {
      if (!s || !Number.isSafeInteger(s.atMs) || s.atMs <= previous || s.atMs >= p.durationMs ||
          ![s.beat, s.camera, s.coverage, s.continuity].every(v => bounded(v, 900))) return null;
      previous = s.atMs;
    }
    return p;
  } catch { return null; }
}

export function savePlan(storage: Pick<Storage, "getItem" | "setItem">, plan: Plan, expected: string | null) {
  const raw = JSON.stringify(plan);
  if (!readPlan(raw, plan.clipId, plan.durationMs)) throw Error("Check the plan fields and shot timings.");
  const key = storageKey(plan.clipId);
  if (storage.getItem(key) !== expected) throw Error("This clip’s saved plan changed. Download your edits or load the saved plan.");
  storage.setItem(key, raw);
  return raw;
}

export function handoff(plan: Plan) {
  return ["Director’s shot plan", "Clip " + plan.clipId, "Runtime " + secondsLabel(plan.durationMs),
    plan.production ? "Production " + plan.production.title + " · " + plan.production.id + " · revision " + plan.production.revision : "Standalone clip",
    "Intent: " + (plan.intent || "Unspecified"), plan.timing, "Proposed direction for human review.",
    ...plan.shots.map((s, i) => ["", "Shot " + (i + 1) + " · " + secondsLabel(s.atMs) + " – " + secondsLabel(plan.shots[i+1]?.atMs ?? plan.durationMs),
      s.beat, "Camera: " + s.camera, "Coverage: " + s.coverage, "Continuity: " + s.continuity].join("\n"))].join("\n");
}
