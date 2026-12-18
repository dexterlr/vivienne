import { execFile } from "node:child_process";
import path from "node:path";
import { requestBody, failure } from "@/lib/codexforge/social-studio/http.server";
import { clipHeaders } from "@/lib/codexforge/social-clips/http.server";
import { isVideoMp4 } from "@/lib/codexforge/social-clips/mp4.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let busy = false;

function render(input: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // No shell, filenames or options from the request. The isolated helper binds
    // all clip IDs to this machine's saved registry and checks hashes and cuts.
    const script = path.resolve(process.cwd(), "scripts/creative-cut/assemble.cjs");
    const child = execFile(process.execPath, [script,"--stdio"], {
      encoding:"buffer", windowsHide:true, shell:false, timeout:260000, maxBuffer:64*1024*1024,
    }, (error, bytes) => error ? reject(error) : resolve(bytes));
    child.stdin?.on("error", () => { /* Completion is handled by execFile. */ });
    child.stdin?.end(input);
  });
}

function error(status:number, message:string) {
  return Response.json({ok:false,error:{message}}, {status,headers:clipHeaders});
}

export async function POST(request:Request) {
  let data;
  try { data = await requestBody(request); } catch (e) { return failure(e); }
  if (request.headers.get("X-Vivienne-Review") !== "cut-v1") return error(400,"Use Export review MP4 in the timeline.");
  if (busy) return error(409,"Another review is exporting. Try again shortly.");
  const input = JSON.stringify(data);
  if (!data || typeof data !== "object" || !("segments" in data) || !Array.isArray(data.segments)
      || data.segments.length < 1 || data.segments.length > 32 || Buffer.byteLength(input)>32768) {
    return error(400,"Check the cut list and try again.");
  }
  busy = true;
  try {
    const bytes = await render(input);
    if (!isVideoMp4(bytes)) throw Error("Invalid media");
    return new Response(new Uint8Array(bytes), {headers:{...clipHeaders,
      "Content-Type":"video/mp4","Content-Length":String(bytes.byteLength),
      "Content-Disposition":'attachment; filename="review-cut.mp4"'}});
  } catch {
    return error(422,"Couldn’t assemble the review. Check the saved footage, cut ranges and local encoder. Your edit is still here.");
  } finally { busy = false; }
}
