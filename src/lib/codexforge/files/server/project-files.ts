import "server-only";
import { promises as fs } from "node:fs";
import type { Dirent } from "node:fs";
import path from "node:path";
import {
  appendCodexForgePathSegment,
  CODEXFORGE_PROJECT_ROOT,
  isAbsolutePathInsideBase,
  resolveCodexForgeProjectPath,
  toPortableProjectRelativePath,
} from "@/lib/codexforge/server-safe-paths";
import {
  inferArchitectureRole,
  inferFileKind,
  inferOwnerArea,
  inferRelatedConcepts,
  summarizeFilePurpose,
} from "../file-intelligence";
import type {
  CodexForgeFileNode,
  CodexForgeFileRiskLevel,
  CodexForgeFileTimelineItem,
} from "../types";

export const CODEXFORGE_FILES_MAX_FILE_COUNT = 160;
export const CODEXFORGE_FILES_MAX_SCAN_ENTRIES = 1200;
export const CODEXFORGE_FILES_MAX_DEPTH = 8;

export const CODEXFORGE_FILES_SKIPPED_DIRS = [
  "node_modules",
  ".next",
  ".git",
  "dist",
  "build",
  "coverage",
  ".codexforge",
] as const;

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".mdx",
  ".txt",
  ".css",
  ".scss",
  ".yml",
  ".yaml",
  ".ps1",
]);

export type CodexForgeProjectFileFilters = {
  q?: string;
  path?: string;
  risk?: CodexForgeFileRiskLevel | "all";
  kind?: CodexForgeFileNode["kind"] | "all";
  limit?: number;
};

export type CodexForgeProjectFilesResult = {
  generatedAt: string;
  files: CodexForgeFileNode[];
  scannedFiles: number;
  reviewableFiles: number;
  countIsPartial: boolean;
  truncated: boolean;
  root: string;
  maxFileCount: number;
};

type DiscoveredFile = {
  absolutePath: string;
  relativePath: string;
  name: string;
};
type Candidate = DiscoveredFile & { updatedAt: string };

function clampLimit(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 80;
  return Math.max(1, Math.min(Math.floor(value), CODEXFORGE_FILES_MAX_FILE_COUNT));
}

function isTextCandidate(filePath: string): boolean {
  return TEXT_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function blockedDir(name: string): boolean {
  return CODEXFORGE_FILES_SKIPPED_DIRS.includes(
    name as (typeof CODEXFORGE_FILES_SKIPPED_DIRS)[number]
  );
}

function buildTimeline(file: Candidate, indexedAt: string): CodexForgeFileTimelineItem[] {
  return [
    {
      id: `${file.relativePath}:indexed`,
      timestamp: indexedAt,
      label: "Live read-only index",
      detail: "Discovered by bounded local project scan.",
      kind: "reviewed",
    },
    {
      id: `${file.relativePath}:modified`,
      timestamp: file.updatedAt,
      label: "Filesystem metadata",
      detail: "Last modified timestamp from read-only stat metadata.",
      kind: "changed",
    },
  ];
}

function tagsForPath(relativePath: string): string[] {
  const lowerPath = relativePath.toLowerCase();
  const tags = new Set<string>(["live", "read-only"]);
  if (lowerPath.includes("/app/")) tags.add("entrypoint");
  if (lowerPath.includes("runtime")) tags.add("runtime");
  if (lowerPath.includes("memory")) tags.add("memory");
  if (lowerPath.includes("/tools/")) tags.add("tool");
  if (lowerPath.includes("scripts/smoke-")) tags.add("validation");
  if (lowerPath.includes("/files/")) tags.add("files");
  return Array.from(tags).sort();
}

function toNode(file: Candidate, indexedAt: string): CodexForgeFileNode {
  const concepts = inferRelatedConcepts(file.relativePath);
  return {
    id: file.relativePath,
    path: file.relativePath,
    name: file.name,
    kind: inferFileKind(file.relativePath),
    area: inferOwnerArea(file.relativePath),
    ownerArea: inferOwnerArea(file.relativePath),
    architectureRole: inferArchitectureRole(file.relativePath),
    summary: summarizeFilePurpose(file.relativePath),
    extension: path.extname(file.name).toLowerCase(),
    tags: tagsForPath(file.relativePath),
    concepts,
    relatedMemory: concepts.map((concept) => `Runtime context: ${concept}`),
    lastTouchedAt: file.updatedAt,
    lineCount: 0,
    dependencyIds: [],
    timeline: buildTimeline(file, indexedAt),
    executionHistory: [],
    insights: [
      {
        id: `${file.relativePath}:bounded-scan`,
        label: "Live source",
        value: "Read-only API",
        detail: "Derived from a bounded server-side project scan.",
      },
    ],
    safeEditPreview: {
      id: `${file.relativePath}:safe-preview`,
      filePath: file.relativePath,
      title: "Read-only file intelligence",
      previewOnly: true,
      summary: "Live Files intelligence is inspection-only and does not apply changes.",
      proposedSteps: ["Inspect preview.", "Trace imports.", "Run validation outside this read-only surface."],
      riskHints: ["Server routes, runtime, memory, and tools carry broader integration risk."],
      rollbackHints: ["No runtime mutation is performed from this panel."],
      testHints: ["Use existing build and smoke commands after intentional edits."],
    },
  };
}

function matchesFilters(file: CodexForgeFileNode, filters: CodexForgeProjectFileFilters): boolean {
  if (filters.kind && filters.kind !== "all" && file.kind !== filters.kind) return false;
  if (filters.q) {
    const q = filters.q.toLowerCase();
    const haystack = [file.path, file.summary, file.ownerArea, ...file.tags, ...file.concepts]
      .join(" ")
      .toLowerCase();
    if (!q.split(/\s+/).filter(Boolean).every((token) => haystack.includes(token))) return false;
  }
  return true;
}

export function resolveCodexForgeFilesRoot(requestedPath?: string): string {
  try {
    return resolveCodexForgeProjectPath(requestedPath || ".", {
      outsideBaseError: "Requested Files root escaped the project root.",
      unsafeRelativeError: "Requested Files root contains unsafe traversal.",
    }).absolutePath;
  } catch {
    return CODEXFORGE_PROJECT_ROOT;
  }
}

async function discoverProjectFiles(requestedPath?: string) {
  const root = resolveCodexForgeFilesRoot(requestedPath);
  const files: DiscoveredFile[] = [];
  const relativeRoot = toPortableProjectRelativePath(root, CODEXFORGE_PROJECT_ROOT) || ".";
  if (requestedPath && isTextCandidate(root) && (await fs.lstat(root).catch(() => null))?.isFile()) {
    const segments = relativeRoot.split("/");
    const parent = toPortableProjectRelativePath(path.dirname(root), CODEXFORGE_PROJECT_ROOT) || ".";
    const visible = segments.every(segment => !segment.startsWith(".") && !blockedDir(segment));
    if (visible) {
      const [realRoot, realFile] = await Promise.all([fs.realpath(CODEXFORGE_PROJECT_ROOT), fs.realpath(root)]).catch(() => []);
      if (realRoot && realFile && toPortableProjectRelativePath(realFile, realRoot) === relativeRoot) {
        files.push({ absolutePath: root, relativePath: relativeRoot, name: path.basename(root) });
      }
    }
    return { files, truncated: false, root: parent };
  }
  let scannedEntries = 0;
  let truncated = false;
  const queue: Array<{ absolutePath: string; depth: number }> = [{ absolutePath: root, depth: 0 }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;

    let entries: Dirent[];
    try {
      entries = await fs.readdir(current.absolutePath, { withFileTypes: true });
    } catch {
      truncated = true;
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      scannedEntries += 1;
      if (scannedEntries > CODEXFORGE_FILES_MAX_SCAN_ENTRIES) {
        truncated = true;
        break;
      }

      if (entry.name.startsWith(".") && entry.name !== ".env") continue;
      const absolutePath = appendCodexForgePathSegment(current.absolutePath, entry.name);
      if (!isAbsolutePathInsideBase(absolutePath, CODEXFORGE_PROJECT_ROOT, true)) continue;

      if (entry.isDirectory()) {
        if (blockedDir(entry.name)) continue;
        if (current.depth < CODEXFORGE_FILES_MAX_DEPTH) {
          queue.push({ absolutePath, depth: current.depth + 1 });
        } else {
          truncated = true;
        }
        continue;
      }

      if (!entry.isFile() || !isTextCandidate(entry.name)) continue;
      files.push({
        absolutePath,
        relativePath: toPortableProjectRelativePath(absolutePath, CODEXFORGE_PROJECT_ROOT),
        name: entry.name,
      });
    }

    if (scannedEntries > CODEXFORGE_FILES_MAX_SCAN_ENTRIES) break;
  }

  return { files, truncated, root: relativeRoot };
}

async function scanReviewableFiles(requestedPath?: string) {
  const discovered = await discoverProjectFiles(requestedPath);
  const files: Candidate[] = [];
  // Keep metadata I/O bounded even when the directory scan reaches its limit.
  const batchSize = 32;
  for (let start = 0; start < discovered.files.length; start += batchSize) {
    const batch = discovered.files.slice(start, start + batchSize);
    const candidates = await Promise.all(batch.map(async file => {
      const stat = await fs.lstat(file.absolutePath).catch(() => null);
      return stat?.isFile() && stat.size <= 512 * 1024
        ? { ...file, updatedAt: stat.mtime.toISOString() }
        : null;
    }));
    for (const candidate of candidates) {
      if (candidate) files.push(candidate);
    }
  }
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return { files, root: discovered.root, countIsPartial: discovered.truncated, scannedFiles: discovered.files.length };
}

export async function buildCodexForgeWorkspaceSummary(requestedPath?: string) {
  const { files, root, countIsPartial } = await scanReviewableFiles(requestedPath);
  return { root, fileCount: files.length, selectedFile: files[0]?.relativePath ?? null, countIsPartial };
}

export async function collectCodexForgeProjectFiles(
  filters: CodexForgeProjectFileFilters = {}
): Promise<CodexForgeProjectFilesResult> {
  const generatedAt = new Date().toISOString();
  const scan = await scanReviewableFiles(filters.path);
  const limit = clampLimit(filters.limit);
  const files: CodexForgeFileNode[] = [];
  for (const file of scan.files) {
    if (files.length === limit) break;
    const node = toNode(file, generatedAt);
    if (!matchesFilters(node, filters)) continue;
    const text = await fs.readFile(file.absolutePath, "utf8").catch(() => "");
    node.lineCount = text ? text.split(/\r?\n/).length : 0;
    files.push(node);
  }

  return {
    generatedAt,
    files,
    scannedFiles: scan.scannedFiles,
    reviewableFiles: scan.files.length,
    countIsPartial: scan.countIsPartial,
    truncated: scan.countIsPartial || scan.files.length > limit,
    root: scan.root,
    maxFileCount: CODEXFORGE_FILES_MAX_FILE_COUNT,
  };
}
