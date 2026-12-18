import { MAX_POST_LENGTH } from "../social-clips/social-clips";
import { isTikTokPrivacyLevel, type TikTokPrivacyLevel } from "../social-accounts/tiktok-visibility";
import { validPublicPostUrl, type SocialPlatform } from "../social-studio/social-studio";

export const MANAGER_PLATFORMS = ["instagram", "tiktok", "youtube", "facebook", "linkedin", "x"] as const satisfies readonly SocialPlatform[];
export type ManagerPlatform = (typeof MANAGER_PLATFORMS)[number];
export type EditablePayload = { platform: ManagerPlatform; accountId: string; caption: string; hashtags: string[]; tiktokPrivacyLevel?: TikTokPrivacyLevel };

const invalid = (): never => { throw new RangeError("Check the platform, local account label, caption, hashtags or public post link."); };
const platformOk = (v: unknown): v is ManagerPlatform => MANAGER_PLATFORMS.some(p => p === v);
const own = (o: object, k: PropertyKey): unknown => {
  const field = Object.getOwnPropertyDescriptor(o, k);
  return field?.enumerable && "value" in field ? field.value : invalid();
};
const hidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const badText = (s: string) => hidden.test(s.replace(/\r?\n/gu, ""));
// These are local operator labels/tags, not credential storage. Reject common credential formats
// as well as paths, e-mail, URL punctuation and anything outside the respective label grammar.
const credential = /^(?:sk[-_]|gh[pousr]_|github_pat_|xox[a-z]-|xapp-|akia[0-9a-z]{16}|asia[0-9a-z]{16}|aiza[0-9a-z_-]{30,}|eyJ[A-Za-z0-9_-]{8,}|ya29[.-]|glpat-|npm_|hf_|bearer[-_]|oauth[-_]|access[-_]?token[-_]|refresh[-_]?token[-_])/iu;
function account(v: unknown) {
  if (typeof v !== "string" || v.length > 49 || hidden.test(v) || !/^@?[A-Za-z][A-Za-z0-9_-]{0,47}$/u.test(v)) return invalid();
  const label = v.replace(/^@/u, "").toLowerCase();
  if (credential.test(label) || /^[0-9a-f]{32,}$/u.test(label)) return invalid();
  return label;
}
function tag(v: unknown): string {
  if (typeof v !== "string" || v.length > 81 || hidden.test(v)) return invalid();
  const label = v.replace(/^#/u, "").normalize("NFC").toLowerCase().normalize("NFC");
  if (label.length > 40 || !/^\p{L}[\p{L}\p{M}\p{N}_]{0,39}$/u.test(label) || credential.test(label)) return invalid();
  return "#" + label;
}

export function parsePayload(input: unknown): EditablePayload {
  if (!input || typeof input !== "object" || Object.getPrototypeOf(input) !== Object.prototype ||
      Reflect.ownKeys(input).length !== (Object.hasOwn(input, "tiktokPrivacyLevel") ? 5 : 4)) return invalid();
  const platform = own(input, "platform"), accountId = account(own(input, "accountId")), caption = own(input, "caption"), tags = own(input, "hashtags");
  if (!platformOk(platform) || typeof caption !== "string" || !caption.trim() || caption.length > MAX_POST_LENGTH || badText(caption) ||
      !Array.isArray(tags) || Object.getPrototypeOf(tags) !== Array.prototype || tags.length > 12 || Reflect.ownKeys(tags).length !== tags.length + 1) return invalid();
  const hashtags: string[] = [];
  for (let i = 0; i < tags.length; i++) {
    const name = tag(own(tags, i));
    if (hashtags.includes(name)) return invalid();
    hashtags.push(name);
  }
  const payload: EditablePayload = { platform, accountId, caption, hashtags };
  if (Object.hasOwn(input, "tiktokPrivacyLevel")) {
    const level = own(input, "tiktokPrivacyLevel");
    if (platform !== "tiktok" || !isTikTokPrivacyLevel(level)) return invalid();
    payload.tiktokPrivacyLevel = level;
  }
  return payload;
}

// Small editorial defaults, not a platform limit, trend score or promise of reach.
const count: Record<ManagerPlatform, number> = { x: 2, facebook: 2, instagram: 5, linkedin: 3, youtube: 3, tiktok: 4 };
const stop = new Set(("a an and are as at be been but by can could did do does for from had has have he her here him his how i if in into is it its just may me my of on or our out she should so than that the their them then there these they this those through to up us was we were what when where which while who will with would you your " +
  "about after again all also any around before being both caption clip come create day description edit every film find first follow get give going great help idea learn like look make many more most much need new next only other over please post really say see share short show some something story take thanks today together too use using very video want watch well work").split(" "));

export function relevantHashtags(platform: ManagerPlatform, text: string): string[] {
  if (!platformOk(platform) || typeof text !== "string" || text.length > 8192 || badText(text)) return invalid();
  // Do not convert a URL's tokens, e-mail, handle, filename or hyphenated credential into topic suggestions.
  const terms = text.normalize("NFC").split(/\s+/u);
  const explicit = new Set<string>(), topics = new Map<string, number>();
  for (const term of terms) {
    const word = term.replace(/^[("'“‘]+|[,.!?;:)"'”’]+$/gu, "");
    if ((!word.startsWith("#") && (word.length < 4 || word.length > 32)) || credential.test(word) || stop.has(word.toLowerCase())) continue;
    const named = word.startsWith("#");
    if (!named && !/^\p{L}[\p{L}\p{M}]+$/u.test(word)) continue;
    let name: string;
    try { name = tag(word); } catch { continue; }
    if (named) explicit.add(name); else topics.set(name, (topics.get(name) ?? 0) + 1);
  }
  // Stable frequency order with source order breaking ties. No keywords are invented.
  const ranked = [...topics].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return [...new Set([...explicit, ...ranked])].slice(0, count[platform]);
}

function identity(platform: ManagerPlatform, value: unknown): { href: string; key: string } {
  if (!platformOk(platform) || !validPublicPostUrl(value, platform)) return invalid();
  const url = new URL(value), parts = url.pathname.replace(/\/$/u, "").slice(1).split("/");
  const base = "https://" + url.hostname.replace(/^www\./u, "");
  switch (platform) {
    case "youtube": {
      const id = parts[0] === "watch" ? url.searchParams.get("v")! : parts[1];
      return { href: base + "/watch?v=" + id, key: "youtube:" + id };
    }
    case "linkedin": {
      const id = parts[0] === "feed" ? parts[2].split(":")[3] : /[-_]activity-([1-9]\d*)-[A-Za-z0-9]+$/u.exec(parts[1])?.[1];
      if (!id) return invalid();
      return { href: base + "/feed/update/urn:li:activity:" + id, key: "linkedin:" + id };
    }
    case "instagram":
      return { href: base + "/" + parts.join("/"), key: "instagram:" + parts[1] };
    case "tiktok":
    case "x": {
      const href = base + "/" + parts[0].toLowerCase() + "/" + parts.slice(1).join("/");
      if (!validPublicPostUrl(href, platform)) return invalid(); // Reserved handle after case folding.
      return { href, key: platform + ":" + parts[2] };
    }
    case "facebook": {
      // Preserve page scope and opaque, case-sensitive post token. Do not guess that a reel and a page post are identical.
      parts[0] = parts[0].toLowerCase();
      return { href: base + "/" + parts.join("/"), key: "facebook:" + parts.join("/") };
    }
  }
}
export function permalink(platform: ManagerPlatform, value: unknown): string { return identity(platform, value).href; }
export function postKey(platform: ManagerPlatform, value: unknown): string { return identity(platform, value).key; }
