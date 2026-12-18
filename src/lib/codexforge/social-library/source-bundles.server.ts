import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { openCreatorNativeRoot, type CreatorNativeRoot } from "../creator/creator-native-filesystem.server";

const location = [".codexforge", "social-unreal-sources"];
const chunk = 1024 * 1024;
const hex = /^[a-f0-9]{64}$/u;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
type Manifest = { size: number; sha256: string; chunks: string[] };
const missing = (err: unknown) => err instanceof Error && "code" in err && err.code === "not_found";

function versionKey(assetId: string, version: number) {
  if (!hex.test(assetId) || !Number.isSafeInteger(version) || version < 1) throw Error("Invalid library version.");
  return assetId + "-v" + version;
}

function readManifest(owner: CreatorNativeRoot, key: string) {
  const record: Manifest = JSON.parse(owner.readFile([key,"source.json"],chunk).toString("utf8"));
  if (!Number.isSafeInteger(record.size) || record.size <= 0 || !hex.test(record.sha256) ||
      !Array.isArray(record.chunks) || record.chunks.length !== Math.ceil(record.size / chunk) ||
      !record.chunks.every(part => typeof part === "string" && hex.test(part))) throw Error("Unverified source archive.");
  return record;
}

export function hasSourceBundle(assetId: string, version: number) {
  const key = versionKey(assetId,version);
  let owner: CreatorNativeRoot | undefined;
  try { owner = openCreatorNativeRoot(location,"existing"); readManifest(owner,key); return true; }
  catch (err) { if (missing(err)) return false; throw err; }
  finally { owner?.close(); }
}

// Only the operator CLI imports a completed local archive. Web clients can download a banked version.
export function saveSourceBundle(assetId: string, version: number, archive: string, expectedDigest: string) {
  const key = versionKey(assetId,version);
  if (!hex.test(expectedDigest)) throw Error("Missing verified source archive digest.");
  const owner = openCreatorNativeRoot(location,"persistent");
  const temp = "import-" + randomUUID();
  let staged = false;
  try {
    const sameExisting = () => {
      let prior: Manifest;
      try { prior = readManifest(owner,key); } catch (err) { if (missing(err)) return false; throw err; }
      if (prior.sha256 !== expectedDigest) throw Error("This version already has a different source. Bank a new version.");
      return true;
    };
    if (sameExisting()) return;
    const fd = openSync(archive,"r");
    try {
      const size = fstatSync(fd).size;
      if (!size || Math.ceil(size / chunk) > 14000) throw Error("Archive exceeds the capacity of this source manifest.");
      owner.createDirectoryExclusive([temp]);
      staged = true;
      const full = createHash("sha256");
      const chunks: string[] = [];
      for (let offset = 0; offset < size; offset += chunk) {
        const part = Buffer.alloc(Math.min(chunk,size - offset));
        for (let filled = 0; filled < part.length;) {
          const read = readSync(fd,part,filled,part.length-filled,offset+filled);
          if (!read) throw Error("The archive changed during registration.");
          filled += read;
        }
        full.update(part);
        owner.writeAtomicExclusive([temp,"part-" + chunks.length + ".bin"],randomUUID()+".tmp",part);
        chunks.push(hash(part));
      }
      if (full.digest("hex") !== expectedDigest || fstatSync(fd).size !== size) throw Error("The source archive changed.");
      owner.writeAtomicExclusive([temp,"source.json"],randomUUID()+".tmp",Buffer.from(JSON.stringify({size,sha256:expectedDigest,chunks})));
      try { owner.renameExclusive([temp],[key]); staged=false; }
      catch(err) { if (!sameExisting()) throw err; }
    } finally { closeSync(fd); }
  } finally { try { if(staged) owner.removeTree([temp]); } finally { owner.close(); } }
}

export function sourceBundleResponse(assetId: string, version: number, request: Request, baseHeaders: Record<string,string>) {
  const key = versionKey(assetId,version);
  let owner: CreatorNativeRoot | undefined;
  let meta: Manifest;
  try { owner = openCreatorNativeRoot(location,"existing"); meta = readManifest(owner,key); }
  catch (err) { owner?.close(); if (missing(err)) return new Response(null,{status:404,headers:baseHeaders}); throw err; }
  const opened = owner;
  const headers = {...baseHeaders, "Content-Type":"application/zip","Content-Length":String(meta.size),
    "Content-Disposition":`attachment; filename="unreal-${key}.zip"`,ETag:'"'+meta.sha256+'"'};
  if (request.method === "HEAD") { opened.close(); return new Response(null,{headers}); }
  let index = 0;
  let closed = false;
  function close() { if (!closed) { closed = true; opened.close(); } }
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      try {
        const length = Math.min(chunk,meta.size-index*chunk);
        const bytes = opened.readFile([key,"part-"+index+".bin"],length);
        if (bytes.length !== length || hash(bytes) !== meta.chunks[index]) throw Error("Source archive integrity check failed.");
        controller.enqueue(new Uint8Array(bytes));
        if (++index === meta.chunks.length) { close(); controller.close(); }
      } catch (err) { close(); controller.error(err); }
    },
    cancel: close,
  });
  return new Response(stream,{headers});
}
