import { PrivateAlphaHttpError, readPrivateAlphaJsonBody } from "@/lib/codexforge/private-alpha/private-alpha-http.server";
import { assertClipRequest, clipHeaders } from "@/lib/codexforge/social-clips/http.server";
import { SocialSuggestionModelError } from "@/lib/codexforge/social-manager/suggestion-model.server";
import { suggestSocialPost, SuggestionError } from "@/lib/codexforge/social-manager/suggest.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertClipRequest(request, true);
    const suggestion = await suggestSocialPost(await readPrivateAlphaJsonBody(request));
    return Response.json({ ok: true, suggestion }, { headers: clipHeaders });
  } catch (error) {
    const known = error instanceof SuggestionError || error instanceof SocialSuggestionModelError;
    const status = known || error instanceof PrivateAlphaHttpError ? error.status : 503;
    const details = known ? { code: error.code, message: error.message }
      : error instanceof PrivateAlphaHttpError ? { code: "request_rejected", message: "Open Social Media Manager on this PC and submit the request again." }
      : { code: "model_unavailable", message: "The local suggestion model is unavailable. Your draft is still here." };
    return Response.json({ ok: false, error: details }, { status, headers: clipHeaders });
  }
}
