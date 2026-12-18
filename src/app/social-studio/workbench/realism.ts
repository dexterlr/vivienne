import type { StudioClipOption } from "@/lib/codexforge/social-studio/clip-binding.server";
import { ADA_HASHES } from "../timeline/model";

export type Focus = "contact" | "surface";
export const cues = {
  contact: "Show the approach, contact, pressure, then lift. The thumb opposes the fingers. Keep every contact point fixed on the rigid prop through the lift. Let the wrist take the weight. The contact shadow separates as the prop clears its support.",
  surface: "Keep scratches and wear anchored to the surface. Let glass transmit detail behind a soft reflection. Use broad highlights on brushed metal and fine glints on worn edges. Preserve natural pores, fine fibres and soft folds in the same light.",
};

// Shot timings measured from these specific exports. Never infer timing from a title.
export const measuredCuts = ADA_HASHES;

export function shotGuidance(action: string, appearance: string) {
  const grip = /\b(grab|lift|pick|hold|grip|pinch|grasp|gripp|reach|tak|take|carry|carri|turn|adjust|took|held)(s|es|ed|ing|ped|ping|ies|ied)?\b/i.test(action);
  const lines = grip ? [cues.contact] : [];
  if (/\b(glass|mirror|crystal|clock|watch|lens|window)\b/i.test(appearance))
    lines.push("Keep the reflection tied to the camera angle and light source. Show detail through clear glass with a faint secondary edge reflection.");
  if (/\b(brass|watch|clock|metal|iron|steel|silver|gold|copper|tool)\b/i.test(appearance))
    lines.push("Surface wear stays fixed. Polished edges catch narrow glints, brushed surfaces carry broad highlights.");
  if (/\b(clock|watch|timepiece)\b/i.test(appearance))
    lines.push("Keep the dial markings, pinion and rim stable. Hands pivot around the same centre.");
  if (/\b(wool|cotton|coat|fabric|shirt|silk|linen|apron|leather)\b/i.test(appearance))
    lines.push("Keep weave and seams fixed. Cloth folds respond to tension and gravity.");
  return lines.join("\n");
}

export function windowFor(sha: string, focus: Focus, at: number, duration: number): [number, number] | null {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(at)) return null;
  if (measuredCuts.has(sha) && Math.abs(duration - 10) < .03) {
    return focus === "contact" ? [3.25, 6.5] : [0, 1.5];
  }
  const start = Math.max(0, Math.min(at - 1, duration - 2));
  return [start, Math.min(duration, start + 2)];
}

export function comparisons(clip: StudioClipOption, clips: StudioClipOption[]) {
  return clips.filter(c => c.projectId === clip.projectId && c.clipId !== clip.clipId && c.sha256 !== clip.sha256);
}

export function clipUrl(id: string) {
  return "/api/codexforge/social-clips/" + encodeURIComponent(id) + "/video";
}

export type Note = { at: number; focus: Focus; text: string };
export function readNotes(input: string | null): Note[] {
  if (!input) return [];
  const notes: unknown = JSON.parse(input);
  if (!Array.isArray(notes) || notes.length > 80 || !notes.every(n => n && typeof n.text === "string" &&
    n.text.trim() && n.text.length <= 500 && Number.isFinite(n.at) && n.at >= 0 &&
    (n.focus === "contact" || n.focus === "surface"))) throw Error("Invalid review notes");
  return notes;
}

export function directionSheet(clip: StudioClipOption, notes: Note[]) {
  const list = [...notes].sort((a,b) => a.at - b.at);
  return [clip.title, "Review notes only", "Source " + clip.clipId, "SHA-256 " + clip.sha256, "",
    ...list.flatMap(n => [n.at.toFixed(3) + " s · " + (n.focus === "surface" ? "Materials" : "Contact"),
      n.text, cues[n.focus], ""])].join("\n");
}
