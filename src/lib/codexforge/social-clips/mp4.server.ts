import "server-only";

export const MAX_VIDEO_BYTES = 64 * 1024 * 1024;

type Box = { type: string; start: number; end: number };

// Box lengths include their header. Only descend into the containers used to
// identify the video track; media samples and optional metadata stay opaque.
function* boxes(bytes: Buffer, start: number, end: number): Generator<Box> {
  let count = 0;
  while (start < end) {
    if (++count > 8192 || end - start < 8) throw new Error("Invalid MP4 box table");
    const type = bytes.toString("latin1", start + 4, start + 8);
    const size = bytes.readUInt32BE(start);
    let length = size || end - start;
    let header = 8;
    if (size === 1) {
      if (end - start < 16) throw new Error("Invalid extended MP4 box");
      const extended = bytes.readBigUInt64BE(start + 8);
      if (extended > BigInt(end - start)) throw new Error("Invalid MP4 box size");
      length = Number(extended);
      header = 16;
    }
    if (length < header || length > end - start) throw new Error("Invalid MP4 box bounds");
    yield { type, start: start + header, end: start + length };
    start += length;
  }
}

export function isVideoMp4(bytes: Buffer) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_VIDEO_BYTES) return false;
  let brand = false, media = false, video = false;
  try {
    for (const box of boxes(bytes, 0, bytes.length)) {
      if (box.type === "ftyp" && box.end - box.start >= 8) {
        for (let offset = box.start; offset + 4 <= box.end; offset += 4) {
          if (offset !== box.start + 4 && /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV)$/u.test(bytes.toString("latin1", offset, offset + 4))) {
            brand = true;
            break;
          }
        }
      }
      if (box.type === "mdat" && box.end > box.start) media = true;
      if (box.type !== "moov") continue;
      for (const track of boxes(bytes, box.start, box.end)) {
        if (track.type !== "trak") continue;
        for (const data of boxes(bytes, track.start, track.end)) {
          if (data.type !== "mdia") continue;
          for (const child of boxes(bytes, data.start, data.end)) {
            if (child.type === "hdlr" && child.end - child.start >= 12 &&
                bytes.toString("latin1", child.start + 8, child.start + 12) === "vide") video = true;
          }
        }
      }
    }
    return brand && media && video;
  } catch {
    return false;
  }
}
