/** Server adapter contract. Never serialize tokens, code verifiers or source media to UI. */
import type { TikTokReviewedAudience } from "./tiktok-visibility";

export type SocialProviderId = "instagram" | "youtube" | "tiktok";
export type SocialPurpose = "stats" | "publish";
export type SocialToken = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number | null; // Unix milliseconds, null = not supplied
  scopes: string[]; // actual granted scopes, not requested scopes
};
export type SocialIdentity = { id: string; displayName: string };
export type SocialMetric = { key: string; label: string; value: number };
/** Supplied only by a server-side exact-review + single-attempt post lifecycle.
 * bytes are rehashed against sha256 before dispatch. No paths or arbitrary URLs. */
export type ReviewedSocialTarget = {
  accountId: string;
  title: string;
} & (({ provider: "tiktok" } & TikTokReviewedAudience) | {
  provider: Exclude<SocialProviderId, "tiktok">;
  visibility: "public" | "unlisted" | "private";
  options: Readonly<Record<string, string | boolean>>;
});
export type ReviewedSocialPost = ReviewedSocialTarget & {
  caption: string;
  media: { bytes: Uint8Array; mimeType: string; sha256: string };
};
export type SocialPublishReceipt = {
  state: "submitted" | "published";
  providerReference: string;
};
export interface SocialProviderAdapter {
  id: SocialProviderId;
  pkce: "S256" | "S256-hex" | "none";
  scopes(purposes: readonly SocialPurpose[]): string[];
  authorize(input: { state: string; redirectUri: string; challenge: string | null; scopes: string[] }): string;
  exchange(input: { code: string; redirectUri: string; verifier: string | null }): Promise<SocialToken>;
  identify(token: SocialToken): Promise<SocialIdentity>;
  stats(token: SocialToken, identity: SocialIdentity): Promise<SocialMetric[]>;
  publish?(token: SocialToken, identity: SocialIdentity, post: ReviewedSocialPost): Promise<SocialPublishReceipt>;
}
export type SocialAdapterConfig = { clientId: string; clientSecret: string; fetch?: typeof fetch };
