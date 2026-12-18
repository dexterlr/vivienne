import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { openCreatorNativeRoot, type CreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { isVideoMp4, MAX_VIDEO_BYTES } from "./mp4.server";
import { MAX_POST_LENGTH, type SocialClip } from "./social-clips";

const location = [".codexforge", "social-clips"];
const chunkSize = 1024 * 1024; // The shared native store admits 1 MiB per guarded file operation.
const recordName = "clip.json";
const hexDigest = /^[a-f0-9]{64}$/u;
const sourceId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const chunkName = (index: number) => "media-" + index + ".bin";
const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const clipId = (project: string, render: string) => hash(JSON.stringify([project, render]));
const nativeCode = (error: unknown) => error instanceof Error && "code" in error ? error.code : null;

type Failure = "invalid_input" | "not_found" | "conflict" | "unavailable";
export class SocialClipError extends Error {
  constructor(readonly code: Failure, message: string) { super(message); }
}
const unavailable = () => new SocialClipError("unavailable", "The saved clip could not be read or written on this PC.");
const invalid = (message: string): never => { throw new SocialClipError("invalid_input", message); };
const validTitle = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0 &&
  s.length <= 160 && !/[\p{Cc}]/u.test(s);
const validRef = (s: unknown): s is string => typeof s === "string" && sourceId.test(s);
const validText = (s: unknown): s is string => typeof s === "string" && s.length <= MAX_POST_LENGTH &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s);
const validRevision = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

function inspect<T>(empty: T, visit: (root: CreatorNativeRoot) => T): T {
  let root;
  try { root = openCreatorNativeRoot(location, "existing"); }
  catch (error) { if (nativeCode(error) === "not_found") return empty; throw unavailable(); }
  try { return visit(root); }
  catch (error) { if (error instanceof SocialClipError) throw error; throw unavailable(); }
  finally { root.close(); }
}

function readRecord(root: CreatorNativeRoot, id: string) {
  if (!hexDigest.test(id)) return null;
  let bytes;
  try { bytes = root.readFile([id, recordName], 32 * 1024); }
  catch (error) { if (nativeCode(error) === "not_found") return null; throw error; }
  const clip = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as SocialClip;
  if (!clip || clip.id !== id || !validRef(clip.projectId) || !validRef(clip.renderId) ||
      clipId(clip.projectId, clip.renderId) !== id || !validTitle(clip.title) ||
      !(clip.characterId === null || validRef(clip.characterId)) || !(clip.sceneId === null || validRef(clip.sceneId)) ||
      typeof clip.sha256 !== "string" || !hexDigest.test(clip.sha256) ||
      !Number.isSafeInteger(clip.byteLength) || clip.byteLength <= 0 || clip.byteLength > MAX_VIDEO_BYTES ||
      typeof clip.registeredAt !== "string" || !Number.isFinite(Date.parse(clip.registeredAt)) ||
      !clip.draft || !validText(clip.draft.text) || !validRevision(clip.draft.revision)) throw unavailable();
  return { clip, bytes };
}

function present(root: CreatorNativeRoot, clip: SocialClip) {
  // The Home index never offers a record whose media parts have been removed.
  const names = new Set(root.listDirectory([clip.id]));
  for (let i = 0; i < Math.ceil(clip.byteLength / chunkSize); i++) {
    if (!names.has(chunkName(i))) return false;
  }
  return true;
}

export function listSocialClips(): SocialClip[] {
  return inspect<SocialClip[]>([], root => {
    const clips: SocialClip[] = [];
    for (const id of root.listDirectory([]).filter(name => hexDigest.test(name))) {
      const record = readRecord(root, id);
      if (record && present(root, record.clip)) clips.push(record.clip);
    }
    return clips.sort((a, b) => b.registeredAt.localeCompare(a.registeredAt) || a.id.localeCompare(b.id));
  });
}

export function getSocialClip(id: string): SocialClip | null {
  return inspect<SocialClip | null>(null, root => {
    const record = readRecord(root, id);
    return record && present(root, record.clip) ? record.clip : null;
  });
}

function videoBytes(root: CreatorNativeRoot, clip: SocialClip) {
  const result = Buffer.alloc(clip.byteLength);
  for (let offset = 0; offset < result.length; offset += chunkSize) {
    const length = Math.min(chunkSize, result.length - offset);
    const part = root.readFile([clip.id, chunkName(offset / chunkSize)], length);
    if (part.length !== length) throw unavailable();
    part.copy(result, offset);
  }
  if (hash(result) !== clip.sha256) throw unavailable();
  return result;
}

export function readSocialClipVideo(id: string): Buffer | null {
  return inspect<Buffer | null>(null, root => {
    const record = readRecord(root, id);
    return record ? videoBytes(root, record.clip) : null;
  });
}

export function saveSocialClipDraft(id: string, text: string, expectedRevision: number): SocialClip {
  if (!hexDigest.test(id) || !validText(text) || !validRevision(expectedRevision)) invalid("Invalid post text or revision.");
  // An unknown clip must never create the on-disk library.
  if (!getSocialClip(id)) throw new SocialClipError("not_found", "This saved clip is unavailable.");
  const root = openCreatorNativeRoot(location, "persistent");
  try {
    const record = readRecord(root, id);
    if (!record) throw new SocialClipError("not_found", "This saved clip is unavailable.");
    if (record.clip.draft.revision !== expectedRevision) throw new SocialClipError("conflict", "The draft was changed in another session.");
    if (text === record.clip.draft.text) return record.clip;
    if (!validRevision(expectedRevision + 1)) throw unavailable();
    const updated = { ...record.clip, draft: { text, revision: expectedRevision + 1 } };
    root.writeAtomicReplace([id, recordName], randomUUID() + ".tmp", Buffer.from(JSON.stringify(updated)), record.bytes, null, null);
    return updated;
  } catch (error) {
    if (error instanceof SocialClipError) throw error;
    if (nativeCode(error) === "compare_mismatch" || nativeCode(error) === "conflict") {
      throw new SocialClipError("conflict", "The draft was changed in another session.");
    }
    throw unavailable();
  } finally { root.close(); }
}

type ClipSource = Pick<SocialClip, "title" | "projectId" | "renderId" | "characterId" | "sceneId">;
export function registerSocialClip(source: ClipSource, video: Buffer, text: string, expectedSha256?: string): SocialClip {
  if (!validTitle(source.title) || !validRef(source.projectId) || !validRef(source.renderId) ||
      !(source.characterId === null || validRef(source.characterId)) || !(source.sceneId === null || validRef(source.sceneId))) {
    invalid("Check the clip title and Studio source IDs.");
  }
  if (!validText(text)) invalid("The initial draft must be 2200 characters or fewer.");
  if (!isVideoMp4(video)) invalid("Select a complete MP4 video up to 64 MiB.");
  const sha256 = hash(video);
  if (expectedSha256 !== undefined && expectedSha256.toLowerCase() !== sha256) invalid("The MP4 does not match the supplied SHA-256.");
  const id = clipId(source.projectId, source.renderId);
  const clip: SocialClip = { ...source, id, sha256, byteLength: video.length, registeredAt: new Date().toISOString(), draft: { text, revision: 1 } };
  const root = openCreatorNativeRoot(location, "persistent");
  const stage = "import-" + randomUUID();
  let staged = false;
  const existing = () => {
    const record = readRecord(root, id);
    if (!record) return null;
    if (record.clip.sha256 !== sha256 || record.clip.title !== source.title ||
        record.clip.characterId !== source.characterId || record.clip.sceneId !== source.sceneId) {
      throw new SocialClipError("conflict", "This Studio project and render already identify a different saved clip.");
    }
    videoBytes(root, record.clip);
    return record.clip;
  };
  try {
    const replay = existing();
    if (replay) return replay;
    root.createDirectoryExclusive([stage]);
    staged = true;
    for (let offset = 0; offset < video.length; offset += chunkSize) {
      root.writeAtomicExclusive([stage, chunkName(offset / chunkSize)], randomUUID() + ".tmp", video.subarray(offset, offset + chunkSize));
    }
    root.writeAtomicExclusive([stage, recordName], randomUUID() + ".tmp", Buffer.from(JSON.stringify(clip)));
    try {
      root.renameExclusive([stage], [id]); // Single publication point for both the MP4 and the linked draft.
      staged = false;
      return clip;
    } catch (error) {
      const concurrent = existing();
      if (concurrent) return concurrent;
      throw error;
    }
  } finally {
    try { if (staged) root.removeTree([stage]); } finally { root.close(); }
  }
}
