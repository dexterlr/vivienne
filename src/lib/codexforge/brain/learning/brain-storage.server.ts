import "server-only";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { loadCreatorNativeFilesystem, openCreatorNativeRoot, type CreatorNativeRoot, type CreatorNativeRootLifecycleMode } from "../../creator/creator-native-filesystem.server";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";

export const memoryStores = ["retained-chats", "decision-supersessions", "report-copies", "verified-lessons", "chatgpt-project-evidence"] as const;
export const controlSegments = [".codexforge", "brain"];
const locationFile = ["storage-location.json"];
export type StorageLocation = { version: 1; container: string; storeId: string; workspace: string };
type Statement = { get(...args: string[]): Record<string, unknown> | undefined; all(...args: string[]): Record<string, unknown>[]; run(...args: string[]): unknown };
export type BrainDatabase = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };

export function localDatabase(name: "startup-writer.sqlite" | "pending-capture.sqlite") {
  const root = openCreatorNativeRoot(controlSegments, "persistent");
  try {
    const file = path.join(CODEXFORGE_PROJECT_ROOT, ...controlSegments, name);
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      const stat = fs.lstatSync(file + suffix, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.nlink !== 1 || path.relative(file + suffix, fs.realpathSync.native(file + suffix)))) {
        throw new Error("Unexpected Brain coordination file.");
      }
    }
    const sqlite = process.getBuiltinModule("node:sqlite") as { DatabaseSync: new (filename: string) => BrainDatabase };
    return new sqlite.DatabaseSync(file);
  } finally { root.close(); }
}

function readLocation(root: CreatorNativeRoot) {
  try { return root.readFile(locationFile, 4096); }
  catch (error) { if (error instanceof Error && "code" in error && error.code === "not_found") return null; throw error; }
}

/** The project selects a volume by both physical location and a dedicated store identity. */
export function storageLocation(): StorageLocation | null {
  let root: CreatorNativeRoot;
  try { root = openCreatorNativeRoot(controlSegments, "existing"); }
  catch (error) { if (error instanceof Error && "code" in error && error.code === "not_found") return null; throw error; }
  try {
    const bytes = readLocation(root);
    if (!bytes) return null;
    const loc: StorageLocation = JSON.parse(bytes.toString("utf8"));
    if (loc.version !== 1 || typeof loc.container !== "string" || !/^[a-z]:\\/iu.test(loc.container) ||
        path.normalize(loc.container) !== loc.container || path.parse(loc.container).root === loc.container ||
        typeof loc.workspace !== "string" || path.relative(CODEXFORGE_PROJECT_ROOT, loc.workspace) ||
        typeof loc.storeId !== "string" || !/^[0-9a-f-]{36}$/u.test(loc.storeId)) throw new Error("Invalid Brain storage binding.");
    return loc;
  } finally { root.close(); }
}

export class BrainStorageUnavailable extends Error {}

export function verifiedContainer(location: StorageLocation | null) {
  if (!location) return CODEXFORGE_PROJECT_ROOT;
  try {
    const base = location.container;
    if (path.relative(base, fs.realpathSync.native(base))) throw new Error();
    const marker = new (loadCreatorNativeFilesystem().Root)(base, controlSegments, "existing");
    try {
      if (marker.readFile(["store-id"], 128).toString("utf8") !== location.storeId) throw new Error();
    } finally { marker.close(); }
    return base;
  } catch { throw new BrainStorageUnavailable("The selected Brain volume is unavailable or its identity has changed."); }
}

/** Call only inside the exclusive maintenance lease, after payload and permissions verify. */
export function selectStorage(location: StorageLocation | null) {
  verifiedContainer(location);
  const root = openCreatorNativeRoot(controlSegments, "persistent");
  try {
    const previous = readLocation(root);
    if (!location) { if (previous) root.compareDeleteExact(locationFile, previous); return; }
    const bytes = Buffer.from(JSON.stringify(location));
    const tmp = ".location-" + randomUUID() + ".tmp";
    if (previous) root.writeAtomicReplace(locationFile, tmp, bytes, previous, null, null);
    else root.writeAtomicExclusive(locationFile, tmp, bytes);
  } finally { root.close(); }
}

function lease(exclusive: boolean) {
  const db = localDatabase("startup-writer.sqlite");
  try {
    const mode = db.prepare("PRAGMA journal_mode").get();
    if (mode?.journal_mode !== "delete") throw new Error("Brain storage coordination requires rollback-journal locking.");
    db.exec(exclusive ? "PRAGMA busy_timeout=5000; BEGIN EXCLUSIVE" : "PRAGMA busy_timeout=150; BEGIN");
    db.prepare("SELECT count(*) FROM sqlite_schema").get(); // A deferred transaction acquires its shared lease on first read.
    return db;
  } catch (error) { db.close(); throw error; }
}

export function withStorageMaintenance<T>(work: () => T) {
  const db = lease(true);
  try { return work(); } finally { db.close(); }
}

export function memoryPath(workspace: string, relative: string) {
  const parts = relative.split(/[\\/]/u);
  return path.join(isRouted(parts) ? verifiedContainer(storageLocation()) : workspace, relative);
}
function isRouted(parts: readonly string[]) {
  return parts[0] === ".codexforge" && parts[1] === "brain" && memoryStores.some(name => name === parts[2]);
}

/** Hold the shared lease for the entire native handle lifetime, including atomic publication. */
export function openBrainDataRoot(parts: readonly string[], mode: CreatorNativeRootLifecycleMode): CreatorNativeRoot {
  if (!isRouted(parts)) return openCreatorNativeRoot(parts, mode);
  // Reading a never-used project must not initialize storage. All writers take the lease.
  if (mode === "existing" && !fs.existsSync(path.join(CODEXFORGE_PROJECT_ROOT, ...controlSegments, "startup-writer.sqlite")) && !storageLocation()) {
    return openCreatorNativeRoot(parts, mode);
  }
  const db = lease(false);
  try {
    const location = storageLocation();
    const root = location ? new (loadCreatorNativeFilesystem().Root)(verifiedContainer(location), parts, mode)
      : openCreatorNativeRoot(parts, mode);
    return new Proxy(root, { get(target, key: keyof CreatorNativeRoot) {
      if (key === "close") return () => { try { target.close(); } finally { db.close(); } };
      return target[key].bind(target);
    } });
  } catch (error) { db.close(); throw error; }
}
