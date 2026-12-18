import type { SocialProviderId } from "./provider-types";

export const accountProviders = ["instagram", "youtube", "tiktok"] as const satisfies readonly SocialProviderId[];
export type AccountStatusRow =
  | { provider: SocialProviderId; state: "not-saved" | "unverified"; displayName: null }
  | { provider: SocialProviderId; state: "saved" | "expired"; displayName: string };
export type SocialAccountStatus = {
  mode: "local-read-only";
  checkedAt: string;
  accounts: AccountStatusRow[];
};

export function isAccountDisplayName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256 &&
    !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value);
}

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

// Reject an incomplete snapshot rather than presenting missing information as "not saved".
export function isSocialAccountStatus(value: unknown): value is SocialAccountStatus {
  if (!record(value, ["mode", "checkedAt", "accounts"]) || value.mode !== "local-read-only" ||
      typeof value.checkedAt !== "string" || value.checkedAt.length !== 24 || !Number.isFinite(Date.parse(value.checkedAt)) ||
      new Date(value.checkedAt).toISOString() !== value.checkedAt || !Array.isArray(value.accounts) ||
      value.accounts.length !== accountProviders.length) return false;
  return value.accounts.every((row: unknown, i: number) =>
    record(row, ["provider", "state", "displayName"]) && row.provider === accountProviders[i] &&
    ((row.state === "saved" || row.state === "expired") ? isAccountDisplayName(row.displayName) :
      (row.state === "unverified" || row.state === "not-saved") && row.displayName === null));
}
