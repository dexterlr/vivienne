import { createProduction, listProductions } from "@/lib/codexforge/social-studio/productions.server";
import { checkRead, requestBody, response, failure } from "@/lib/codexforge/social-studio/http.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try { checkRead(request); return response(listProductions()); } catch (e) { return failure(e); }
}
export async function POST(request: Request) {
  try { return response({production:createProduction(await requestBody(request))}); } catch (e) { return failure(e); }
}
