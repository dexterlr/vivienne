import { readEfficiency } from "@/lib/codexforge/model-checks/efficiency.server";
import { assertJarvisChatRequest, jarvisChatErrorResponse, jarvisChatJsonResponse } from "@/lib/codexforge/jarvis-chat/jarvis-chat-http.server";
import { JarvisChatPolicyError } from "@/lib/codexforge/jarvis-chat/jarvis-chat-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const authority = assertJarvisChatRequest(request);
    const site = request.headers.get("Sec-Fetch-Site");
    const origin = request.headers.get("Origin");
    if ((site && site !== "same-origin") || (origin && origin !== authority.origin)) {
      throw new JarvisChatPolicyError(403, "invalid_request", "Open this summary inside Vivienne.");
    }
    if (new URL(request.url).search) throw new JarvisChatPolicyError(400, "invalid_request", "This summary does not accept parameters.");
    return jarvisChatJsonResponse(await readEfficiency());
  } catch (error) {
    return jarvisChatErrorResponse(error);
  }
}
