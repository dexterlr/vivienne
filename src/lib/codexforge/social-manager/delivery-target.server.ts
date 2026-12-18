import "server-only";
import { MAX_POST_LENGTH } from "../social-clips/social-clips";
import type { ProviderBinding } from "./provider-binding";

const invalid = (): never => { throw new RangeError("Check the reviewed YouTube destination and its disclosure settings."); };
const hidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
// Fixture metadata is plain display text or an opaque ID, never an authorization header,
// token, URL, filename supplied as a path, or substitute media locator.
const secretShape = /(?:\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[a-z]-|xapp-|akia[0-9a-z]{16}|asia[0-9a-z]{16}|aiza[0-9a-z_-]{20,}|ya29[._-]|glpat-|npm_|hf_|eyj[a-z0-9_-]{8,})|\b(?:bearer|basic)\s+[a-z0-9_+/=.-]+|(?:^|[^a-z0-9])(?:access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|api[_ -]?key|password|credential|authorization|bearer|oauth)[\s:_=-]+[a-z0-9_+.-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/iu;
const locator = /[<>/\\]|\b[a-z]:|\b(?:https?|ftp|file|data|javascript|mailto):|\bwww\.|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/iu;
const encoder = new TextEncoder();

function fields(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Object.getPrototypeOf(raw) !== Object.prototype ||
      Reflect.ownKeys(raw).length !== keys.length) return invalid();
  return Object.fromEntries(keys.map(k => {
    const d = Object.getOwnPropertyDescriptor(raw, k);
    if (!d?.enumerable || !("value" in d)) return invalid();
    return [k, d.value];
  }));
}

/** Parse only the bounded local fixture profile. No provider lookup or capability is conferred. */
export function parseDeliveryTarget(raw: unknown): ProviderBinding {
  try {
    const { provider, accountId, title, visibility, options } = fields(raw, ["provider", "accountId", "title", "visibility", "options"]);
    if (provider !== "youtube" || typeof accountId !== "string" || accountId.length !== 24 || !/^UC[A-Za-z0-9_-]{22}$/u.test(accountId) ||
        typeof title !== "string" || !title.trim() || title.trim() !== title || title.length > 200 || [...title].length > 100 ||
        hidden.test(title) || locator.test(title) || secretShape.test(title) ||
        (visibility !== "private" && visibility !== "unlisted" && visibility !== "public")) return invalid();
    const { selfDeclaredMadeForKids, containsSyntheticMedia } = fields(options, ["selfDeclaredMadeForKids", "containsSyntheticMedia"]);
    if (typeof selfDeclaredMadeForKids !== "boolean" || typeof containsSyntheticMedia !== "boolean") return invalid();
    return { provider, accountId, title, visibility, options: { selfDeclaredMadeForKids, containsSyntheticMedia } };
  } catch { return invalid(); } // Do not echo untrusted object/accessor errors.
}

export function validProviderReference(state: "submitted" | "published", v: unknown): v is string {
  if (typeof v !== "string" || v.length < 1 || v.length > 128 || /[^A-Za-z0-9_-]/u.test(v) ||
      secretShape.test(v) || /^(?:access|refresh)[_-]?token$|^(?:password|bearer|credential|authorization|secret|token)$/iu.test(v)) return false;
  return state === "submitted" || (state === "published" && v.length === 11);
}

/** Check the *composed* caption shown at review, not an earlier draft lacking its hashtag line. */
export function validDeliveryCopy(binding: ProviderBinding, caption: string): boolean {
  try { parseDeliveryTarget(binding); } catch { return false; }
  return typeof caption === "string" && caption.length <= MAX_POST_LENGTH && !!caption.trim() &&
    !hidden.test(caption.replace(/\r?\n/gu, "")) && !locator.test(caption) && !secretShape.test(caption) &&
    encoder.encode(caption).length <= 5000;
}
