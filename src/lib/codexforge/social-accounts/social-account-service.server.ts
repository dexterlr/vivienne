import "server-only";
import { accountProviders, isAccountDisplayName, type AccountStatusRow, type SocialAccountStatus } from "./account-status";
import { readStoredSocialAccountSummary, type StoredSocialAccountSummary } from "./store.server";

/** Local evidence only. No adapter registry, sign-in, provider transport or token access. */
export function projectSocialAccountStatus(summary: StoredSocialAccountSummary | null, now: number): SocialAccountStatus {
  const accounts = accountProviders.map((provider): AccountStatusRow => {
    if (summary === null) return { provider, state: "unverified", displayName: null };
    const item = summary[provider];
    if (item === undefined) return { provider, state: "not-saved", displayName: null };
    if (!isAccountDisplayName(item.displayName) || (item.expiresAt !== null &&
        (!Number.isSafeInteger(item.expiresAt) || item.expiresAt <= 0))) throw new Error("Invalid local account summary.");
    return { provider, state: item.expiresAt !== null && item.expiresAt <= now ? "expired" : "saved",
      displayName: item.displayName };
  });
  return { mode: "local-read-only", checkedAt: new Date(now).toISOString(), accounts };
}

export async function readSocialAccountStatus(): Promise<SocialAccountStatus> {
  return projectSocialAccountStatus(await readStoredSocialAccountSummary(), Date.now());
}
