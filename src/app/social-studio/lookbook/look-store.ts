import type { LibraryKind, LibraryVersion } from "@/lib/codexforge/social-library/types";

export const fields = {
  character: { name: "Character name", appearance: "Appearance", voice: "Voice identity", delivery: "Voice and delivery notes",
    personality: "Personality", wardrobe: "Wardrobe", action: "Movement", continuity: "Continuity references" },
  scene: { setting: "Setting", description: "Scene description", timeOfDay: "Time of day", lighting: "Lighting",
    weather: "Weather", camera: "Camera angle and framing", continuity: "Continuity references" },
};
type Source = { assetId: string; version: number; name: string };
type Cue = { clipId: string; seconds: number };
export type LookDraft = { kind: LibraryKind; title: string; notes: Record<string, string>; source: Source | null; cue: Cue | null };
export type Look = LookDraft & { id: string; revision: number };
export const prefix = "vivienne.social.lookbook.v1.";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const maxNote = 1600;
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const positive = (value: number) => Number.isSafeInteger(value) && value > 0;

export function newLook(kind: LibraryKind, version?: LibraryVersion): LookDraft {
  if (!version) return { kind, title: "", notes: {}, source: null, cue: null };
  if (version.kind !== kind) throw new Error("Choose a matching library version.");
  return { kind, title: version.name, notes: Object.fromEntries(Object.entries(version.settings).filter(([,value]) => value && value !== "unspecified")),
    source: { assetId: version.assetId, version: version.version, name: version.name }, cue: null };
}

function valid(look: Look) {
  if (!look || !uuid.test(look.id) || !positive(look.revision) || !["character", "scene"].includes(look.kind) ||
      !text(look.title, 120) || !look.title.trim() || !look.notes || typeof look.notes !== "object" || Array.isArray(look.notes)) return false;
  if (!Object.entries(look.notes).every(([key, value]) => Object.hasOwn(fields[look.kind], key) && text(value, maxNote))) return false;
  const s = look.source, c = look.cue;
  return (s === null || (s && typeof s.assetId === "string" && /^[a-f0-9]{64}$/.test(s.assetId) && positive(s.version) && text(s.name, 120))) &&
    (c === null || (c && text(c.clipId, 256) && c.clipId.length > 0 && Number.isFinite(c.seconds) && c.seconds >= 0));
}

function decode(raw: string, key: string): Look {
  const look: Look = JSON.parse(raw);
  if (!valid(look) || key !== prefix + look.id) throw new Error("Unreadable saved look.");
  return look;
}

export function readLooks(storage: Storage) {
  const looks: Look[] = [];
  let skipped = 0;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try { looks.push(decode(raw, key)); } catch { skipped++; }
  }
  return { looks: looks.sort((a,b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)), skipped };
}

// The UI holds a per-look Web Lock across this read/check/write. A stale editor cannot replace a newer revision.
export function saveLook(storage: Storage, id: string, expectedRevision: number, draft: LookDraft): Look {
  const key = prefix + id;
  const raw = storage.getItem(key);
  const old = raw === null ? null : decode(raw, key);
  if ((old?.revision ?? 0) !== expectedRevision) throw new Error("This look changed in another tab. Reopen the saved look or save a separate variation.");
  const record: Look = { ...draft, title: draft.title.trim(), id, revision: expectedRevision + 1 };
  if (!valid(record)) throw new Error("Check the look name, notes and reference time.");
  if (old && (old.kind !== record.kind || old.source?.assetId !== record.source?.assetId || old.source?.version !== record.source?.version)) {
    throw new Error("A saved look must keep its source version.");
  }
  storage.setItem(key, JSON.stringify(record));
  return record;
}

export function planningText(look: LookDraft) {
  const lines = [(look.kind === "character" ? "Character look" : "Scene variation") + " — " + look.title.trim()];
  if (look.source) lines.push("Library source: " + look.source.name + " · v" + look.source.version + " · " + look.source.assetId);
  for (const [key,label] of Object.entries(fields[look.kind])) {
    if (look.notes[key]?.trim()) lines.push(label + ": " + look.notes[key].trim());
  }
  if (look.cue) lines.push("Continuity frame: " + look.cue.seconds + "s · clip " + look.cue.clipId);
  return lines.join("\n");
}
