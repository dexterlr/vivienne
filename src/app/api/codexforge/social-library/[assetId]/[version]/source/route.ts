import { assertClipRequest, clipErrorResponse, clipHeaders } from "@/lib/codexforge/social-clips/http.server";
import { sourceBundleResponse } from "@/lib/codexforge/social-library/source-bundles.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{assetId: string; version: string}> };
export async function GET(request: Request, ctx: Context) {
  try {
    assertClipRequest(request);
    const {assetId,version} = await ctx.params;
    if (!/^[a-f0-9]{64}$/u.test(assetId) || !/^[1-9]\d{0,8}$/u.test(version)) return new Response(null,{status:404,headers:clipHeaders});
    return sourceBundleResponse(assetId,Number(version),request,clipHeaders);
  } catch(err) { return clipErrorResponse(err); }
}
export const HEAD = GET;
