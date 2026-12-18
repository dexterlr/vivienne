import "server-only";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createChatGPTAccountDataProtector } from "../chatgpt/accounts.server";
import { isAccountDisplayName } from "./account-status";
import type { SocialIdentity, SocialProviderId, SocialToken } from "./provider-types";

export const socialProviders = ["instagram", "youtube", "tiktok"] as const;
export type ActiveGrant = { identity: SocialIdentity; token: SocialToken; connectionVersion: string };
export type PendingGrant = {
  identity: SocialIdentity; token: SocialToken; sessionHash: string; pendingId: string; expiresAt: number;
};
export type StartedGrant = {
  stateHash: string; sessionHash: string; expiresAt: number; verifier: string | null; redirectUri: string; scopes: string[];
};
type ProviderSlot = { active?: ActiveGrant; pending?: PendingGrant; started?: StartedGrant };
type AccountState = { format: "social-accounts-v1"; providers: Record<SocialProviderId, ProviderSlot> };
export type AccountProtector = ReturnType<typeof createChatGPTAccountDataProtector>;
export type AccountStoreOptions = { directory: string; protector: AccountProtector; summaryProtector?: AccountProtector };
export type StoredSocialAccountSummary = Partial<Record<SocialProviderId, { displayName: string; expiresAt: number | null }>>;
const MAX_BYTES = 1024 * 1024;
const VAULT = "social-accounts.v1.dpapi";
const SUMMARY = "social-account-status.v1.dpapi";
const FORMAT = "social-account-status-v1";
const MARKER = Buffer.from(FORMAT + "\n", "ascii");
const MAX_SUMMARY = 16 * 1024;
function unavailable() { return new Error("Protected social account storage is unavailable. Check the local Windows user and try again."); }
function empty(): AccountState {
  return { format: "social-accounts-v1", providers: { instagram: {}, youtube: {}, tiktok: {} } };
}
function directory() {
  const local = process.env.LOCALAPPDATA;
  if (process.platform !== "win32" || !local || !path.isAbsolute(local) || local.startsWith("\\\\")) throw unavailable();
  return path.join(local, "CodexForge", "Social Accounts");
}
async function fileStat(file: string) {
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) throw unavailable();
    return stat;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw unavailable();
  }
}
function record(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === "object" && !Array.isArray(value)); }
export function validIdentity(value: unknown): value is SocialIdentity {
  return record(value) && typeof value.id === "string" && /^[A-Za-z0-9._:-]{1,256}$/.test(value.id) &&
    typeof value.displayName === "string" && value.displayName.trim().length > 0 && value.displayName.length <= 256 &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value.displayName);
}
export function validScopes(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 48 &&
    value.every(s => typeof s === "string" && /^[A-Za-z0-9._:/-]{1,256}$/.test(s)) && new Set(value).size === value.length;
}
const opaque = (v: unknown) => typeof v === "string" && /^[\x21-\x7e]{1,16384}$/.test(v);
export function validToken(value: unknown): value is SocialToken {
  return record(value) && opaque(value.accessToken) && (value.refreshToken === undefined || opaque(value.refreshToken)) &&
    validScopes(value.scopes) && (value.expiresAt === null || (typeof value.expiresAt === "number" && Number.isSafeInteger(value.expiresAt) && value.expiresAt > 0));
}
const nonce = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
const time = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
function validState(value: unknown): value is AccountState {
  if (!record(value) || value.format !== "social-accounts-v1" || !record(value.providers)) return false;
  const slots = value.providers;
  return Object.keys(slots).length === 3 && socialProviders.every(id => {
    const slot = slots[id];
    if (!record(slot)) return false;
    const { active, pending, started } = slot;
    return (active === undefined || (record(active) && validIdentity(active.identity) && validToken(active.token) && nonce(active.connectionVersion))) &&
      (pending === undefined || (record(pending) && validIdentity(pending.identity) && validToken(pending.token) &&
        nonce(pending.pendingId) && nonce(pending.sessionHash) && time(pending.expiresAt))) &&
      (started === undefined || (record(started) && nonce(started.sessionHash) && nonce(started.stateHash) && time(started.expiresAt) &&
        (started.verifier === null || nonce(started.verifier)) && typeof started.redirectUri === "string" && validScopes(started.scopes)));
  });
}

// The grant protector has a fixed legacy DPAPI entropy. A *different* entropy
// is required here: even a renamed, correctly prefixed grant cannot be unsealed by GET.
// Both programs are constants; no values from the filesystem or request enter the command line.
const dpapi = (operation: "protect" | "unprotect", bytes: Uint8Array): Promise<Uint8Array> => {
  const win = process.env.SystemRoot;
  if (process.platform !== "win32" || !win || !path.isAbsolute(win) || !bytes.length || bytes.length > MAX_SUMMARY) throw unavailable();
  const method = operation === "protect" ? "Protect" : "Unprotect";
  const command = `$ErrorActionPreference='Stop';try {
    Add-Type -AssemblyName System.Security
    $b=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $purpose=[Text.Encoding]::UTF8.GetBytes('CodexForge social status v1')
    $s=[Security.Cryptography.ProtectedData]::${method}($b,$purpose,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Convert]::ToBase64String($s))
  } catch { exit 1 }`;
  return new Promise((resolve, reject) => {
    const child = execFile(path.join(win, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoProfile", "-NoLogo", "-NonInteractive", "-Command", command],
      { windowsHide: true, timeout: 10_000, maxBuffer: 2 * MAX_SUMMARY, encoding: "ascii",
        env: { SystemRoot: win, NODE_ENV: process.env.NODE_ENV } },
      (error, stdout) => {
        if (error || !/^[A-Za-z0-9+/]+={0,2}$/.test(stdout)) return reject(unavailable());
        const out = Buffer.from(stdout, "base64");
        if (!out.length || out.length > MAX_SUMMARY) return reject(unavailable());
        resolve(out);
      });
    child.stdin?.on("error", () => reject(unavailable()));
    child.stdin?.end(Buffer.from(bytes).toString("base64"), "ascii");
  });
};
function summaryProtector(options?: AccountStoreOptions): AccountProtector {
  if (options) {
    if (!options.summaryProtector || options.summaryProtector === options.protector) throw unavailable();
    return options.summaryProtector;
  }
  return { protect: bytes => dpapi("protect", bytes), unprotect: bytes => dpapi("unprotect", bytes) };
}
const digest = (sealed: Uint8Array) => createHash("sha256").update(sealed).digest("hex");
async function replaceSealed(file: string, bytes: Uint8Array) {
  const tmp = path.join(path.dirname(file), randomUUID() + ".sealed.tmp");
  const handle = await open(tmp, "wx", 0o600);
  let committed = false;
  try {
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await rename(tmp, file); committed = true;
  } finally { if (!committed) await unlink(tmp).catch(() => undefined); }
}
async function saveSummary(root: string, state: AccountState, sealed: Uint8Array, options?: AccountStoreOptions) {
  const providers: StoredSocialAccountSummary = {};
  for (const id of socialProviders) {
    const active = state.providers[id].active;
    if (active) {
      if (!isAccountDisplayName(active.identity.displayName)) throw unavailable();
      providers[id] = { displayName: active.identity.displayName, expiresAt: active.token.expiresAt };
    }
  }
  const encoded = Buffer.from(JSON.stringify({ format: FORMAT, vaultDigest: digest(sealed), providers }));
  const cipher = await summaryProtector(options).protect(encoded);
  if (!cipher.byteLength || cipher.byteLength + MARKER.length > MAX_SUMMARY) throw unavailable();
  await replaceSealed(path.join(root, SUMMARY), Buffer.concat([MARKER, cipher]));
}
// Read only fixed, bounded, non-symlink files. An atomic replacement while reading is an unknown result.
async function boundedFile(file: string, max: number) {
  const st = await fileStat(file);
  if (!st) return null;
  if (!st.size || st.size > max) throw unavailable();
  const handle = await open(file, "r");
  try {
    const current = await handle.stat();
    if (!current.isFile() || st.ino !== current.ino || st.dev !== current.dev || st.size !== current.size) throw unavailable();
    const bytes = Buffer.alloc(st.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== st.size) throw unavailable();
    return bytes.subarray(0, offset);
  } finally { await handle.close(); }
}
/** Advisory only. Never consult this projection to authorize, refresh or dispatch anything. */
export async function readStoredSocialAccountSummary(options?: AccountStoreOptions): Promise<StoredSocialAccountSummary | null> {
  try {
    const root = options?.directory ?? directory();
    const dir = await lstat(root).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!dir) return {};
    if (!dir.isDirectory() || dir.isSymbolicLink()) return null;
    const vault = path.join(root, VAULT);
    if (!await fileStat(vault)) return {};
    const sealed = await boundedFile(path.join(root, SUMMARY), MAX_SUMMARY);
    if (!sealed || sealed.length <= MARKER.length || !sealed.subarray(0, MARKER.length).equals(MARKER)) return null;
    const decoded = await summaryProtector(options).unprotect(sealed.subarray(MARKER.length));
    if (!decoded.byteLength || decoded.byteLength > MAX_SUMMARY) return null;
    const data: unknown = JSON.parse(Buffer.from(decoded).toString("utf8"));
    if (!record(data) || Object.keys(data).length !== 3 || data.format !== FORMAT || !record(data.providers) ||
      typeof data.vaultDigest !== "string" || !/^[0-9a-f]{64}$/.test(data.vaultDigest)) return null;
    const result: StoredSocialAccountSummary = {};
    for (const [key, v] of Object.entries(data.providers)) {
      const id = socialProviders.find(p => p === key);
      if (!id || !record(v) || Object.keys(v).length !== 2 || !isAccountDisplayName(v.displayName) ||
        !(v.expiresAt === null || (typeof v.expiresAt === "number" && time(v.expiresAt)))) return null;
      result[id] = { displayName: v.displayName, expiresAt: v.expiresAt };
    }
    // Check the committed vault last: stale metadata from a crash/failed sidecar never reports saved.
    const ciphertext = await boundedFile(vault, MAX_BYTES);
    return ciphertext && data.vaultDigest === digest(ciphertext) ? result : null;
  } catch { return null; }
}

// A separate public-metadata-free DPAPI envelope; never write even temporary plaintext.
// Only the lock DB is SQLite. BEGIN IMMEDIATE is process-wide and automatically releases on crash.
export function createSocialAccountStore(options?: AccountStoreOptions) {
  const protector = options?.protector ?? createChatGPTAccountDataProtector();
  const root = () => options?.directory ?? directory();
  const file = () => path.join(root(), VAULT);
  async function ensureDirectory(create: boolean) {
    try {
      if (create) await mkdir(root(), { recursive: true, mode: 0o700 });
      const st = await lstat(root());
      if (!st.isDirectory() || st.isSymbolicLink()) throw unavailable();
      return true;
    } catch (error) {
      if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw unavailable();
    }
  }
  async function read(): Promise<AccountState> {
    try {
      if (!await ensureDirectory(false) || !await fileStat(file())) return empty();
      const sealed = await readFile(file());
      if (!sealed.length || sealed.byteLength > MAX_BYTES) throw unavailable();
      const plain = await protector.unprotect(sealed);
      if (!plain.byteLength || plain.byteLength > MAX_BYTES) throw unavailable();
      const state: unknown = JSON.parse(Buffer.from(plain).toString("utf8"));
      if (!validState(state)) throw unavailable();
      return state;
    } catch { throw unavailable(); }
  }
  async function write(state: AccountState) {
    try {
      if (!validState(state)) throw unavailable();
      const plain = Buffer.from(JSON.stringify(state), "utf8");
      if (plain.length > MAX_BYTES) throw unavailable();
      const sealed = await protector.protect(plain);
      if (!sealed.byteLength || sealed.byteLength > MAX_BYTES) throw unavailable();
      await replaceSealed(file(), sealed);
      // Never let a secondary status failure change the outcome of an already committed grant operation.
      await saveSummary(root(), state, sealed, options).catch(() => undefined);
    } catch { throw unavailable(); }
  }
  async function exclusive<T>(fn: (state: AccountState, save: () => Promise<void>) => Promise<T>): Promise<T> {
    await ensureDirectory(true);
    const lockFile = path.join(root(), "account-operation.lock.sqlite");
    await fileStat(lockFile);
    type Lock = { exec(sql: string): void; close(): void };
    const sqlite = process.getBuiltinModule?.("node:sqlite") as { DatabaseSync: new(file: string) => Lock } | undefined;
    if (!sqlite) throw unavailable();
    let lock: Lock;
    try { lock = new sqlite.DatabaseSync(lockFile); } catch { throw unavailable(); }
    try {
      const deadline = Date.now() + 5000;
      for (;;) {
        try { lock.exec("BEGIN IMMEDIATE"); break; } catch (error) {
          if ((error as {errcode?: number}).errcode !== 5 || Date.now() >= deadline) throw new Error("Social account operation is busy. Try again after it finishes.");
          await delay(35);
        }
      }
      const state = await read();
      return await fn(state, () => write(state));
    } finally { lock.close(); }
  }
  return { read, exclusive };
}
export type SocialAccountStore = ReturnType<typeof createSocialAccountStore>;
