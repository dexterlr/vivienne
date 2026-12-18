import "server-only";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";

type Value = string | number | null;
export type AccountLedger = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...args: Value[]): Record<string, Value> | undefined;
    all(...args: Value[]): Record<string, Value>[];
    run(...args: Value[]): { changes: number | bigint };
  };
  close(): void;
};

export function openAccountLedger(root: string, filename: "brain-teacher-policy.sqlite" | "plan-chat-policy.sqlite", readOnly: boolean): AccountLedger | null {
  if (!path.isAbsolute(root) || /^[/\\]{2}/.test(root) || path.relative(root, realpathSync.native(root))) {
    throw new Error("Unexpected account policy directory.");
  }
  const file = path.join(root, filename);
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const stat = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (readOnly && !suffix && !stat) return null;
    if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1)) throw new Error("Unexpected account policy file.");
  }
  const sqlite = process.getBuiltinModule("node:sqlite") as { DatabaseSync: new (file: string, options: { readOnly: boolean }) => AccountLedger };
  return new sqlite.DatabaseSync(file, { readOnly });
}
