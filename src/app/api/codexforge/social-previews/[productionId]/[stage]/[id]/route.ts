import { assertClipRequest, clipErrorResponse, clipHeaders } from "@/lib/codexforge/social-clips/http.server";
import { localMediaResponse } from "@/lib/codexforge/social-clips/local-media-response.server";
import { readSocialPreview } from "@/lib/codexforge/social-previews/previews.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ productionId: string; stage: string; id: string }> };

export async function GET(request: Request, context: Context) {
  try {
    assertClipRequest(request);
    const { productionId, stage, id } = await context.params;
    const media = readSocialPreview(productionId, stage, id);
    if (!media) return new Response(null, { status: 404, headers: clipHeaders });
    return localMediaResponse(request, media.bytes, media.preview.mimeType, clipHeaders);
  } catch (error) { return clipErrorResponse(error); }
}

export const HEAD = GET;
