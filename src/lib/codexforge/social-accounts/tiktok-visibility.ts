/** Canonical TikTok values shared by the local review and the Direct Post adapter. */
export const tikTokAudiences = {
  PUBLIC_TO_EVERYONE: { label: "Everyone", visibility: "public" },
  FOLLOWER_OF_CREATOR: { label: "Followers", visibility: "followers" },
  MUTUAL_FOLLOW_FRIENDS: { label: "Friends (mutual followers)", visibility: "friends" },
  SELF_ONLY: { label: "Only me", visibility: "private" },
} as const;

export type TikTokPrivacyLevel = keyof typeof tikTokAudiences;

export function isTikTokPrivacyLevel(value: unknown): value is TikTokPrivacyLevel {
  return typeof value === "string" && Object.hasOwn(tikTokAudiences, value);
}

export type TikTokReviewedAudience = {
  [Level in TikTokPrivacyLevel]: {
    visibility: (typeof tikTokAudiences)[Level]["visibility"];
    options: Readonly<Record<string, string | boolean> & { privacyLevel: Level }>;
  }
}[TikTokPrivacyLevel];
