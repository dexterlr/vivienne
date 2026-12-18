import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { openCreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { createBlankSocialBrief, parseSocialBrief } from "../social-studio/social-studio";
import { LibraryError } from "./errors";
import { captureLibrarySource } from "./source.server";
import type { BankVersionInput, LibraryVersion } from "./types";

const directory = [".codexforge", "social-clips"];
const bankFile = ["social-library", "versions.json"];
const productionFile = ["social-studio", "productions.json"];
const maxBytes = 768 * 1024;
const maxVersions = 512;
type Entry = { requestKey: string; requestDigest: string; snapshot: LibraryVersion };
type Bank = { entries: Entry[]; raw: Buffer | null };

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const validId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
const validKey = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{32}$/u.test(v);
const revision = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const validName = (v: unknown): v is string => typeof v === "string" && v.length <= 120 && !!v.trim() &&
  !/[\p{Cc}\p{Cs}\p{Cf}\p{Zl}\p{Zp}]/u.test(v);
const code = (e: unknown) => e instanceof Error && "code" in e ? e.code : null;
function fields(v: unknown, keys: string[]): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype &&
    Reflect.ownKeys(v).length === keys.length && keys.every(key => {
      const field = Object.getOwnPropertyDescriptor(v, key);
      return field?.enumerable === true && "value" in field;
    });
}

function parseRequest(input: unknown): BankVersionInput {
  const keys = ["requestKey", "productionId", "expectedRevision", "kind", "name"];
  const append = fields(input, [...keys, "assetId", "expectedLatestVersion"]);
  if ((!append && !fields(input, keys)) || !validKey(input.requestKey) || !validId(input.productionId) ||
      !revision(input.expectedRevision) || (input.kind !== "character" && input.kind !== "scene") || !validName(input.name)) {
    throw new LibraryError("invalid_input");
  }
  const request = { requestKey: input.requestKey, productionId: input.productionId, expectedRevision: input.expectedRevision,
    kind: input.kind as BankVersionInput["kind"], name: input.name.trim() };
  if (!append) return request;
  if (!validId(input.assetId) || !revision(input.expectedLatestVersion)) throw new LibraryError("invalid_input");
  return { ...request, assetId: input.assetId, expectedLatestVersion: input.expectedLatestVersion };
}

function validSnapshot(row: LibraryVersion) {
  if (!fields(row, ["assetId", "version", "kind", "name", "savedAt", "settings", "source", "approval", "preview", "thumbnailHref"]) ||
      !validId(row.assetId) || !revision(row.version) || !validName(row.name) ||
      (row.kind !== "character" && row.kind !== "scene") || typeof row.savedAt !== "string" || !Number.isFinite(Date.parse(row.savedAt)) ||
      !fields(row.source, ["productionId", "productionRevision", "projectId", "assetId", "designRevision"]) ||
      !validId(row.source.productionId) || !revision(row.source.productionRevision) || !revision(row.source.designRevision) ||
      ![row.source.projectId, row.source.assetId].every(id => id === null || (typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(id))) ||
      (row.approval !== "approved" && row.approval !== "draft")) return false;
  parseSocialBrief({ ...createBlankSocialBrief(), [row.kind]: row.settings });
  const preview = row.preview;
  if (preview === null) return row.thumbnailHref === null && row.approval === "draft";
  return fields(preview, ["id", "productionId", "stage", "designRevision", "kind", "mimeType", "byteLength", "sha256", "href"]) &&
    preview.stage === row.kind && preview.productionId === row.source.productionId &&
    preview.designRevision === row.source.designRevision && validId(preview.id) && validId(preview.sha256) &&
    revision(preview.byteLength) && (preview.kind === "image" ? ["image/jpeg", "image/png"].includes(preview.mimeType) :
      preview.kind === "video" && preview.mimeType === "video/mp4") &&
    preview.href === `/api/codexforge/social-previews/${preview.productionId}/${preview.stage}/${preview.id}` &&
    row.thumbnailHref === (preview.kind === "image" ? preview.href : null);
}

function readBank(): Bank {
  try {
    const root = openCreatorNativeRoot(directory, "existing");
    try {
      const raw = root.readFile(bankFile, maxBytes);
      const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
      if (data.version !== 1 || !Array.isArray(data.entries) || data.entries.length > maxVersions ||
        data.checksum !== sha(data.entries)) throw new LibraryError("unavailable");
      const heads = new Map<string, LibraryVersion>();
      const keys = new Set<string>();
      for (const entry of data.entries as Entry[]) {
        if (!fields(entry, ["requestKey", "requestDigest", "snapshot"]) ||
            !validKey(entry.requestKey) || keys.has(entry.requestKey) || !validId(entry.requestDigest) ||
            !validSnapshot(entry.snapshot)) throw new LibraryError("unavailable");
        const row = entry.snapshot, previous = heads.get(row.assetId);
        if (row.version !== (previous?.version ?? 0) + 1 || (previous && previous.kind !== row.kind)) {
          throw new LibraryError("unavailable");
        }
        keys.add(entry.requestKey);
        heads.set(row.assetId, row);
      }
      return { raw, entries: data.entries };
    } finally { root.close(); }
  } catch (e) {
    if (code(e) === "not_found") return { raw: null, entries: [] };
    throw new LibraryError("unavailable");
  }
}

export function listLibraryVersions(): LibraryVersion[] {
  return readBank().entries.reverse().map(entry => entry.snapshot);
}

export function getLibraryVersion(assetId: string, version: number): LibraryVersion | null {
  if (!validId(assetId) || !revision(version)) throw new LibraryError("invalid_input");
  return readBank().entries.find(({ snapshot }) => snapshot.assetId === assetId && snapshot.version === version)?.snapshot ?? null;
}

function readProductionFence(): Buffer {
  try {
    const root = openCreatorNativeRoot(directory, "existing");
    try { return root.readFile(productionFile, maxBytes); }
    finally { root.close(); }
  } catch (e) {
    throw new LibraryError(code(e) === "not_found" ? "not_found" : "unavailable");
  }
}

export function bankLibraryVersion(body: unknown): LibraryVersion {
  const input = parseRequest(body), requestDigest = sha(input);
  const assetId = input.assetId ?? sha(["social-library/1", input.requestKey]);
  for (let attempt = 0; attempt < 5; attempt++) {
    const { entries, raw } = readBank();
    const replay = entries.find(entry => entry.requestKey === input.requestKey);
    if (replay) {
      if (replay.requestDigest !== requestDigest) throw new LibraryError("request_key_conflict");
      return replay.snapshot;
    }
    const head = entries.findLast(entry => entry.snapshot.assetId === assetId)?.snapshot;
    if (input.assetId && !head) throw new LibraryError("not_found");
    if (head && head.kind !== input.kind) throw new LibraryError("wrong_kind");
    if (head?.version !== input.expectedLatestVersion) throw new LibraryError("conflict");
    if (entries.length >= maxVersions) throw new LibraryError("capacity");

    // Compare the source and the bank in the same native write. A concurrent production edit
    // cannot pair new settings with the old revision or approval that the operator selected.
    const fence = readProductionFence();
    const source = captureLibrarySource(input.productionId, input.expectedRevision, input.kind);
    const snapshot: LibraryVersion = { assetId, version: (head?.version ?? 0) + 1, name: input.name,
      savedAt: new Date().toISOString(), ...source };
    if (!validSnapshot(snapshot)) throw new LibraryError("unavailable");
    entries.push({ requestKey: input.requestKey, requestDigest, snapshot });
    const bytes = Buffer.from(JSON.stringify({ version: 1, entries, checksum: sha(entries) }));
    if (bytes.length > maxBytes) throw new LibraryError("capacity");
    try {
      const root = openCreatorNativeRoot(directory, "persistent");
      try {
        root.ensureDirectory(["social-library"]);
        const temp = randomUUID() + ".tmp";
        if (raw) root.writeAtomicReplace(bankFile, temp, bytes, raw, productionFile, fence);
        else root.writeAtomicExclusive(bankFile, temp, bytes, productionFile, fence);
        return snapshot;
      } finally { root.close(); }
    } catch (e) {
      if (!["fence_mismatch", "compare_mismatch", "already_exists", "busy", "conflict"].includes(String(code(e)))) {
        throw new LibraryError("unavailable");
      }
    }
  }
  throw new LibraryError("conflict");
}
