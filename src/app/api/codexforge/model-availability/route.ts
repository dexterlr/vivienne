// This edition has no account or plan discovery. Only the authenticated launcher provides this function.
type LocalCheck = { [key: symbol]: (() => Promise<unknown>) | undefined };
import { assertJarvisChatRequest, jarvisChatErrorResponse, jarvisChatJsonResponse, readJarvisChatJsonBody } from "@/lib/codexforge/jarvis-chat/jarvis-chat-http.server";
import { resolveJarvisCreatorRuntimeIdentity } from "@/lib/codexforge/jarvis-chat/jarvis-creator-runtime-identity.server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertJarvisChatRequest(request,true);
    if (new URL(request.url).search || request.headers.get("X-Vivienne-Check") !== "models") {
      return jarvisChatJsonResponse({error:"Invalid model check."},400);
    }
    const body = await readJarvisChatJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0) {
      return jarvisChatJsonResponse({error:"Invalid model check."},400);
    }
    if (resolveJarvisCreatorRuntimeIdentity().testSuffix) return jarvisChatJsonResponse({error:"Test session."},403);
    const check = (globalThis as LocalCheck)[Symbol.for("vivienne.checkedModels")];
    const status = check ? await check() : {state:"unavailable",models:[]};
    return jarvisChatJsonResponse(status);
  } catch (error) {
    return jarvisChatErrorResponse(error);
  }
}
