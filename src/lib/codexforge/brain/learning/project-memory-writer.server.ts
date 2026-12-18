import "server-only";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";

type Lock = { exec(sql: string): void; close(): void };
type Sqlite = { DatabaseSync: new (filename: string) => Lock };

/** Serialize decision matching and briefing publication across the worker, hooks and web server. */
export async function withProjectMemoryWriter<T>(work: () => T | Promise<T>, waitMs = 10_000, onBusy?: () => T): Promise<T> {
  const sqlite = process.getBuiltinModule("node:sqlite") as Sqlite;
  const { testSuffix } = resolveJarvisCreatorRuntimeIdentity();
  const dir = path.join(CODEXFORGE_PROJECT_ROOT, ".codexforge", ...(testSuffix ? ["brain-tests", testSuffix] : ["brain"]));
  fs.mkdirSync(dir, { recursive: true });
  const lock = new sqlite.DatabaseSync(path.join(dir, "startup-writer.sqlite"));
  const deadline = Date.now() + waitMs;
  try {
    for (;;) {
      try { lock.exec("BEGIN IMMEDIATE"); break; }
      catch (error) {
        if (!(error instanceof Error && "errcode" in error && error.errcode === 5)) throw error;
        if (Date.now() >= deadline) {
          if (onBusy) return onBusy();
          throw error;
        }
        await delay(35);
      }
    }
    return await work();
  } finally { lock.close(); }
}
