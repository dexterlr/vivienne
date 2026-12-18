import "server-only";
import { createHash } from "node:crypto";
import { openCreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { isVideoMp4 } from "../social-clips/mp4.server";
import type { SocialClip } from "../social-clips/social-clips";
import { getSocialClip, listSocialClips, readSocialClipVideo, SocialClipError } from "../social-clips/social-clips.server";

/** IDs and digest of one already registered export. Title and draft are not identifying fields. */
export type StudioClipBinding = {
  clipId: string; sha256: string; projectId: string; characterId: string; sceneId: string | null; renderId: string;
};
export type StudioClipOption = StudioClipBinding & { title: string; draftRevision: number; draftHref: string };
export type StudioClipDraft = StudioClipOption & { draft: { text: string; revision: number } };

const failures = {
  invalid_binding: [400, "Select a saved clip with a character and valid source details."],
  clip_not_found: [404, "This saved clip is no longer available."],
  clip_mismatch: [409, "The saved clip no longer matches the selected export. Select the source again."],
  draft_changed: [409, "The saved caption has changed. Reopen the draft before continuing."],
  library_unavailable: [503, "The local clip library could not verify the saved export."],
} as const;
export class StudioClipBindingError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof failures) {
    super(failures[code][1]);
    this.name = "StudioClipBindingError";
    this.status = failures[code][0];
  }
}
const fail = (code: keyof typeof failures): never => { throw new StudioClipBindingError(code); };
const fields = ["clipId", "sha256", "projectId", "characterId", "sceneId", "renderId"] as const;
const digest = (v: unknown): v is string => typeof v === "string" && v.length === 64 && /^[a-f0-9]{64}$/u.test(v);
const reference = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 128 && !/[^A-Za-z0-9._:-]/u.test(v) && /^[A-Za-z0-9]/u.test(v);
const revision = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

function binding(input: unknown): StudioClipBinding {
  if (!input || typeof input !== "object" || Object.getPrototypeOf(input) !== Object.prototype ||
      Reflect.ownKeys(input).length !== fields.length || !fields.every(key => {
        const prop = Object.getOwnPropertyDescriptor(input, key);
        return prop?.enumerable === true && "value" in prop;
      })) return fail("invalid_binding");
  const b = input as Record<keyof StudioClipBinding, unknown>;
  if (!digest(b.clipId) || !digest(b.sha256) || !reference(b.projectId) || !reference(b.characterId) ||
      !(b.sceneId === null || reference(b.sceneId)) || !reference(b.renderId)) return fail("invalid_binding");
  return { clipId: b.clipId, sha256: b.sha256, projectId: b.projectId, characterId: b.characterId, sceneId: b.sceneId, renderId: b.renderId };
}

function library<T>(read: () => T): T {
  try { return read(); }
  catch (error) {
    if (error instanceof SocialClipError && error.code === "not_found") return fail("clip_not_found");
    return fail("library_unavailable");
  }
}

function option(clip: SocialClip): StudioClipOption {
  if (!clip.characterId) return fail("clip_mismatch");
  return { clipId: clip.id, sha256: clip.sha256, projectId: clip.projectId, characterId: clip.characterId,
    sceneId: clip.sceneId, renderId: clip.renderId, title: clip.title, draftRevision: clip.draft.revision,
    draftHref: "/clips/" + clip.id };
}

/** Selectable metadata only: opening Studio does not read videos or expose other clips' draft text. */
export function listStudioClipOptions(): StudioClipOption[] {
  return library(listSocialClips).filter(clip => clip.characterId !== null).map(option);
}

function readBound(b: StudioClipBinding, expectedDraftRevision?: number) {
  const clip = library(() => getSocialClip(b.clipId));
  if (!clip) return fail("clip_not_found");
  const source = option(clip);
  if (!fields.every(key => b[key] === source[key])) return fail("clip_mismatch");
  if (expectedDraftRevision !== undefined && clip.draft.revision !== expectedDraftRevision) return fail("draft_changed");
  return { clip, source };
}
function draftView({ clip, source }: ReturnType<typeof readBound>): StudioClipDraft {
  return { ...source, draft: { text: clip.draft.text, revision: clip.draft.revision } };
}

/** Display only. The canonical draft is owned and edited by /clips/[clipId]. */
export function readStudioClipDraft(input: unknown): StudioClipDraft {
  return draftView(readBound(binding(input)));
}

/** For binding and consequential transitions. Only the selected immutable bytes are read, never returned. */
export function verifyStudioClipBinding(input: unknown, expectedDraftRevision?: number): StudioClipDraft {
  const b = binding(input);
  if (expectedDraftRevision !== undefined && !revision(expectedDraftRevision)) return fail("invalid_binding");
  const { clip } = readBound(b, expectedDraftRevision);
  const bytes = library(() => readSocialClipVideo(b.clipId));
  if (!bytes) return fail("clip_not_found");
  if (bytes.length !== clip.byteLength || !isVideoMp4(bytes) || createHash("sha256").update(bytes).digest("hex") !== b.sha256) {
    return fail("clip_mismatch");
  }
  // Another local worker can edit the draft during the media read. Check it again before returning its text.
  return draftView(readBound(b, expectedDraftRevision));
}

/**
 * Server-only CAS fence for a Studio mutation based on the canonical draft.
 * Supply both values to the native atomic write rooted at .codexforge/social-clips. Do not
 * serialize this receipt: clip.json contains the owner's caption.
 */
export function readStudioClipFence(input: unknown, expectedDraftRevision: number): { segments: string[]; bytes: Buffer } {
  const b = binding(input);
  if (!revision(expectedDraftRevision)) return fail("invalid_binding");
  const { clip } = readBound(b, expectedDraftRevision);
  const segments = [b.clipId, "clip.json"];
  let bytes: Buffer;
  try {
    const root = openCreatorNativeRoot([".codexforge", "social-clips"], "existing");
    try { bytes = root.readFile(segments, 32 * 1024); } finally { root.close(); }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "not_found") return fail("clip_not_found");
    return fail("library_unavailable");
  }
  let record: Partial<SocialClip> | null;
  try { record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { return fail("library_unavailable"); }
  if (!record || typeof record !== "object" || Array.isArray(record)) return fail("library_unavailable");
  if (record.id !== b.clipId || record.sha256 !== b.sha256 || record.projectId !== b.projectId ||
      record.characterId !== b.characterId || record.sceneId !== b.sceneId || record.renderId !== b.renderId ||
      record.byteLength !== clip.byteLength || record.title !== clip.title || record.registeredAt !== clip.registeredAt) {
    return fail("clip_mismatch");
  }
  if (!record.draft || !revision(record.draft.revision) || typeof record.draft.text !== "string") return fail("library_unavailable");
  if (record.draft.revision !== expectedDraftRevision || record.draft.text !== clip.draft.text) return fail("draft_changed");
  return { segments, bytes };
}
