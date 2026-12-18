import "server-only";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { openCreatorNativeRoot } from "../../creator/creator-native-filesystem.server";
import { containsPrivateAlphaSecretLikeContent } from "../../private-alpha/private-alpha-validation";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";
import type { ProjectMemoryEntry } from "./project-learning";

const cacheRoot = [".codexforge", "brain"];
const file = ["jarvis-memory-cache.json"];
// Bump the format for changes to validation dependencies outside the source files below.
const version = 1;
const maxCacheBytes = 1024 * 1024;
const sourceFolders = /^(?:slots|conversations(?:\/[a-f0-9]{24}(?:\/revisions)?)?)$/u;
const sourceFiles = /^(?:slots\/\d{2}\.json|conversations\/[a-f0-9]{24}\/(?:head\.json|revisions\/\d{8}\.json))$/u;

// Both the long-lived worker and short-lived hook use this file. Identify the extraction
// rules of the installed code in addition to the storage format, even across uncommitted edits.
function extractorVersion(): string | null {
  try {
    const installed = path.resolve(__dirname, "../..");
    const library = fs.existsSync(path.join(installed, "brain/learning/project-learning.ts"))
      ? installed : path.join(CODEXFORGE_PROJECT_ROOT, "src/lib/codexforge");
    const hash = createHash("sha256");
    // Ranking and rendering run on every lookup. A change in either should not
    // force a fresh validation of every immutable Jarvis conversation revision.
    for (const name of ["brain/learning/project-learning", "brain/learning/project-preference", "brain/learning/decision-change", "brain/learning/chat-capture-intent",
      "brain/learning/chat-table-lines", "brain/learning/chat-repair-sections", "brain/learning/chat-outcome-run",
      "brain/learning/outcome-repair", "brain/learning/startup-evidence", "brain/learning/counted-run-attribution",
      "jarvis-chat/jarvis-chat-persistence.server", "jarvis-chat/jarvis-chat-crypto", "jarvis-chat/jarvis-chat-envelope.server",
      "jarvis-chat/jarvis-chat-policy", "private-alpha/private-alpha-validation"]) {
      hash.update(name + "\0").update(fs.readFileSync(path.join(library, name + ".ts"))).update("\0");
    }
    return hash.digest("hex");
  } catch { return null; }
}

const loadedVersion = extractorVersion();

function sameIdentity(a: fs.BigIntStats, b: fs.BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.nlink === b.nlink && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function sourceFingerprint(): string | null {
  if (!loadedVersion) return null;
  try {
    const root = path.join(CODEXFORGE_PROJECT_ROOT, ".codexforge/private-alpha/jarvis-chat");
    // Reject redirected ancestors as well as links anywhere under the catalogue.
    if (path.relative(root, fs.realpathSync.native(root))) return null;
    const hash = createHash("sha256").update(loadedVersion);
    let nodes = 0;
    let bytes = 0;
    function visit(absolute: string, relative: string) {
      if (++nodes > 4096) throw new Error("Catalogue exceeds cache limits");
      const stat = fs.lstatSync(absolute, { bigint: true });
      hash.update(JSON.stringify([relative, String(stat.dev), String(stat.ino), String(stat.ctimeNs), String(stat.size)]));
      if (stat.isDirectory() && (!relative || sourceFolders.test(relative))) {
        for (const name of fs.readdirSync(absolute).sort()) {
          visit(path.join(absolute, name), relative ? relative + "/" + name : name);
        }
        if (!sameIdentity(stat, fs.lstatSync(absolute, { bigint: true }))) throw new Error("Directory changed");
        return;
      }
      if (!stat.isFile() || stat.nlink !== BigInt(1) || !sourceFiles.test(relative) || stat.size > BigInt(1_048_576)) {
        throw new Error("Unexpected catalogue entry");
      }
      const size = Number(stat.size);
      bytes += size;
      if (bytes > 64 * 1024 * 1024) throw new Error("Catalogue exceeds cache limits");
      const fd = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        if (!sameIdentity(stat, fs.fstatSync(fd, { bigint: true }))) throw new Error("File changed");
        const buffer = Buffer.allocUnsafe(size);
        let offset = 0;
        while (offset < size) {
          const count = fs.readSync(fd, buffer, offset, size - offset, offset);
          if (!count) throw new Error("File changed");
          offset += count;
        }
        hash.update(buffer);
        if (!sameIdentity(stat, fs.fstatSync(fd, { bigint: true }))) throw new Error("File changed");
      } finally { fs.closeSync(fd); }
    }
    visit(root, "");
    return hash.digest("hex");
  } catch { return null; }
}

const evidenceKeys = new Set(["id", "kind", "text", "at", "sourceLabel", "sourceId", "sourceType",
  "relatedDecisionId", "changeContextId", "changeCue", "outcomeRunId"]);
function cacheable(entries: unknown): entries is ProjectMemoryEntry[] {
  return Array.isArray(entries) && entries.length <= 16_384 && entries.every(e => e && e.sourceType === "jarvis" &&
    ["decision", "worked", "did-not-work"].includes(e.kind) && typeof e.id === "string" &&
    typeof e.at === "string" && Number.isFinite(Date.parse(e.at)) && typeof e.sourceLabel === "string" &&
    typeof e.sourceId === "string" && typeof e.text === "string" && e.text.length > 0 && e.text.length <= 480 &&
    (e.relatedDecisionId === null || typeof e.relatedDecisionId === "string") &&
    Object.entries(e).every(([key, value]) => evidenceKeys.has(key) && (value === null ||
      (typeof value === "string" && value.length <= 1024 && !containsPrivateAlphaSecretLikeContent(value)))));
}

function checksum(source: string, entries: ProjectMemoryEntry[]) {
  return createHash("sha256").update(source).update(JSON.stringify(entries)).digest("hex");
}

// The web server and the capture worker can run different extractor revisions in the
// same checkout. Keep one verified view for this module's root and loaded extractor.
let previousView: { source: string; encodedEntries: string } | undefined;

function readCache(source: string): ProjectMemoryEntry[] | null {
  const root = openCreatorNativeRoot(cacheRoot, "existing");
  try {
    const record = JSON.parse(root.readFile(file, maxCacheBytes).toString("utf8"));
    if (record.version !== version || typeof record.source !== "string" || !/^[a-f0-9]{64}$/u.test(record.source) ||
        !cacheable(record.entries) || record.checksum !== checksum(record.source, record.entries)) return null;
    if (record.source === source) {
      previousView = { source, encodedEntries: JSON.stringify(record.entries) };
      return record.entries;
    }
    return previousView?.source === source ? JSON.parse(previousView.encodedEntries) : null;
  } finally { root.close(); }
}

function writeCache(source: string, entries: ProjectMemoryEntry[]) {
  if (!cacheable(entries)) return;
  const encoded = Buffer.from(JSON.stringify({ version, source, entries, checksum: checksum(source, entries) }));
  if (encoded.length > maxCacheBytes) return;
  const root = openCreatorNativeRoot(cacheRoot, "persistent");
  try {
    let previous: Buffer | null = null;
    try { previous = root.readFile(file, maxCacheBytes); }
    catch (error) { if ((error as { code?: string }).code !== "not_found") throw error; }
    const temporary = ".jarvis-memory-" + randomUUID() + ".tmp";
    if (previous) root.writeAtomicReplace(file, temporary, encoded, previous, null, null);
    else root.writeAtomicExclusive(file, temporary, encoded);
    previousView = { source, encodedEntries: JSON.stringify(entries) };
  } finally { root.close(); }
}

/** A match reuses only derived evidence from an earlier successful, validated catalogue read. */
export async function readCachedJarvisMemory(readValidated: () => Promise<ProjectMemoryEntry[]>): Promise<ProjectMemoryEntry[]> {
  const before = sourceFingerprint();
  if (!before) return readValidated();
  try {
    const cached = readCache(before);
    if (cached) return cached;
  } catch { /* Missing or damaged cache. The catalogue remains authoritative. */ }
  const entries = await readValidated();
  try {
    if (before === sourceFingerprint()) writeCache(before, entries);
  } catch { /* A concurrent writer or unavailable cache does not affect the validated result. */ }
  return entries;
}
