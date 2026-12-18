import { localMediaResponse } from "@/lib/codexforge/social-clips/local-media-response.server";
import { assertClipRequest, clipErrorResponse, clipHeaders, type ClipRouteContext } from "@/lib/codexforge/social-clips/http.server";
import { readSocialClipVideo } from "@/lib/codexforge/social-clips/social-clips.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: ClipRouteContext) {
  try {
    assertClipRequest(request);
    const { clipId } = await context.params;
    const bytes = readSocialClipVideo(clipId);
    if (!bytes) return new Response(null, { status: 404, headers: clipHeaders });
    return localMediaResponse(request, bytes, "video/mp4", clipHeaders);
  } catch (error) {
    return clipErrorResponse(error);
  }
}

export const HEAD = GET;
