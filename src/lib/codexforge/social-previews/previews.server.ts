import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { openCreatorNativeRoot, type CreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { isVideoMp4, MAX_VIDEO_BYTES } from "../social-clips/mp4.server";

export type PreviewStage = "character" | "scene" | "test_shot";
type PreviewMime = "image/jpeg" | "image/png" | "video/mp4";
export type SocialPreview = {
  id: string; productionId: string; stage: PreviewStage; designRevision: number;
  kind: "image" | "video"; mimeType: PreviewMime; byteLength: number; sha256: string;
};

const directory = [".codexforge", "social-previews"];
const chunkSize = 1024 * 1024;
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const hashPattern = /^[a-f0-9]{64}$/u;
const validProduction = (value: string) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(value);
const validStage = (value: string): value is PreviewStage => ["character", "scene", "test_shot"].includes(value);
const validRevision = (value: number) => Number.isSafeInteger(value) && value > 0;
const errorCode = (e: unknown) => (e && typeof e === "object" && "code" in e) ? e.code : null;

function identity(data: Omit<SocialPreview, "id">) {
  return digest(JSON.stringify([data.productionId, data.stage, data.designRevision, data.mimeType, data.byteLength, data.sha256]));
}

function metadata(root: CreatorNativeRoot, productionId: string, stage: string, id: string): SocialPreview | null {
  let bytes: Buffer;
  try { bytes = root.readFile([id, "preview.json"], 4096); }
  catch (err) { if (errorCode(err) === "not_found") return null; throw err; }
  const p: SocialPreview = JSON.parse(bytes.toString("utf8"));
  if (!p || p.productionId !== productionId || p.stage !== stage) return null;
  if (p.id !== id || !validRevision(p.designRevision) || !hashPattern.test(p.sha256) ||
      !Number.isSafeInteger(p.byteLength) || p.byteLength < 1 || p.byteLength > MAX_VIDEO_BYTES ||
      !["image/png", "image/jpeg", "video/mp4"].includes(p.mimeType) ||
      p.kind !== (p.mimeType === "video/mp4" ? "video" : "image") || identity(p) !== id) {
    throw new Error("The preview record could not be verified.");
  }
  return p;
}

function inspect<T>(productionId: string, stage: string, id: string, read: (root: CreatorNativeRoot, preview: SocialPreview) => T) {
  if (!validProduction(productionId) || !validStage(stage) || !hashPattern.test(id)) return null;
  let root: CreatorNativeRoot;
  try { root = openCreatorNativeRoot(directory, "existing"); }
  catch (err) { if (errorCode(err) === "not_found") return null; throw err; }
  try {
    const p = metadata(root, productionId, stage, id);
    return p ? read(root, p) : null;
  } finally { root.close(); }
}

function readBytes(root: CreatorNativeRoot, p: SocialPreview) {
  const bytes = Buffer.alloc(p.byteLength);
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const size = Math.min(chunkSize, bytes.length - offset);
    const part = root.readFile([p.id, `part-${offset / chunkSize}.bin`], size);
    if (part.length !== size) throw new Error("Incomplete review media.");
    part.copy(bytes, offset);
  }
  if (digest(bytes) !== p.sha256) throw new Error("The media differs from the registered preview.");
  return bytes;
}

export function getSocialPreview(productionId: string, stage: string, id: string) {
  return inspect(productionId, stage, id, (root, p) => { readBytes(root, p); return p; });
}

export function readSocialPreview(productionId: string, stage: string, id: string) {
  return inspect(productionId, stage, id, (root, p) => ({ preview: p, bytes: readBytes(root, p) }));
}

export async function registerSocialPreview(productionId: string, stage: string, designRevision: number, bytes: Buffer, expectedSha256?: string) {
  if (!validProduction(productionId) || !validStage(stage) || !validRevision(designRevision) ||
    !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_VIDEO_BYTES) throw new Error("Invalid review media or design revision.");
  const sha256 = digest(bytes);
  if (expectedSha256 !== undefined && sha256 !== expectedSha256) throw new Error("The file differs from the expected export.");
  let mimeType: PreviewMime;
  if (isVideoMp4(bytes)) {
    mimeType = "video/mp4";
  } else {
    // Sharp reads raster data only for the offline import. The web route serves the immutable original bytes.
    const { default: sharp } = await import("sharp");
    const image = sharp(bytes, { limitInputPixels: 40_000_000, failOn: "error" });
    const info = await image.metadata();
    if (info.format !== "png" && info.format !== "jpeg") throw new Error("Choose a PNG, JPEG or MP4.");
    await image.resize(1, 1, { fit: "fill" }).raw().toBuffer();
    mimeType = info.format === "png" ? "image/png" : "image/jpeg";
  }
  const data: Omit<SocialPreview, "id"> = { productionId, stage, designRevision, kind: mimeType === "video/mp4" ? "video" : "image",
    mimeType, byteLength: bytes.length, sha256 };
  const p = { ...data, id: identity(data) };
  if (getSocialPreview(productionId, stage, p.id)) return p;
  const root = openCreatorNativeRoot(directory, "persistent");
  const temp = `import-${randomUUID()}`;
  let staged = false;
  try {
    root.createDirectoryExclusive([temp]);
    staged = true;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      root.writeAtomicExclusive([temp, `part-${offset / chunkSize}.bin`], randomUUID() + ".tmp", bytes.subarray(offset, offset + chunkSize));
    }
    root.writeAtomicExclusive([temp, "preview.json"], randomUUID() + ".tmp", Buffer.from(JSON.stringify(p)));
    try { root.renameExclusive([temp], [p.id]); staged = false; }
    catch (err) { if (!getSocialPreview(productionId, stage, p.id)) throw err; }
    return p;
  } finally {
    try { if (staged) root.removeTree([temp]); } finally { root.close(); }
  }
}
