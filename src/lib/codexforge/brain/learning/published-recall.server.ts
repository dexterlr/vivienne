import "server-only";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { openCreatorNativeRoot } from "../../creator/creator-native-filesystem.server";
import { CREATOR_PRODUCTION_DATA_ROOT_LABEL } from "../../creator/creator-policy";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";
import { memoryPath } from "./brain-storage.server";
import type { ProjectMemoryEntry } from "./project-learning";
import type { RepeatedOutcome } from "./outcome-identity";
import { isStartupEvidenceText } from "./startup-evidence";
import { preferenceEvidence } from "./project-preference";

const rootPath = [".codexforge", "brain", "recall"];
const file = ["published.json.gz"];
const nativeLimit = 1_048_576;
const decodedLimit = 32 * nativeLimit;
type Generations = Record<string, string>;
type Publication = {
  version: 2; publishedAt: string; workspace: string; generations: Generations;
  entries: ProjectMemoryEntry[]; repeats: RepeatedOutcome[];
};

// Bind the publication to source identities, including immutable pages, Jarvis
// slots and revision files. Batching metadata reads avoids replaying their contents.
async function generationsFor(relative: string, owner: string): Promise<Generations> {
  const absolute = memoryPath(CODEXFORGE_PROJECT_ROOT, relative);
  let stat;
  try { stat = await fs.promises.lstat(absolute, { bigint: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // A project with no verified lessons can still use a publication from before this source existed.
    return owner === "codex-chat" || owner === "verified-lessons" ? {} : { [owner]: "absent" };
  }
  if (path.relative(absolute, await fs.promises.realpath(absolute))) throw new Error("Redirected recall source");
  const paths = [absolute];
  if (stat.isDirectory()) {
    for (const item of await fs.promises.readdir(absolute, { recursive: true, withFileTypes: true })) {
      if (!item.isDirectory() && !item.isFile()) throw new Error("Invalid recall source record");
      paths.push(path.join(item.parentPath, item.name));
    }
  }
  paths.sort();
  const hashes = new Map<string, ReturnType<typeof createHash>>();
  const changing = new Set<string>();
  for (let start = 0; start < paths.length; start += 32) {
    const batch = paths.slice(start, start + 32);
    const stats = await Promise.all(batch.map(file => fs.promises.lstat(file, { bigint: true }).catch(error => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    })));
    for (const [index, record] of stats.entries()) {
      const name = path.relative(absolute, batch[index]);
      let key = owner;
      if (owner === "codex-chat") {
        const threadId = name.split(path.sep, 1)[0];
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(threadId)) continue;
        key += ":" + threadId;
      }
      // An unrelated archive can publish or retire a page while it is being inspected.
      if (!record) { changing.add(key); continue; }
      if (!record.isDirectory() && (!record.isFile() || record.nlink !== BigInt(1))) throw new Error("Invalid recall source");
      const hash = hashes.get(key) ?? createHash("sha256");
      hash.update(JSON.stringify([name, ...[record.dev, record.ino, record.size, record.ctimeNs, record.mtimeNs].map(String)]) + "\n");
      hashes.set(key, hash);
    }
  }
  for (const key of changing) hashes.delete(key);
  return Object.fromEntries([...hashes].map(([key, hash]) => [key, hash.digest("hex")]));
}

export async function recallSourceGenerations(): Promise<Generations | null> {
  try {
    return Object.assign({}, ...await Promise.all([
      generationsFor(".codexforge/brain/decision-supersessions", "brain-review"),
      generationsFor(".codexforge/brain/verified-lessons", "verified-lessons"),
      generationsFor("docs/development/project-memory.md", "project-note"),
      generationsFor(".codexforge/private-alpha/jarvis-chat", "jarvis"),
      generationsFor(CREATOR_PRODUCTION_DATA_ROOT_LABEL, "creator"),
      generationsFor(".codexforge/brain/retained-chats", "codex-chat"),
    ]));
  } catch { return null; }
}

function source(entry: ProjectMemoryEntry) {
  if (entry.verifiedReview) return "verified-lessons";
  return entry.sourceType === "codex-chat" ? "codex-chat:" + entry.sourceId : entry.sourceType;
}

function safeEntry(entry: ProjectMemoryEntry) {
  return typeof entry?.id === "string" && typeof entry.at === "string" && typeof entry.sourceId === "string" &&
    typeof entry.sourceLabel === "string" && ["decision", "worked", "did-not-work"].includes(entry.kind) &&
    typeof entry.text === "string" && isStartupEvidenceText(entry.text) && preferenceEvidence(entry) === entry;
}

function decode(bytes: Buffer): Publication | null {
  const saved = JSON.parse(gunzipSync(bytes, { maxOutputLength: decodedLimit }).toString("utf8"));
  return saved?.version === 2 && saved.workspace === fs.realpathSync.native(CODEXFORGE_PROJECT_ROOT) &&
    Number.isFinite(Date.parse(saved.publishedAt)) && saved.generations && Array.isArray(saved.entries) &&
    saved.entries.every(safeEntry) && Array.isArray(saved.repeats) &&
    saved.repeats.every((pair: RepeatedOutcome) => safeEntry(pair.original) && safeEntry(pair.repeat)) ? saved : null;
}

/** Publish from the same serialized, reconciled read as the startup briefing. */
export async function publishRecall(entries: ProjectMemoryEntry[], repeats: readonly RepeatedOutcome[], before: Generations | null) {
  if (!before || process.platform !== "win32") return;
  const after = await recallSourceGenerations();
  if (!after?.["brain-review"] || before["brain-review"] !== after["brain-review"]) return;
  // A source can change outside the Brain writer lock during its catalogue read.
  const stable = Object.fromEntries(Object.entries(after).filter(([key, stamp]) => before[key] === stamp));
  const admitted = (entry: ProjectMemoryEntry) => safeEntry(entry) && Object.hasOwn(stable, source(entry));
  const fields = {
    workspace: fs.realpathSync.native(CODEXFORGE_PROJECT_ROOT), generations: stable,
    entries: entries.filter(admitted), repeats: repeats.filter(pair => admitted(pair.original) && admitted(pair.repeat)),
  };
  const payload = JSON.stringify(fields);
  const bytes = Buffer.byteLength(payload) <= decodedLimit - 128
    ? gzipSync(JSON.stringify({ version: 2, publishedAt: new Date().toISOString(), ...fields })) : null;
  const root = openCreatorNativeRoot(rootPath, "persistent");
  try {
    let previous: Buffer | null = null;
    try { previous = root.readFile(file, nativeLimit); }
    catch (error) { if ((error as { code?: string }).code !== "not_found") throw error; }
    if (!bytes || bytes.length > nativeLimit) {
      if (previous) root.compareDeleteExact(file, previous);
      return;
    }
    if (previous) {
      let saved;
      try { saved = decode(previous); } catch { /* Repair a damaged optional snapshot. */ }
      if (saved && JSON.stringify({ workspace: saved.workspace, generations: saved.generations,
        entries: saved.entries, repeats: saved.repeats }) === payload) return;
    }
    const temporary = ".published-" + randomUUID() + ".tmp";
    if (previous) root.writeAtomicReplace(file, temporary, bytes, previous, null, null);
    else root.writeAtomicExclusive(file, temporary, bytes);
  } finally { root.close(); }
}

/** A contended opening can use the last publication, excluding subsequently changed sources. */
export async function readPublishedRecall(allowPartial = false) {
  if (process.platform !== "win32" || resolveJarvisCreatorRuntimeIdentity().testSuffix) return null;
  try {
    const root = openCreatorNativeRoot(rootPath, "existing");
    let saved;
    try { saved = decode(root.readFile(file, nativeLimit)); } finally { root.close(); }
    if (!saved) return null;
    const now = await recallSourceGenerations();
    if (!now?.["brain-review"] || now["brain-review"] !== saved.generations["brain-review"]) return null;
    const current = (entry: ProjectMemoryEntry) => Object.hasOwn(now, source(entry)) && now[source(entry)] === saved.generations[source(entry)];
    const partial = Object.keys({ ...now, ...saved.generations }).some(key => now[key] !== saved.generations[key]);
    if (partial && !allowPartial) return null;
    return { publishedAt: saved.publishedAt, partial, entries: saved.entries.filter(current),
      repeats: saved.repeats.filter(pair => current(pair.original) && current(pair.repeat)) };
  } catch { return null; }
}
