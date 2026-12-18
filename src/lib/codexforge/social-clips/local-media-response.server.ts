import "server-only";

// Browsers request one byte range at a time while buffering or seeking.
function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return Number.isSafeInteger(start) && start >= 0 && start <= end ? { start, end } : null;
}

export function localMediaResponse(request: Request, bytes: Buffer, mimeType: string, baseHeaders: Record<string, string>) {
  const headers = new Headers({ ...baseHeaders, "Content-Type": mimeType, "Accept-Ranges": "bytes" });
  const rangeHeader = request.method === "GET" ? request.headers.get("Range") : null;
  const range = rangeHeader === null ? null : byteRange(rangeHeader, bytes.length);
  if (rangeHeader !== null && !range) {
    headers.set("Content-Range", `bytes */${bytes.length}`);
    return new Response(null, { status: 416, headers });
  }
  const content = range ? bytes.subarray(range.start, range.end + 1) : bytes;
  if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${bytes.length}`);
  headers.set("Content-Length", String(content.byteLength));
  return new Response(request.method === "HEAD" ? null : new Uint8Array(content),
    { status: range ? 206 : 200, headers });
}
