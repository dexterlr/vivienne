import { readPrivateAlphaJsonBody, PrivateAlphaHttpError } from "@/lib/codexforge/private-alpha/private-alpha-http.server";
import { assertClipRequest, clipErrorResponse, clipHeaders, type ClipRouteContext } from "@/lib/codexforge/social-clips/http.server";
import { getSocialClip, saveSocialClipDraft, SocialClipError } from "@/lib/codexforge/social-clips/social-clips.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: ClipRouteContext) {
  try {
    assertClipRequest(request, true);
    const { clipId } = await context.params;
    const body = await readPrivateAlphaJsonBody(request);
    if (!body || typeof body !== "object" || Object.keys(body).length !== 2 ||
        !("text" in body) || typeof body.text !== "string" ||
        !("expectedRevision" in body) || typeof body.expectedRevision !== "number" || !Number.isSafeInteger(body.expectedRevision)) {
      throw new PrivateAlphaHttpError(400, "Invalid draft save.");
    }
    try {
      const clip = saveSocialClipDraft(clipId, body.text, body.expectedRevision);
      return Response.json({ ok: true, clip }, { headers: clipHeaders });
    } catch (error) {
      if (!(error instanceof SocialClipError) || error.code !== "conflict") throw error;
      return Response.json({ ok: false, error: { code: "conflict", message: "A newer draft was saved." }, clip: getSocialClip(clipId) },
        { status: 409, headers: clipHeaders });
    }
  } catch (error) {
    return clipErrorResponse(error);
  }
}
