export const CHATGPT_ACCOUNT_MAXIMUM_PROFILES = 3 as const;
export const CHATGPT_ACCOUNT_CALLBACK_PATH =
  "/api/codexforge/chatgpt/callback" as const;

export const identityCheckMessages = {
  identity_header: "Vivienne could not verify the identity token’s signing header.",
  identity_key: "The identity token’s signing key was missing from OpenAI’s published keys.",
  identity_signature: "The identity token signature did not verify against OpenAI’s public key.",
  identity_issuer: "The signed identity was issued by an unexpected issuer.",
  identity_audience: "The signed identity did not identify this Vivienne registration as its intended recipient.",
  identity_party: "Vivienne could not verify the authorized party for the signed identity.",
  identity_dates: "The signed identity’s timestamps could not be read.",
  identity_expired: "The signed identity had already expired according to this PC’s clock.",
  identity_future: "The signed identity’s issue time was ahead of this PC’s clock.",
  identity_subject: "The signed identity did not contain a usable account identifier.",
  identity_nonce_missing: "The signed identity did not include the nonce Vivienne sent for this sign-in.",
  identity_nonce_mismatch: "The signed identity’s nonce did not match this sign-in attempt.",
} as const;

// Only these local diagnostics may cross the OAuth redirect. Never forward provider text.
const signInFailures = new Map<string, string>([
  ...Object.entries(identityCheckMessages),
  ["state_invalid", "The sign-in attempt expired or no longer matches this browser session."],
  ["authorization_failed", "OpenAI returned an authorization error."],
  ["registration_incomplete", "OpenAI returned without an issued Vivienne registration."],
  ["client_mismatch", "The returned registration differs from the one selected in Vivienne."],
  ["reauthorization_required", "OpenAI rejected the authorization grant. Start a fresh sign-in."],
  ["discovery_invalid", "The authentication service metadata did not match OpenAI’s expected settings."],
  ["auth_unavailable", "Vivienne could not complete the request to OpenAI’s authentication service."],
  ["token_invalid", "Vivienne could not validate the credentials returned by OpenAI."],
  ["scope_invalid", "The returned credentials are missing one or more permissions Vivienne requires."],
  ["jwks_invalid", "Vivienne could not load OpenAI’s signing keys."],
  ["identity_invalid", "Vivienne could not verify the signed identity returned by OpenAI."],
  ["identity_mismatch", "The signed identity differs from the selected Vivienne account."],
  ["store_invalid", "Vivienne could not validate its protected account store."],
  ["account_store_busy", "The account store is busy. Try again after the other account operation finishes."],
  ["account_store_lock_unavailable", "Vivienne could not lock its local account store."],
  ["credential_store_unavailable", "The local account store is unavailable."],
  ["credential_protection_unavailable", "Windows could not protect or reopen this account’s credentials."],
  ["profile_limit", "All Vivienne account slots are in use."],
]);

export function chatGPTSignInFailureMessage(reason: unknown): string | null {
  return typeof reason === "string" ? signInFailures.get(reason) ?? null : null;
}

export type ChatGPTAccountProfileStatus = Readonly<{
  profileId: string;
  displayLabel: string;
  maskedEmail: string | null;
  connected: boolean;
  active: boolean;
  planUsageEnabled: boolean;
  accessTokenExpiresAt: string | null;
  reauthorizationRequired: boolean;
}>;

export type ChatGPTAccountsStatus = Readonly<{
  hostId: string;
  maximumProfiles: typeof CHATGPT_ACCOUNT_MAXIMUM_PROFILES;
  activeProfileId: string | null;
  profiles: readonly ChatGPTAccountProfileStatus[];
}>;

export type ChatGPTAccountsMutationResult =
  | Readonly<{
      action: "begin";
      authorizationUrl: string;
      expiresAt: string;
    }>
  | Readonly<{
      action: "select" | "refresh";
      status: ChatGPTAccountsStatus;
    }>
  | Readonly<{
      action: "disconnect";
      status: ChatGPTAccountsStatus;
      revocationConfirmed: boolean;
    }>;
