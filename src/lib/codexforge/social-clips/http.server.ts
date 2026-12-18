import "server-only";
import { assertPrivateAlphaLoopbackRequest, PrivateAlphaHttpError } from "../private-alpha/private-alpha-http.server";
import { SocialClipError } from "./social-clips.server";

export type ClipRouteContext = { params: Promise<{ clipId: string }> };
export const clipHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

export function assertClipRequest(request: Request, mutation = false) {
  assertPrivateAlphaLoopbackRequest(request, mutation);
  if (new URL(request.url).search) throw new PrivateAlphaHttpError(400, "Unexpected query string.");
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new PrivateAlphaHttpError(403, "Open this clip in Vivienne.");
  }
}

export function clipErrorResponse(error: unknown) {
  if (error instanceof PrivateAlphaHttpError) {
    return Response.json({ ok: false, error: { code: "request_rejected", message: "Vivienne could not accept this local request." } },
      { status: error.status, headers: clipHeaders });
  }
  const code = error instanceof SocialClipError ? error.code : "unavailable";
  const status = { invalid_input: 400, not_found: 404, conflict: 409, unavailable: 503 }[code];
  const message = {
    invalid_input: "Check the clip and draft text and try again.",
    not_found: "This saved clip is unavailable.",
    conflict: "The saved draft has changed. Review the latest version before saving.",
    unavailable: "The local clip library could not be read or updated. Try again.",
  }[code];
  return Response.json({ ok: false, error: { code, message } }, { status, headers: clipHeaders });
}
