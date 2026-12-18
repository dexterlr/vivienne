import "server-only";
import { assertClipRequest, clipHeaders } from "../social-clips/http.server";
import { readPrivateAlphaJsonBody, PrivateAlphaHttpError } from "../private-alpha/private-alpha-http.server";
import { ProductionError } from "./productions.server";
import { StudioClipBindingError } from "./clip-binding.server";
import { DesignGateError } from "./design-gates.server";
import { LibraryError } from "../social-library/errors";

export type SocialStudioContext = { params: Promise<{ id: string }> };
export function requestBody(request: Request) {
  assertClipRequest(request, true);
  return readPrivateAlphaJsonBody(request);
}
export function response(body: object) { return Response.json({ok:true,...body}, {headers:clipHeaders}); }
export function checkRead(request: Request) { assertClipRequest(request); }
export function failure(e: unknown) {
  if (e instanceof DesignGateError) {
    const status = e.code === "invalid_input" ? 400 : 409;
    const message = {invalid_input:"Check the preview ID, stage and review reason.",invalid_transition:"Review the current stage and its prerequisites first.",
      wrong_preview:"This media is missing, reused, changed, or belongs to a different design revision.",capacity:"The bounded design review history is full."}[e.code];
    return Response.json({ok:false,error:{code:e.code,message}}, {status,headers:clipHeaders});
  }
  const known = e instanceof ProductionError || e instanceof StudioClipBindingError || e instanceof LibraryError;
  const status = known || e instanceof PrivateAlphaHttpError ? e.status : 503;
  return Response.json({ok:false,error:known ? {code:e.code,message:e.message} : e instanceof PrivateAlphaHttpError ?
    {code:"request_rejected",message:"Open Social Studio locally and send a valid same-origin request."} :
    {code:"unavailable",message:"The local production could not be read or saved."}}, {status,headers:clipHeaders});
}
