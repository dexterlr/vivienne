import { MAX_POST_LENGTH } from "../social-clips/social-clips";

export const SOCIAL_PLATFORMS = Object.freeze(["unspecified", "instagram", "tiktok", "youtube", "facebook", "linkedin", "x", "other"] as const);
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export const SCENE_SETTINGS = Object.freeze(["unspecified", "city", "village", "interior", "other"] as const);
export const TIMES_OF_DAY = Object.freeze(["unspecified", "day", "night", "dawn", "dusk", "other"] as const);
export type CaptionTime = { startMs: number; endMs: number };
export type SocialBrief = {
  title: string;
  character: { name: string; appearance: string; wardrobe: string; action: string };
  scene: { setting: (typeof SCENE_SETTINGS)[number]; description: string; timeOfDay: (typeof TIMES_OF_DAY)[number]; lighting: string };
  video: { script: string; beats: string[]; captions: string[]; captionTimes?: CaptionTime[]; shots: { description: string; durationSeconds: number }[] };
  post: { copy: string; platform: SocialPlatform; plannedAt: string | null };
};

export function createBlankSocialBrief(): SocialBrief {
  return { title: "", character: { name: "", appearance: "", wardrobe: "", action: "" },
    scene: { setting: "unspecified", description: "", timeOfDay: "unspecified", lighting: "" },
    video: { script: "", beats: [], captions: [], shots: [] }, post: { copy: "", platform: "unspecified", plannedAt: null } };
}

function invalid(): never { throw new Error("invalid_input"); }

function dataField(object: object, key: string): unknown {
  const field = Object.getOwnPropertyDescriptor(object, key);
  if (!field?.enumerable || !("value" in field)) return invalid();
  return field.value;
}

function record<T extends string>(value: unknown, keys: T[]): Record<T, unknown> {
  if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype ||
      Reflect.ownKeys(value).length !== keys.length) return invalid();
  return Object.fromEntries(keys.map(key => [key, dataField(value, key)])) as Record<T, unknown>;
}

function boundedText(value: unknown, max: number, multiline = false): string {
  if (typeof value !== "string" || value.length > max) return invalid();
  // Keep the author's exact visible text and normal line breaks; reject
  // invisible control/bidi characters and malformed UTF-16 instead of cleaning it.
  const visible = multiline ? value.replace(/\r?\n/gu, "") : value;
  if (/[\p{Cc}\p{Cs}\p{Cf}]/u.test(visible.replace(/[\u200c\u200d]/gu, "")) ||
      (!multiline && /[\p{Zl}\p{Zp}]/u.test(visible))) return invalid();
  return value;
}

function list<T>(value: unknown, max: number, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max ||
      Reflect.ownKeys(value).length !== value.length + 1) return invalid();
  return Array.from({ length: value.length }, (_, i) => parse(dataField(value, String(i))));
}

function plannedAt(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value)) return invalid();
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? value : invalid();
}

const isPlatform = (value: unknown): value is SocialPlatform => SOCIAL_PLATFORMS.some(platform => platform === value);

export function cutLength(shots: SocialBrief["video"]["shots"]) {
  return shots.reduce((total, shot) => total + Math.round(shot.durationSeconds * 1000), 0);
}

export function timingIssue(video: SocialBrief["video"]): string | null {
  const { captions, captionTimes, shots } = video;
  if (!captionTimes) return null;
  if (!captionTimes.length || captionTimes.length !== captions.length ||
      captions.some(line => !line.trim() || /-->|[\r\n]/u.test(line))) {
    return "Keep one line of text per timed caption and remove any timing arrows.";
  }
  const total = cutLength(shots);
  if (!Number.isSafeInteger(total) || shots.some(s => Math.round(s.durationSeconds * 1000) < 1))
    return "Set the length of every shot before timing the captions.";
  let previous = 0;
  for (const [index, { startMs, endMs }] of captionTimes.entries()) {
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) ||
        startMs < previous || endMs <= startMs || endMs > total)
      return `Check caption ${index + 1}. Keep it after the previous caption and within the ${total / 1000} s cut.`;
    previous = endMs;
  }
  return null;
}

/** Full replacement shape, including for partial drafts. No inherited/accessor fields or coercions. */
export function parseSocialBrief(value: unknown): SocialBrief {
  const b = typeof value === "object" && value !== null && !Object.hasOwn(value, "scene")
    ? { ...record(value, ["title", "character", "video", "post"]), scene: createBlankSocialBrief().scene }
    : record(value, ["title", "character", "scene", "video", "post"]);
  const c = record(b.character, ["name", "appearance", "wardrobe", "action"]);
  const s = record(b.scene, ["setting", "description", "timeOfDay", "lighting"]);
  const setting = SCENE_SETTINGS.find(option => option === s.setting), timeOfDay = TIMES_OF_DAY.find(option => option === s.timeOfDay);
  if (!setting || !timeOfDay) return invalid();
  // Old untimed briefs must retain their exact shape for saved approvals and clip digests.
  const timed = typeof b.video === "object" && b.video !== null && Object.hasOwn(b.video, "captionTimes");
  const v = record(b.video, timed ? ["script", "beats", "captions", "shots", "captionTimes"] : ["script", "beats", "captions", "shots"]);
  const p = record(b.post, ["copy", "platform", "plannedAt"]);
  if (!isPlatform(p.platform)) return invalid();
  const result: SocialBrief = {
    title: boundedText(b.title, 120),
    character: { name: boundedText(c.name, 100), appearance: boundedText(c.appearance, 800, true),
      wardrobe: boundedText(c.wardrobe, 500, true), action: boundedText(c.action, 800, true) },
    scene: { setting, timeOfDay, description: boundedText(s.description, 800, true), lighting: boundedText(s.lighting, 500, true) },
    video: { script: boundedText(v.script, 4000, true), beats: list(v.beats, 20, item => boundedText(item, 280)),
      captions: list(v.captions, 20, item => boundedText(item, 280)), shots: list(v.shots, 20, item => {
        const shot = record(item, ["description", "durationSeconds"]);
        if (typeof shot.durationSeconds !== "number" || !Number.isFinite(shot.durationSeconds) ||
            shot.durationSeconds <= 0 || shot.durationSeconds > 120) return invalid();
        return { description: boundedText(shot.description, 500), durationSeconds: shot.durationSeconds };
      }) },
    post: { copy: boundedText(p.copy, MAX_POST_LENGTH, true), platform: p.platform, plannedAt: plannedAt(p.plannedAt) },
  };
  if (timed) {
    result.video.captionTimes = list(v.captionTimes, 20, item => {
      const cue = record(item, ["startMs", "endMs"]);
      if (typeof cue.startMs !== "number" || typeof cue.endMs !== "number") return invalid();
      return {startMs: cue.startMs, endMs: cue.endMs};
    });
    if (timingIssue(result.video)) return invalid();
  }
  return result;
}

/** Brief completeness, not an identity/originality check or approval to execute. */
export function isHandoffReady(value: SocialBrief): boolean {
  let brief: SocialBrief;
  try { brief = parseSocialBrief(value); } catch { return false; }
  const filled = (text: string) => /[\p{L}\p{N}]/u.test(text);
  return [brief.title, brief.character.name, brief.character.appearance, brief.character.wardrobe, brief.character.action, brief.scene.description, brief.scene.lighting].every(filled) &&
    brief.scene.setting !== "unspecified" && brief.scene.timeOfDay !== "unspecified" &&
    (filled(brief.video.script) || brief.video.beats.some(filled)) && brief.video.shots.length > 0 &&
    brief.video.shots.every(shot => filled(shot.description));
}

// A narrow set of direct HTTPS post URLs, not a general URL checker. Match
// the raw spelling so a URL parser cannot silently normalize traversal,
// credentials, ports or escape sequences. No redirect, fetch or claim of publication.
const permalinks = {
  instagram: /^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel)\/[A-Za-z0-9_-]{5,32}\/?$/u,
  tiktok: /^https:\/\/(?:www\.)?tiktok\.com\/@[A-Za-z0-9_][A-Za-z0-9_.]{0,23}\/video\/[1-9]\d{5,19}\/?$/u,
  youtube: /^https:\/\/(?:www\.)?youtube\.com\/(?:watch\?v=[A-Za-z0-9_-]{11}|shorts\/[A-Za-z0-9_-]{11}\/?)$/u,
  facebook: /^https:\/\/(?:www\.)?facebook\.com\/(?:reel\/[1-9]\d{4,19}|[A-Za-z0-9][A-Za-z0-9.]{0,49}\/posts\/(?:[1-9]\d{4,19}|pfbid[A-Za-z0-9]{10,100}))\/?$/u,
  linkedin: /^https:\/\/(?:www\.)?linkedin\.com\/(?:feed\/update\/urn:li:activity:[1-9]\d{5,19}|posts\/[A-Za-z0-9][A-Za-z0-9_-]{0,220}[-_]activity-[1-9]\d{5,19}-[A-Za-z0-9]{3,12})\/?$/u,
  x: /^https:\/\/(?:www\.)?x\.com\/(?!i\/|intent\/|share\/|home\/)[A-Za-z0-9_]{1,15}\/status\/[1-9]\d{0,19}\/?$/u,
} as const;

export function validPublicPostUrl(value: unknown, platform: SocialPlatform): value is string {
  return typeof value === "string" && value.length <= 512 && !/\s/u.test(value) && isPlatform(platform) &&
    platform !== "other" && platform !== "unspecified" && permalinks[platform].test(value);
}
