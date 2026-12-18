import { missionSnapshot } from "@/lib/codexforge/mission-control/snapshot.server";
import { assertJarvisChatRequest, jarvisChatErrorResponse, jarvisChatJsonResponse } from "@/lib/codexforge/jarvis-chat/jarvis-chat-http.server";
import { JarvisChatPolicyError } from "@/lib/codexforge/jarvis-chat/jarvis-chat-policy";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request){
  try {
    const authority=assertJarvisChatRequest(request);
    const origin=request.headers.get("origin"), site=request.headers.get("sec-fetch-site");
    if ((origin && origin!==authority.origin) || (site && site!=="same-origin")) {
      throw new JarvisChatPolicyError(403,"invalid_request","Open Mission Control inside Vivienne.");
    }
    if(new URL(request.url).search || request.headers.get("X-Vivienne-View")!=="mission"){
      throw new JarvisChatPolicyError(400,"invalid_request","Invalid overview request.");
    }
    return jarvisChatJsonResponse(await missionSnapshot());
  } catch(error){ return jarvisChatErrorResponse(error); }
}
