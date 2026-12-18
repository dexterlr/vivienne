import "server-only";
import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import path from "node:path";
import { openAccountLedger, type AccountLedger } from "../chatgpt/account-ledger.server";
import { readPrivateAlphaKillSwitchState } from "../private-alpha/private-alpha-kill-switch.server";
import { isSocialAccountStatus } from "../social-accounts/account-status";
import { readSocialAccountStatus } from "../social-accounts/social-account-service.server";
import { historyDays, historyLimit, type Activity, type SecurityReport } from "./report";

type Source = "replies" | "guidance";
const files = { replies: "plan-chat-policy.sqlite", guidance: "brain-teacher-policy.sqlite" } as const;
const blocked = new Set(["disabled", "disconnected", "daily_limit", "account_changed"]);

// SQLite can create -wal and -shm files even on a read-only connection.
// Refuse WAL (format bytes 18/19 = 2) before opening the database, including
// a checkpointed file with no sidecars. Vivienne's ledgers use rollback mode.
function inspectLedger(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false, bigint: true });
  if (!stat) return "missing";
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== BigInt(1)) return "unavailable";
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (lstatSync(file + suffix, { throwIfNoEntry: false })) return "unavailable";
  }
  const fd = openSync(file, "r");
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== BigInt(1)) return "unavailable";
    const header = Buffer.alloc(20);
    if (readSync(fd, header, 0, header.length, 0) !== header.length ||
        header.toString("latin1", 0, 16) !== "SQLite format 3\0" ||
        header[18] !== 1 || header[19] !== 1) return "unavailable";
    return "ready";
  } finally { closeSync(fd); }
}

// The account service can initialise or refresh a profile. Only inspect existing
// policy ledgers here. A saved opt-in may belong to an earlier registration.
function permission(db: AccountLedger, source: Source) {
  try {
    if (source === "guidance" && db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='teacher_selection'"
    ).get()) {
      const selection = db.prepare("SELECT enabled_owner IS NOT NULL AS enabled FROM teacher_selection WHERE id=1").get();
      if (selection) return selection.enabled === 1 ? "recorded" : "none";
    }
    const table = source === "guidance" ? "preferences" : "consent";
    const row = db.prepare("SELECT MAX(enabled) AS enabled FROM " + table).get();
    return row?.enabled === 1 ? "recorded" : row?.enabled === 0 || row?.enabled === null ? "none" : "unknown";
  } catch { return "unknown"; }
}

function activity(source: Source, now: number): Activity {
  let db: AccountLedger | null = null;
  try {
    const local = process.env.LOCALAPPDATA;
    if (!local || !path.isAbsolute(local) || /^[/\\]{2}/.test(local)) return { state: "unavailable" };
    const root = path.join(local, "CodexForge", "ChatGPT Accounts");
    if (!lstatSync(root, { throwIfNoEntry: false })) return { state: "missing" };
    if (path.relative(root, realpathSync.native(root))) return { state: "unavailable" };
    const state = inspectLedger(path.join(root, files[source]));
    if (state !== "ready") return { state };
    db = openAccountLedger(root, files[source], true);
    if (!db) return { state: "missing" };
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
    const table = source === "replies" ? "turns" : "attempts";
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) return { state: "unavailable" };
    // Claim order is authoritative. No turns, owners, messages or protected results are selected.
    const rows = db.prepare(source === "replies"
      ? "SELECT started, outcome, spent FROM turns ORDER BY rowid DESC LIMIT ?"
      : "SELECT started, status AS outcome, 1 AS spent FROM attempts ORDER BY rowid DESC LIMIT ?"
    ).all(historyLimit + 1);
    const totals: Activity = {
      state: "read", permission: permission(db, source), completed: 0, failed: 0, pending: 0,
      uncertain: 0, blocked: 0, anomalies: 0, capped: rows.length > historyLimit,
    };
    for (const { started, outcome, spent } of rows.slice(0, historyLimit)) {
      const at = source === "replies" ? started : typeof started === "string" ? Date.parse(started) : null;
      if (typeof at !== "number" || !Number.isSafeInteger(at) || at < 0 || at > now ||
          (source === "guidance" && new Date(at).toISOString() !== started)) {
        totals.anomalies++;
        continue;
      }
      if (now - at > historyDays * 86_400_000) continue;
      if (spent === 0 && typeof outcome === "string" && blocked.has(outcome)) totals.blocked++;
      else if (spent !== 1) totals.anomalies++;
      else if (outcome === "completed") totals.completed++;
      else if (outcome === "failed" || (source === "replies" && outcome === "provider_limit")) totals.failed++;
      else if (outcome === "pending" && now - at < 300_000) totals.pending++;
      else if (outcome === "uncertain" || outcome === "pending") totals.uncertain++;
      else totals.anomalies++;
    }
    return totals;
  } catch { return { state: "unavailable" }; }
  finally { db?.close(); }
}

async function social(): Promise<SecurityReport["accounts"]> {
  const data = await readSocialAccountStatus().catch(() => null);
  if (!isSocialAccountStatus(data)) return { instagram: "unverified", youtube: "unverified", tiktok: "unverified" };
  // Whitelist states only. In particular, even a valid display name can contain an email address.
  return { instagram: data.accounts[0].state, youtube: data.accounts[1].state, tiktok: data.accounts[2].state };
}

export async function readSecurityReport(): Promise<SecurityReport> {
  const [accounts, control] = await Promise.all([social(), readPrivateAlphaKillSwitchState().catch(() => null)]);
  const now = Date.now();
  return {
    checkedAt: new Date(now).toISOString(), accounts,
    stop: control?.killSwitchEngaged === true ? "engaged" : control?.killSwitchEngaged === false ? "not-engaged" : "unknown",
    replies: activity("replies", now), guidance: activity("guidance", now),
  };
}
