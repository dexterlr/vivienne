import "server-only";

import { spawn } from "node:child_process";
import {
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  timingSafeEqual,
  verify as verifySignature,
} from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { CODEXFORGE_PROJECT_ROOT } from "@/lib/codexforge/server-safe-paths";
import {
  CHATGPT_ACCOUNT_CALLBACK_PATH,
  CHATGPT_ACCOUNT_MAXIMUM_PROFILES,
  identityCheckMessages,
  type ChatGPTAccountsStatus,
} from "./accounts.types";

export const OPENAI_ISSUER = "https://auth.openai.com" as const;
const OPENAI_DISCOVERY_URL =
  "https://auth.openai.com/.well-known/openid-configuration" as const;
const OPENAI_AUTHORIZE_URL =
  "https://auth.openai.com/api/accounts/authorize" as const;
const OPENAI_TOKEN_URL =
  "https://auth.openai.com/api/accounts/oauth/token" as const;
const OPENAI_JWKS_URL =
  "https://auth.openai.com/.well-known/jwks.json" as const;
const OPENAI_RESOURCE = "https://api.openai.com/v1" as const;
const DYNAMIC_CLIENT_ID = "dynamic_agent_client" as const;
const AGENT_NAME = "Vivienne" as const;
const REQUIRED_SCOPES = Object.freeze([
  "openid",
  "profile",
  "email",
  "offline_access",
  "resource.invoke",
  "chatgpt.tokens.use.direct",
]);
const AUTHORIZATION_WINDOW_MS = 10 * 60 * 1000;
const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_SKEW_MS = 60 * 1000;
const MAXIMUM_RESPONSE_BYTES = 256 * 1024;
const STORE_VERSION = 1 as const;
const STORE_FILE_NAME = "chatgpt-accounts.v1.dpapi";
const LOCK_FILE_NAME = "chatgpt-accounts.v1.lock";

type StoredProfile = {
  profileId: string;
  registrationNonce?: string;
  displayLabel: string;
  issuer: typeof OPENAI_ISSUER;
  subject: string;
  clientId: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  connected: boolean;
  accessToken: string | null;
  refreshToken: string | null;
  idToken: string | null;
  tokenType: "Bearer" | null;
  scopes: string[];
  accessTokenExpiresAt: number | null;
  refreshTokenExpiresAt: number | null;
  earliestRefreshAt: number | null;
  savedAt: number;
};

type PendingAuthorization = {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  profileId: string | null;
  expectedClientId: string | null;
  createdAt: number;
  expiresAt: number;
};

type StoredAccounts = {
  version: typeof STORE_VERSION;
  revision: number;
  hostId: string;
  activeProfileId: string | null;
  profiles: StoredProfile[];
  pending: PendingAuthorization[];
};

type TokenSet = Readonly<{
  accessToken: string;
  refreshToken: string;
  idToken: string | null;
  tokenType: "Bearer";
  expiresIn: number;
  earliestRefreshAt: number | null;
  scopes: readonly string[];
}>;

type VerifiedIdentity = Readonly<{
  issuer: typeof OPENAI_ISSUER;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}>;

type Discovery = Readonly<{
  issuer: typeof OPENAI_ISSUER;
  authorizationEndpoint: typeof OPENAI_AUTHORIZE_URL;
  tokenEndpoint: typeof OPENAI_TOKEN_URL;
  jwksUri: typeof OPENAI_JWKS_URL;
  revocationEndpoint: string;
}>;

type CredentialProtector = Readonly<{
  protect(plain: Uint8Array): Promise<Uint8Array>;
  unprotect(cipher: Uint8Array): Promise<Uint8Array>;
}>;

type AccountStoreLockLease = Readonly<{
  release(): Promise<void>;
}>;

type AccountStoreLockProvider = (
  lockFile: string
) => Promise<AccountStoreLockLease>;

type AccountsServiceOptions = Readonly<{
  dataRoot: string;
  protector: CredentialProtector;
  fetchFn: typeof fetch;
  now: () => number;
  randomBytesFn: typeof randomBytes;
  randomUuidFn: typeof randomUUID;
  acquireLock: AccountStoreLockProvider;
}>;

export class ChatGPTAccountsError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 422 | 503;
  readonly code: string;
  readonly safeMessage: string;

  constructor(
    status: ChatGPTAccountsError["status"],
    code: string,
    safeMessage: string,
    readonly diagnosticCode = code
  ) {
    super(safeMessage);
    this.name = "ChatGPTAccountsError";
    this.status = status;
    this.code = code;
    this.safeMessage = safeMessage;
  }
}

function fail(
  status: ChatGPTAccountsError["status"],
  code: string,
  message: string
): never {
  throw new ChatGPTAccountsError(status, code, message);
}

function rejectIdentity(check: keyof typeof identityCheckMessages): never {
  throw new ChatGPTAccountsError(422, "identity_invalid", identityCheckMessages[check], check);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function boundedString(value: unknown, maximum: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximum &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)
  );
}

function safeToken(value: unknown, maximum = 65_536): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximum &&
    /^[\x21-\x7e]+$/u.test(value)
  );
}

function validIssuedClientId(value: unknown): value is string {
  return safeToken(value, 512) && value !== DYNAMIC_CLIENT_ID;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function validateProfileId(profileId: string): void {
  if (!/^[a-f0-9]{24}$/u.test(profileId)) {
    fail(400, "invalid_profile", "The selected ChatGPT account is invalid.");
  }
}

export function validateChatGPTCallbackUrl(source: string): string {
  let callback: URL;
  try {
    callback = new URL(source);
  } catch {
    return fail(403, "callback_forbidden", "The ChatGPT callback must use this local Vivienne host.");
  }
  if (
    callback.protocol !== "http:" ||
    callback.hostname !== "127.0.0.1" ||
    !/^\d{1,5}$/u.test(callback.port) ||
    Number(callback.port) < 1 ||
    Number(callback.port) > 65_535 ||
    callback.username ||
    callback.password ||
    callback.pathname !== CHATGPT_ACCOUNT_CALLBACK_PATH ||
    callback.search ||
    callback.hash
  ) {
    fail(403, "callback_forbidden", "The ChatGPT callback must use this local Vivienne host.");
  }
  return callback.href;
}

function base64urlJson(value: string, maximumBytes: number): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/u.test(value) || value.length > maximumBytes * 2) {
    fail(422, "identity_invalid", "ChatGPT returned an invalid signed identity.");
  }
  let decoded: Buffer;
  try {
    decoded = Buffer.from(value, "base64url");
  } catch {
    return fail(422, "identity_invalid", "ChatGPT returned an invalid signed identity.");
  }
  if (decoded.byteLength > maximumBytes) {
    fail(422, "identity_invalid", "ChatGPT returned an invalid signed identity.");
  }
  try {
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded));
    if (!isRecord(parsed)) throw new Error("not an object");
    return parsed;
  } catch {
    return fail(422, "identity_invalid", "ChatGPT returned an invalid signed identity.");
  }
}

async function readResponseText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > MAXIMUM_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      fail(503, "auth_unavailable", "ChatGPT authentication returned too much data.");
    }
    chunks.push(part.value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(merged);
  } catch {
    return fail(503, "auth_unavailable", "ChatGPT authentication returned invalid text.");
  }
}

async function requestJson(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      ...init,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return fail(503, "auth_unavailable", "ChatGPT authentication is temporarily unavailable.");
  }
  const text = await readResponseText(response);
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    return fail(503, "auth_unavailable", "ChatGPT authentication returned invalid data.");
  }
  if (!response.ok) {
    const errorCode =
      isRecord(body) && typeof body.error === "string" ? body.error : null;
    if (errorCode === "invalid_grant") {
      fail(409, "reauthorization_required", "ChatGPT authorization expired. Start sign-in again.");
    }
    fail(503, "auth_unavailable", "ChatGPT authentication could not be completed.");
  }
  return body;
}

async function loadDiscovery(fetchFn: typeof fetch): Promise<Discovery> {
  const body = await requestJson(fetchFn, OPENAI_DISCOVERY_URL, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (
    !isRecord(body) ||
    body.issuer !== OPENAI_ISSUER ||
    body.authorization_endpoint !== OPENAI_AUTHORIZE_URL ||
    body.token_endpoint !== OPENAI_TOKEN_URL ||
    body.jwks_uri !== OPENAI_JWKS_URL ||
    typeof body.revocation_endpoint !== "string"
  ) {
    fail(503, "discovery_invalid", "ChatGPT authentication discovery did not match the trusted issuer.");
  }
  let revocation: URL;
  try {
    revocation = new URL(body.revocation_endpoint);
  } catch {
    return fail(503, "discovery_invalid", "ChatGPT authentication discovery did not match the trusted issuer.");
  }
  if (
    revocation.protocol !== "https:" ||
    revocation.origin !== OPENAI_ISSUER ||
    revocation.username ||
    revocation.password ||
    revocation.search ||
    revocation.hash
  ) {
    fail(503, "discovery_invalid", "ChatGPT authentication discovery did not match the trusted issuer.");
  }
  return {
    issuer: OPENAI_ISSUER,
    authorizationEndpoint: OPENAI_AUTHORIZE_URL,
    tokenEndpoint: OPENAI_TOKEN_URL,
    jwksUri: OPENAI_JWKS_URL,
    revocationEndpoint: revocation.href,
  };
}

function parseScopes(value: unknown): readonly string[] {
  if (typeof value !== "string" || value.length > 2_048) {
    fail(422, "scope_invalid", "ChatGPT did not return the required consent scopes.");
  }
  const scopes = [...new Set(value.split(/\s+/u).filter(Boolean))].sort();
  if (
    scopes.length > 32 ||
    scopes.some((scope) => !/^[a-z0-9.:/_-]{1,120}$/iu.test(scope)) ||
    REQUIRED_SCOPES.some((required) => !scopes.includes(required))
  ) {
    fail(422, "scope_invalid", "ChatGPT did not return the required consent scopes.");
  }
  return scopes;
}

function parseTokenSet(value: unknown, requireIdToken: boolean): TokenSet {
  if (!isRecord(value)) {
    fail(503, "token_invalid", "ChatGPT returned an invalid token response.");
  }
  const idToken = value.id_token === undefined ? null : value.id_token;
  if (
    !safeToken(value.access_token) ||
    !safeToken(value.refresh_token) ||
    (requireIdToken && !safeToken(idToken)) ||
    (idToken !== null && !safeToken(idToken)) ||
    typeof value.token_type !== "string" ||
    value.token_type.toLowerCase() !== "bearer" ||
    !Number.isSafeInteger(value.expires_in) ||
    Number(value.expires_in) < 1 ||
    Number(value.expires_in) > 86_400
  ) {
    fail(503, "token_invalid", "ChatGPT returned an invalid token response.");
  }
  const earliestRefreshAt =
    value.earliest_refresh_at === undefined
      ? null
      : Number.isSafeInteger(value.earliest_refresh_at) &&
          Number(value.earliest_refresh_at) >= 0
        ? Number(value.earliest_refresh_at) * 1000
        : fail(503, "token_invalid", "ChatGPT returned an invalid token response.");
  return {
    accessToken: value.access_token,
    refreshToken: value.refresh_token,
    idToken,
    tokenType: "Bearer",
    expiresIn: Number(value.expires_in),
    earliestRefreshAt,
    scopes: parseScopes(value.scope),
  };
}

async function verifyIdToken(input: {
  fetchFn: typeof fetch;
  discovery: Discovery;
  idToken: string;
  clientId: string;
  expectedNonce: string | null;
  now: number;
}): Promise<VerifiedIdentity> {
  const parts = input.idToken.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) {
    fail(422, "identity_invalid", "ChatGPT returned an invalid signed identity.");
  }
  const header = base64urlJson(parts[0], 4_096);
  const claims = base64urlJson(parts[1], 32_768);
  if (
    header.alg !== "RS256" ||
    !boundedString(header.kid, 240) ||
    (header.typ !== undefined && header.typ !== "JWT")
  ) {
    rejectIdentity("identity_header");
  }
  const jwks = await requestJson(input.fetchFn, input.discovery.jwksUri, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!isRecord(jwks) || !Array.isArray(jwks.keys) || jwks.keys.length > 16) {
    fail(503, "jwks_invalid", "ChatGPT signing keys were unavailable.");
  }
  const jwk = jwks.keys.find(
    (candidate) =>
      isRecord(candidate) &&
      candidate.kid === header.kid &&
      candidate.kty === "RSA" &&
      (candidate.use === undefined || candidate.use === "sig") &&
      (candidate.alg === undefined || candidate.alg === "RS256")
  );
  if (!isRecord(jwk)) {
    rejectIdentity("identity_key");
  }
  let signature: Buffer;
  try {
    signature = Buffer.from(parts[2], "base64url");
  } catch {
    return fail(422, "identity_invalid", "ChatGPT returned an invalid signed identity.");
  }
  let verified = false;
  try {
    verified = verifySignature(
      "RSA-SHA256",
      Buffer.from(`${parts[0]}.${parts[1]}`, "ascii"),
      createPublicKey({
        key: jwk as import("node:crypto").JsonWebKey,
        format: "jwk",
      }),
      signature
    );
  } catch {
    verified = false;
  }
  if (!verified) {
    rejectIdentity("identity_signature");
  }
  const nowSeconds = Math.floor(input.now / 1000);
  if (claims.iss !== input.discovery.issuer) rejectIdentity("identity_issuer");
  // This registration trusts one audience. OIDC permits a single audience in an array.
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (audiences.length !== 1 || audiences[0] !== input.clientId) {
    rejectIdentity("identity_audience");
  }
  if (claims.azp !== undefined && claims.azp !== input.clientId) rejectIdentity("identity_party");
  if (!Number.isSafeInteger(claims.exp) || !Number.isSafeInteger(claims.iat)) rejectIdentity("identity_dates");
  if (Number(claims.exp) < nowSeconds - 5) rejectIdentity("identity_expired");
  if (Number(claims.iat) > nowSeconds + 5) rejectIdentity("identity_future");
  if (!boundedString(claims.sub, 512)) rejectIdentity("identity_subject");
  if (input.expectedNonce !== null) {
    if (typeof claims.nonce !== "string") rejectIdentity("identity_nonce_missing");
    if (!safeEqual(claims.nonce, input.expectedNonce)) rejectIdentity("identity_nonce_mismatch");
  }
  const email =
    typeof claims.email === "string" &&
    claims.email.length <= 320 &&
    /^[^\s@]+@[^\s@]+$/u.test(claims.email)
      ? claims.email
      : null;
  const name =
    typeof claims.name === "string" && claims.name.trim().length <= 160
      ? claims.name.trim() || null
      : null;
  return {
    issuer: OPENAI_ISSUER,
    subject: claims.sub,
    email,
    emailVerified: claims.email_verified === true,
    name,
  };
}

function maskEmail(email: string | null, verified: boolean): string | null {
  if (!email || !verified) return null;
  const [local, domain] = email.split("@");
  const domainParts = domain.split(".");
  const host = domainParts.shift() ?? "";
  const suffix = domainParts.length ? `.${domainParts.join(".")}` : "";
  return `${local.slice(0, 1)}***@${host.slice(0, 1)}***${suffix}`;
}

function hasPlanUsage(scopes: readonly string[]): boolean {
  return (
    scopes.includes("resource.invoke") &&
    scopes.includes("chatgpt.tokens.use.direct")
  );
}

function registrationId(hostId: string, profile: StoredProfile): string {
  // Older protected stores have one existing registration. Its first new sign-in rotates this identity.
  return createHash("sha256").update(JSON.stringify([
    hostId, profile.profileId, profile.issuer, profile.subject, profile.clientId, profile.registrationNonce ?? "legacy",
  ])).digest("hex");
}

function sanitizeStatus(store: StoredAccounts, now: number): ChatGPTAccountsStatus {
  return {
    hostId: store.hostId,
    maximumProfiles: CHATGPT_ACCOUNT_MAXIMUM_PROFILES,
    activeProfileId: store.activeProfileId,
    profiles: store.profiles.map((profile) => ({
      profileId: profile.profileId,
      displayLabel: profile.displayLabel,
      maskedEmail: maskEmail(profile.email, profile.emailVerified),
      connected: profile.connected,
      active:
        profile.connected && store.activeProfileId === profile.profileId,
      planUsageEnabled: profile.connected && hasPlanUsage(profile.scopes),
      accessTokenExpiresAt:
        profile.connected && profile.accessTokenExpiresAt !== null
          ? new Date(profile.accessTokenExpiresAt).toISOString()
          : null,
      reauthorizationRequired:
        !profile.connected ||
        profile.refreshToken === null ||
        profile.refreshTokenExpiresAt === null ||
        profile.refreshTokenExpiresAt <= now,
    })),
  };
}

function validateStoredAccounts(value: unknown): StoredAccounts {
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "version",
      "revision",
      "hostId",
      "activeProfileId",
      "profiles",
      "pending",
    ]) ||
    value.version !== STORE_VERSION ||
    !Number.isSafeInteger(value.revision) ||
    Number(value.revision) < 0 ||
    typeof value.hostId !== "string" ||
    !/^urn:uuid:[0-9a-f-]{36}$/u.test(value.hostId) ||
    (value.activeProfileId !== null &&
      (typeof value.activeProfileId !== "string" ||
        !/^[a-f0-9]{24}$/u.test(value.activeProfileId))) ||
    !Array.isArray(value.profiles) ||
    value.profiles.length > CHATGPT_ACCOUNT_MAXIMUM_PROFILES ||
    !Array.isArray(value.pending) ||
    value.pending.length > CHATGPT_ACCOUNT_MAXIMUM_PROFILES
  ) {
    fail(503, "store_invalid", "The protected ChatGPT account store is invalid.");
  }
  const profileIds = new Set<string>();
  const profiles: StoredProfile[] = value.profiles.map((entry) => {
    if (
      !isRecord(entry) ||
      !exactKeys(entry, [
        "profileId",
        ...("registrationNonce" in entry ? ["registrationNonce"] : []),
        "displayLabel",
        "issuer",
        "subject",
        "clientId",
        "email",
        "emailVerified",
        "name",
        "connected",
        "accessToken",
        "refreshToken",
        "idToken",
        "tokenType",
        "scopes",
        "accessTokenExpiresAt",
        "refreshTokenExpiresAt",
        "earliestRefreshAt",
        "savedAt",
      ]) ||
      ("registrationNonce" in entry && (typeof entry.registrationNonce !== "string" || !/^[a-f0-9]{32}$/.test(entry.registrationNonce))) ||
      !boundedString(entry.profileId, 24) ||
      !/^[a-f0-9]{24}$/u.test(entry.profileId) ||
      profileIds.has(entry.profileId) ||
      !boundedString(entry.displayLabel, 80) ||
      entry.issuer !== OPENAI_ISSUER ||
      !boundedString(entry.subject, 512) ||
      !validIssuedClientId(entry.clientId) ||
      (entry.email !== null &&
        (typeof entry.email !== "string" || entry.email.length > 320)) ||
      typeof entry.emailVerified !== "boolean" ||
      (entry.name !== null &&
        (typeof entry.name !== "string" || entry.name.length > 160)) ||
      typeof entry.connected !== "boolean" ||
      (entry.accessToken !== null && !safeToken(entry.accessToken)) ||
      (entry.refreshToken !== null && !safeToken(entry.refreshToken)) ||
      (entry.idToken !== null && !safeToken(entry.idToken)) ||
      (entry.tokenType !== null && entry.tokenType !== "Bearer") ||
      !Array.isArray(entry.scopes) ||
      entry.scopes.some((scope) => typeof scope !== "string") ||
      (entry.accessTokenExpiresAt !== null &&
        !Number.isSafeInteger(entry.accessTokenExpiresAt)) ||
      (entry.refreshTokenExpiresAt !== null &&
        !Number.isSafeInteger(entry.refreshTokenExpiresAt)) ||
      (entry.earliestRefreshAt !== null &&
        !Number.isSafeInteger(entry.earliestRefreshAt)) ||
      !Number.isSafeInteger(entry.savedAt)
    ) {
      fail(503, "store_invalid", "The protected ChatGPT account store is invalid.");
    }
    profileIds.add(entry.profileId);
    return entry as unknown as StoredProfile;
  });
  if (
    value.activeProfileId !== null &&
    !profiles.some(
      (profile) =>
        profile.profileId === value.activeProfileId && profile.connected
    )
  ) {
    fail(503, "store_invalid", "The protected ChatGPT account store is invalid.");
  }
  const states = new Set<string>();
  const pending: PendingAuthorization[] = value.pending.map((entry) => {
    if (
      !isRecord(entry) ||
      !exactKeys(entry, [
        "state",
        "nonce",
        "codeVerifier",
        "redirectUri",
        "profileId",
        "expectedClientId",
        "createdAt",
        "expiresAt",
      ]) ||
      !safeToken(entry.state, 256) ||
      states.has(entry.state) ||
      !safeToken(entry.nonce, 256) ||
      !safeToken(entry.codeVerifier, 256) ||
      typeof entry.redirectUri !== "string" ||
      validateChatGPTCallbackUrl(entry.redirectUri) !== entry.redirectUri ||
      (entry.profileId !== null &&
        (typeof entry.profileId !== "string" ||
          !profileIds.has(entry.profileId))) ||
      (entry.expectedClientId !== null &&
        !validIssuedClientId(entry.expectedClientId)) ||
      !Number.isSafeInteger(entry.createdAt) ||
      !Number.isSafeInteger(entry.expiresAt) ||
      Number(entry.expiresAt) <= Number(entry.createdAt)
    ) {
      fail(503, "store_invalid", "The protected ChatGPT account store is invalid.");
    }
    states.add(entry.state);
    return entry as unknown as PendingAuthorization;
  });
  return {
    version: STORE_VERSION,
    revision: Number(value.revision),
    hostId: value.hostId,
    activeProfileId: value.activeProfileId,
    profiles,
    pending,
  };
}

function runDpapi(operation: "protect" | "unprotect", input: Uint8Array): Promise<Uint8Array> {
  if (process.platform !== "win32") {
    return Promise.reject(
      new ChatGPTAccountsError(
        503,
        "credential_protection_unavailable",
        "Windows user credential protection is unavailable."
      )
    );
  }
  const script = path.join(
    CODEXFORGE_PROJECT_ROOT,
    "scripts",
    "codexforge-chatgpt-dpapi.ps1"
  );
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
        "-Operation",
        operation,
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
    );
    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let settled = false;
    const timer = setTimeout(() => child.kill(), 10_000);
    const rejectSafely = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new ChatGPTAccountsError(
          503,
          "credential_protection_unavailable",
          "Windows user credential protection failed safely."
        )
      );
    };
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > 2 * 1024 * 1024) {
        child.kill();
        rejectSafely();
      } else {
        stdout.push(chunk);
      }
    });
    child.stderr.resume();
    child.once("error", rejectSafely);
    child.once("exit", (code) => {
      if (settled) return;
      if (code !== 0) return rejectSafely();
      try {
        const output = Buffer.concat(stdout).toString("ascii").trim();
        if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(output)) {
          return rejectSafely();
        }
        settled = true;
        clearTimeout(timer);
        resolve(Buffer.from(output, "base64"));
      } catch {
        rejectSafely();
      }
    });
    child.stdin.end(Buffer.from(input).toString("base64"), "ascii");
  });
}

function acquireWindowsAccountStoreLock(
  lockFile: string
): Promise<AccountStoreLockLease> {
  if (process.platform !== "win32") {
    return Promise.reject(
      new ChatGPTAccountsError(
        503,
        "account_store_lock_unavailable",
        "Windows account-store locking is unavailable."
      )
    );
  }
  const script = path.join(
    CODEXFORGE_PROJECT_ROOT,
    "scripts",
    "codexforge-chatgpt-account-lock.ps1"
  );
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
        "-LockFile",
        lockFile,
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
    );
    let settled = false;
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      if (!settled) {
        settled = true;
        reject(
          new ChatGPTAccountsError(
            503,
            "account_store_lock_unavailable",
            "ChatGPT account-store locking failed safely."
          )
        );
      }
    }, 10_000);
    const failLock = (busy: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new ChatGPTAccountsError(
          busy ? 409 : 503,
          busy ? "account_store_busy" : "account_store_lock_unavailable",
          busy
            ? "ChatGPT account settings are busy. Try again."
            : "ChatGPT account-store locking failed safely."
        )
      );
    };
    child.stderr.resume();
    child.once("error", () => failLock(false));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (settled) return;
      output += chunk;
      if (output.length > 32) {
        child.kill();
        failLock(false);
        return;
      }
      if (output.includes("\n")) {
        if (output.trim() !== "READY") {
          child.kill();
          failLock(false);
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve({
          release: () =>
            new Promise<void>((releaseResolve) => {
              const releaseTimer = setTimeout(() => {
                child.kill();
                releaseResolve();
              }, 5_000);
              child.once("exit", () => {
                clearTimeout(releaseTimer);
                releaseResolve();
              });
              child.stdin.end("release\n", "utf8");
            }),
        });
      }
    });
    child.once("exit", (code) => {
      if (!settled) failLock(code === 2);
    });
  });
}

function defaultDataRoot(): string {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData || !path.isAbsolute(localAppData)) {
    fail(503, "credential_store_unavailable", "The local ChatGPT account store is unavailable.");
  }
  return path.join(localAppData, "CodexForge", "ChatGPT Accounts");
}

export function createChatGPTAccountDataProtector(): CredentialProtector {
  return {
    protect: (plain) => runDpapi("protect", plain),
    unprotect: (cipher) => runDpapi("unprotect", cipher),
  };
}

async function ensureSafeDirectory(dataRoot: string): Promise<void> {
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });
  const stats = await lstat(dataRoot);
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    fail(503, "credential_store_unavailable", "The local ChatGPT account store is unsafe.");
  }
}

async function assertSafeFile(file: string): Promise<boolean> {
  try {
    const stats = await lstat(file);
    if (!stats.isFile() || stats.isSymbolicLink() || stats.size > 1024 * 1024) {
      fail(503, "credential_store_unavailable", "The local ChatGPT account store is unsafe.");
    }
    return true;
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return false;
    throw error;
  }
}

function createInitialStore(randomUuidFn: typeof randomUUID): StoredAccounts {
  return {
    version: STORE_VERSION,
    revision: 0,
    hostId: `urn:uuid:${randomUuidFn()}`,
    activeProfileId: null,
    profiles: [],
    pending: [],
  };
}

function createAccountsService(options: AccountsServiceOptions) {
  const storeFile = path.join(options.dataRoot, STORE_FILE_NAME);
  const lockFile = path.join(options.dataRoot, LOCK_FILE_NAME);

  async function loadStore(): Promise<StoredAccounts> {
    if (!(await assertSafeFile(storeFile))) {
      return createInitialStore(options.randomUuidFn);
    }
    const cipher = await readFile(storeFile);
    const plain = await options.protector.unprotect(cipher);
    if (plain.byteLength > 1024 * 1024) {
      fail(503, "store_invalid", "The protected ChatGPT account store is invalid.");
    }
    try {
      return validateStoredAccounts(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain))
      );
    } catch (error) {
      if (error instanceof ChatGPTAccountsError) throw error;
      return fail(503, "store_invalid", "The protected ChatGPT account store is invalid.");
    }
  }

  async function saveStore(store: StoredAccounts): Promise<void> {
    const next = validateStoredAccounts({
      ...store,
      revision: store.revision + 1,
    });
    const plain = Buffer.from(JSON.stringify(next), "utf8");
    const cipher = await options.protector.protect(plain);
    const temporary = path.join(
      options.dataRoot,
      `${STORE_FILE_NAME}.${options.randomBytesFn(12).toString("hex")}.tmp`
    );
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(cipher);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temporary, storeFile);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
    store.revision = next.revision;
  }

  async function withLockedStore<T>(
    operation: (store: StoredAccounts) => Promise<T>
  ): Promise<T> {
    await ensureSafeDirectory(options.dataRoot);
    if (await assertSafeFile(lockFile)) {
      const stats = await lstat(lockFile);
      if (stats.size !== 0) {
        fail(503, "credential_store_unavailable", "The local ChatGPT account lock is invalid.");
      }
    }
    const lock = await options.acquireLock(lockFile);
    try {
      return await operation(await loadStore());
    } finally {
      await lock.release();
    }
  }

  function prunePending(store: StoredAccounts): boolean {
    const retained = store.pending.filter((attempt) => attempt.expiresAt > options.now());
    if (retained.length === store.pending.length) return false;
    store.pending = retained;
    return true;
  }

  async function getStatus(): Promise<ChatGPTAccountsStatus> {
    return withLockedStore(async (store) => {
      const changed = prunePending(store);
      if (changed || !(await assertSafeFile(storeFile))) await saveStore(store);
      return sanitizeStatus(store, options.now());
    });
  }

  // Keep registration selection and local policy decisions in the same critical
  // section. Consumers receive sanitized metadata and must not await transport here.
  function withRegistrationSnapshot<T>(read: (status: ChatGPTAccountsStatus, dataRoot: string, activeRegistrationId: string | null) => T): Promise<T> {
    return withLockedStore(async store => {
      const profile = store.profiles.find(entry => entry.profileId === store.activeProfileId && entry.connected);
      return read(sanitizeStatus(store, options.now()), options.dataRoot, profile ? registrationId(store.hostId, profile) : null);
    });
  }

  async function beginAuthorization(input: {
    callbackUrl: string;
    profileId?: string;
  }): Promise<Readonly<{ authorizationUrl: string; expiresAt: string }>> {
    const redirectUri = validateChatGPTCallbackUrl(input.callbackUrl);
    return withLockedStore(async (store) => {
      prunePending(store);
      let profile: StoredProfile | null = null;
      if (input.profileId !== undefined) {
        validateProfileId(input.profileId);
        profile =
          store.profiles.find((entry) => entry.profileId === input.profileId) ??
          null;
        if (!profile) {
          fail(404, "profile_not_found", "The selected ChatGPT account was not found.");
        }
      } else {
        const newAttempts = store.pending.filter(
          (attempt) => attempt.profileId === null
        ).length;
        if (
          store.profiles.length + newAttempts >=
          CHATGPT_ACCOUNT_MAXIMUM_PROFILES
        ) {
          fail(409, "profile_limit", "All three account slots are saved or awaiting sign-in. Choose a saved account or finish a pending sign-in.");
        }
      }
      if (store.pending.length >= CHATGPT_ACCOUNT_MAXIMUM_PROFILES) {
        fail(409, "authorization_pending", "Finish or wait for an existing ChatGPT sign-in attempt.");
      }
      const state = options.randomBytesFn(32).toString("base64url");
      const nonce = options.randomBytesFn(32).toString("base64url");
      const codeVerifier = options.randomBytesFn(48).toString("base64url");
      const codeChallenge = createHash("sha256")
        .update(codeVerifier, "ascii")
        .digest("base64url");
      const expiresAt = options.now() + AUTHORIZATION_WINDOW_MS;
      store.pending.push({
        state,
        nonce,
        codeVerifier,
        redirectUri,
        profileId: profile?.profileId ?? null,
        expectedClientId: profile?.clientId ?? null,
        createdAt: options.now(),
        expiresAt,
      });
      await saveStore(store);
      const authorization = new URL(OPENAI_AUTHORIZE_URL);
      authorization.searchParams.set(
        "client_id",
        profile?.clientId ?? DYNAMIC_CLIENT_ID
      );
      if (!profile) authorization.searchParams.set("agent_name_hint", AGENT_NAME);
      authorization.searchParams.set("ext_agent_host_id", store.hostId);
      authorization.searchParams.set("response_type", "code");
      authorization.searchParams.set("redirect_uri", redirectUri);
      authorization.searchParams.set("scope", REQUIRED_SCOPES.join(" "));
      authorization.searchParams.set("resource", OPENAI_RESOURCE);
      authorization.searchParams.set("state", state);
      authorization.searchParams.set("nonce", nonce);
      authorization.searchParams.set("code_challenge_method", "S256");
      authorization.searchParams.set("code_challenge", codeChallenge);
      return {
        authorizationUrl: authorization.href,
        expiresAt: new Date(expiresAt).toISOString(),
      };
    });
  }

  async function takePending(
    state: string,
    callbackUrl: string
  ): Promise<PendingAuthorization> {
    if (!safeToken(state, 256)) {
      fail(400, "state_invalid", "The ChatGPT sign-in state is invalid or expired.");
    }
    const redirectUri = validateChatGPTCallbackUrl(callbackUrl);
    return withLockedStore(async (store) => {
      prunePending(store);
      const index = store.pending.findIndex((entry) => safeEqual(entry.state, state));
      if (index < 0) {
        fail(400, "state_invalid", "The ChatGPT sign-in state is invalid or expired.");
      }
      const pending = store.pending[index];
      store.pending.splice(index, 1);
      await saveStore(store);
      if (
        pending.expiresAt <= options.now() ||
        !safeEqual(pending.redirectUri, redirectUri)
      ) {
        fail(400, "state_invalid", "The ChatGPT sign-in state is invalid or expired.");
      }
      return pending;
    });
  }

  async function exchangeCode(input: {
    clientId: string;
    code: string;
    pending: PendingAuthorization;
  }): Promise<TokenSet> {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: input.clientId,
      code: input.code,
      code_verifier: input.pending.codeVerifier,
      redirect_uri: input.pending.redirectUri,
      resource: OPENAI_RESOURCE,
    });
    return parseTokenSet(
      await requestJson(options.fetchFn, OPENAI_TOKEN_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      }),
      true
    );
  }

  async function completeCallback(input: {
    callbackUrl: string;
    state: string;
    code?: string;
    clientId?: string;
    error?: string;
  }): Promise<Readonly<{ outcome: "connected" | "cancelled"; profileId: string | null }>> {
    const pending = await takePending(input.state, input.callbackUrl);
    if (input.error !== undefined) {
      if (input.error === "access_denied") {
        return { outcome: "cancelled", profileId: pending.profileId };
      }
      fail(400, "authorization_failed", "ChatGPT sign-in was not completed.");
    }
    if (!safeToken(input.code, 8_192)) {
      fail(400, "code_invalid", "ChatGPT sign-in did not return a valid authorization code.");
    }
    let clientId: string;
    if (pending.expectedClientId === null) {
      if (
        !validIssuedClientId(input.clientId)
      ) {
        fail(400, "registration_incomplete", "ChatGPT registration did not return an issued client ID.");
      }
      clientId = input.clientId;
    } else {
      if (
        input.clientId !== undefined &&
        !safeEqual(input.clientId, pending.expectedClientId)
      ) {
        fail(422, "client_mismatch", "ChatGPT returned a different account registration.");
      }
      clientId = pending.expectedClientId;
    }
    const discovery = await loadDiscovery(options.fetchFn);
    const tokens = await exchangeCode({ clientId, code: input.code, pending });
    const identity = await verifyIdToken({
      fetchFn: options.fetchFn,
      discovery,
      idToken: tokens.idToken!,
      clientId,
      expectedNonce: pending.nonce,
      now: options.now(),
    });
    return withLockedStore(async (store) => {
      let profile =
        pending.profileId === null
          ? store.profiles.find(
              (entry) =>
                entry.issuer === identity.issuer &&
                entry.clientId === clientId &&
                entry.subject === identity.subject
            ) ?? null
          : store.profiles.find(
              (entry) => entry.profileId === pending.profileId
            ) ?? null;
      if (pending.profileId !== null) {
        if (
          !profile ||
          profile.clientId !== clientId ||
          profile.issuer !== identity.issuer ||
          profile.subject !== identity.subject
        ) {
          fail(422, "identity_mismatch", "ChatGPT returned a different account identity.");
        }
      }
      if (!profile) {
        if (store.profiles.length >= CHATGPT_ACCOUNT_MAXIMUM_PROFILES) {
          fail(409, "profile_limit", "The ChatGPT account limit was reached before sign-in completed.");
        }
        const usedLabels = new Set(store.profiles.map((entry) => entry.displayLabel));
        let slot = 1;
        while (usedLabels.has(`ChatGPT account ${slot}`)) slot += 1;
        profile = {
          profileId: options.randomBytesFn(12).toString("hex"),
          displayLabel: `ChatGPT account ${slot}`,
          issuer: identity.issuer,
          subject: identity.subject,
          clientId,
          email: null,
          emailVerified: false,
          name: null,
          connected: false,
          accessToken: null,
          refreshToken: null,
          idToken: null,
          tokenType: null,
          scopes: [],
          accessTokenExpiresAt: null,
          refreshTokenExpiresAt: null,
          earliestRefreshAt: null,
          savedAt: options.now(),
        };
        store.profiles.push(profile);
      }
      profile.email = identity.email;
      profile.emailVerified = identity.emailVerified;
      profile.name = identity.name;
      profile.registrationNonce = options.randomBytesFn(16).toString("hex");
      profile.connected = true;
      profile.accessToken = tokens.accessToken;
      profile.refreshToken = tokens.refreshToken;
      profile.idToken = tokens.idToken;
      profile.tokenType = tokens.tokenType;
      profile.scopes = [...tokens.scopes];
      profile.accessTokenExpiresAt = options.now() + tokens.expiresIn * 1000;
      profile.refreshTokenExpiresAt = options.now() + REFRESH_TOKEN_LIFETIME_MS;
      profile.earliestRefreshAt = tokens.earliestRefreshAt;
      profile.savedAt = options.now();
      store.activeProfileId = profile.profileId;
      await saveStore(store);
      return { outcome: "connected", profileId: profile.profileId };
    });
  }

  async function selectProfile(profileId: string): Promise<ChatGPTAccountsStatus> {
    validateProfileId(profileId);
    return withLockedStore(async (store) => {
      const profile = store.profiles.find((entry) => entry.profileId === profileId);
      if (!profile) fail(404, "profile_not_found", "The selected ChatGPT account was not found.");
      if (!profile.connected || !hasPlanUsage(profile.scopes)) {
        fail(409, "profile_not_connected", "Reconnect this ChatGPT account before selecting it.");
      }
      store.activeProfileId = profileId;
      await saveStore(store);
      return sanitizeStatus(store, options.now());
    });
  }

  async function refreshProfile(profileId: string, expectedRegistrationId?: string): Promise<ChatGPTAccountsStatus> {
    validateProfileId(profileId);
    return withLockedStore(async (store) => {
      const profile = store.profiles.find((entry) => entry.profileId === profileId);
      if (!profile) fail(404, "profile_not_found", "The selected ChatGPT account was not found.");
      if (expectedRegistrationId !== undefined && (store.activeProfileId !== profileId || registrationId(store.hostId, profile) !== expectedRegistrationId)) {
        fail(409, "account_changed", "The selected ChatGPT registration changed.");
      }
      if (
        !profile.connected ||
        !profile.refreshToken ||
        !profile.refreshTokenExpiresAt ||
        profile.refreshTokenExpiresAt <= options.now()
      ) {
        fail(409, "reauthorization_required", "Reconnect this ChatGPT account before continuing.");
      }
      if (
        profile.earliestRefreshAt !== null &&
        profile.earliestRefreshAt > options.now()
      ) {
        fail(409, "refresh_too_early", "This ChatGPT account cannot be refreshed yet.");
      }
      const discovery = await loadDiscovery(options.fetchFn);
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: profile.clientId,
        refresh_token: profile.refreshToken,
        resource: OPENAI_RESOURCE,
      });
      const tokens = parseTokenSet(
        await requestJson(options.fetchFn, discovery.tokenEndpoint, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body,
        }),
        false
      );
      if (tokens.idToken !== null) {
        const identity = await verifyIdToken({
          fetchFn: options.fetchFn,
          discovery,
          idToken: tokens.idToken,
          clientId: profile.clientId,
          expectedNonce: null,
          now: options.now(),
        });
        if (
          identity.issuer !== profile.issuer ||
          identity.subject !== profile.subject
        ) {
          fail(422, "identity_mismatch", "ChatGPT refresh returned a different account identity.");
        }
        profile.idToken = tokens.idToken;
        profile.email = identity.email;
        profile.emailVerified = identity.emailVerified;
        profile.name = identity.name;
      }
      profile.accessToken = tokens.accessToken;
      profile.refreshToken = tokens.refreshToken;
      profile.tokenType = tokens.tokenType;
      profile.scopes = [...tokens.scopes];
      profile.accessTokenExpiresAt = options.now() + tokens.expiresIn * 1000;
      profile.refreshTokenExpiresAt = options.now() + REFRESH_TOKEN_LIFETIME_MS;
      profile.earliestRefreshAt = tokens.earliestRefreshAt;
      profile.savedAt = options.now();
      await saveStore(store);
      return sanitizeStatus(store, options.now());
    });
  }

  async function disconnectProfile(
    profileId: string
  ): Promise<Readonly<{ status: ChatGPTAccountsStatus; revocationConfirmed: boolean }>> {
    validateProfileId(profileId);
    return withLockedStore(async (store) => {
      const profile = store.profiles.find((entry) => entry.profileId === profileId);
      if (!profile) fail(404, "profile_not_found", "The selected ChatGPT account was not found.");
      let revocationConfirmed = false;
      if (profile.connected && profile.refreshToken) {
        try {
          const discovery = await loadDiscovery(options.fetchFn);
          const response = await options.fetchFn(discovery.revocationEndpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Accept: "application/json",
            },
            body: new URLSearchParams({
              token: profile.refreshToken,
              token_type_hint: "refresh_token",
              client_id: profile.clientId,
            }),
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(15_000),
          });
          revocationConfirmed = response.status === 200;
        } catch {
          revocationConfirmed = false;
        }
      }
      profile.connected = false;
      profile.accessToken = null;
      profile.refreshToken = null;
      profile.idToken = null;
      profile.tokenType = null;
      profile.scopes = [];
      profile.accessTokenExpiresAt = null;
      profile.refreshTokenExpiresAt = null;
      profile.earliestRefreshAt = null;
      profile.savedAt = options.now();
      if (store.activeProfileId === profileId) store.activeProfileId = null;
      store.pending = store.pending.filter(
        (attempt) => attempt.profileId !== profileId
      );
      await saveStore(store);
      return {
        status: sanitizeStatus(store, options.now()),
        revocationConfirmed,
      };
    });
  }

  async function getReviewAccess(
    profileId: string, expectedRegistrationId?: string
  ): Promise<Readonly<{ accessToken: string }>> {
    validateProfileId(profileId);
    let status = await withLockedStore(async (store) => {
      const profile = store.profiles.find((entry) => entry.profileId === profileId);
      if (
        !profile ||
        store.activeProfileId !== profileId ||
        !profile.connected ||
        (expectedRegistrationId !== undefined && registrationId(store.hostId, profile) !== expectedRegistrationId) ||
        !profile.accessToken ||
        !hasPlanUsage(profile.scopes)
      ) {
        fail(403, "review_access_denied", "The selected ChatGPT account is not approved for this review.");
      }
      return {
        accessToken: profile.accessToken,
        expiresAt: profile.accessTokenExpiresAt ?? 0,
      };
    });
    if (status.expiresAt <= options.now() + REFRESH_SKEW_MS) {
      await refreshProfile(profileId, expectedRegistrationId);
      status = await withLockedStore(async (store) => {
        const profile = store.profiles.find((entry) => entry.profileId === profileId);
        if (
          !profile ||
          store.activeProfileId !== profileId ||
          !profile.connected ||
          (expectedRegistrationId !== undefined && registrationId(store.hostId, profile) !== expectedRegistrationId) ||
          !profile.accessToken ||
          !hasPlanUsage(profile.scopes) ||
          !profile.accessTokenExpiresAt ||
          profile.accessTokenExpiresAt <= options.now()
        ) {
          fail(403, "review_access_denied", "The selected ChatGPT account is not approved for this review.");
        }
        return {
          accessToken: profile.accessToken,
          expiresAt: profile.accessTokenExpiresAt,
        };
      });
    }
    return { accessToken: status.accessToken };
  }

  return Object.freeze({
    getStatus,
    withRegistrationSnapshot,
    beginAuthorization,
    completeCallback,
    selectProfile,
    refreshProfile,
    disconnectProfile,
    getReviewAccess,
  });
}

export type ChatGPTAccountsService = ReturnType<typeof createAccountsService>;

export function createChatGPTAccountsServiceForTesting(input: {
  dataRoot: string;
  protector?: CredentialProtector;
  fetchFn: typeof fetch;
  now?: () => number;
  randomBytesFn?: typeof randomBytes;
  randomUuidFn?: typeof randomUUID;
  acquireLock?: AccountStoreLockProvider;
}): ChatGPTAccountsService {
  const passthrough: CredentialProtector = {
    protect: async (value) => Uint8Array.from(value),
    unprotect: async (value) => Uint8Array.from(value),
  };
  return createAccountsService({
    dataRoot: input.dataRoot,
    protector: input.protector ?? passthrough,
    fetchFn: input.fetchFn,
    now: input.now ?? Date.now,
    randomBytesFn: input.randomBytesFn ?? randomBytes,
    randomUuidFn: input.randomUuidFn ?? randomUUID,
    acquireLock:
      input.acquireLock ??
      (async () => ({ release: async () => undefined })),
  });
}

let productionService: ChatGPTAccountsService | null = null;

export function getChatGPTAccountsService(): ChatGPTAccountsService {
  productionService ??= createAccountsService({
    dataRoot: defaultDataRoot(),
    protector: createChatGPTAccountDataProtector(),
    fetchFn: fetch,
    now: Date.now,
    randomBytesFn: randomBytes,
    randomUuidFn: randomUUID,
    acquireLock: acquireWindowsAccountStoreLock,
  });
  return productionService;
}

export async function getActiveChatGPTReviewAccess(
  profileId: string, expectedRegistrationId?: string
): Promise<{ accessToken: string }> {
  return getChatGPTAccountsService().getReviewAccess(profileId, expectedRegistrationId);
}
