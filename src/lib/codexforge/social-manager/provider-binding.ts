import type { ReviewedSocialTarget } from "../social-accounts/provider-types";
import { MAX_POST_LENGTH } from "../social-clips/social-clips";
import { parsePayload, type EditablePayload } from "./payload";

/** Historical display metadata only. A manual post does not connect an account or create this binding. */
export type ProviderBinding = ReviewedSocialTarget;

/** The visible text used for manual review and the review digest. No provider access. */
export function composeProviderCaption(payload: EditablePayload): string {
  const { caption, hashtags } = parsePayload(payload);
  if (!hashtags.length) return caption;

  // Match on a normalized copy; preserve capitalization, newlines, and spelling in the author's text.
  // Links can contain fragments that look like tags but aren't standalone hashtags.
  const words = caption.replace(/https?:\/\/\S+/giu, " ").normalize("NFC").toLowerCase().normalize("NFC");
  const inline = new Set<string>();
  let lastTagEnd = -1;
  for (const match of words.matchAll(/#[\p{L}][\p{L}\p{M}\p{N}_]*/gu)) {
    const before = words.slice(Math.max(0, match.index - 2), match.index);
    // Do not mistake an identifier such as "C#sharp" for a hashtag. Adjacent real tags are permitted.
    if (match.index === lastTagEnd || !/[\p{L}\p{M}\p{N}_/#@]$/u.test(before)) {
      inline.add(match[0]);
      lastTagEnd = match.index + match[0].length;
    }
  }
  const missing = hashtags.filter(tag => !inline.has(tag));
  if (!missing.length) return caption;
  const reviewed = caption + (caption.endsWith("\n") ? "" : "\n") + missing.join(" ");
  if (reviewed.length > MAX_POST_LENGTH) throw new RangeError("Shorten the caption or remove a hashtag to fit the reviewed post.");
  return reviewed;
}
