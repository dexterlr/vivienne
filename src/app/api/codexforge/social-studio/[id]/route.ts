import { getProduction, editProduction, actOnProduction } from "@/lib/codexforge/social-studio/productions.server";
import { checkRead, requestBody, response, failure, type SocialStudioContext } from "@/lib/codexforge/social-studio/http.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: SocialStudioContext) {
  try { checkRead(request); return response({production:getProduction((await context.params).id)}); } catch (e) { return failure(e); }
}
export async function PATCH(request: Request, context: SocialStudioContext) {
  try { return response({production:editProduction((await context.params).id,await requestBody(request))}); } catch (e) { return failure(e); }
}
export async function POST(request: Request, context: SocialStudioContext) {
  try { return response({production:actOnProduction((await context.params).id,await requestBody(request))}); } catch (e) { return failure(e); }
}
