import "server-only";
import { clipHeaders } from "../social-clips/http.server";
import { failure as studioFailure } from "../social-studio/http.server";
import { ManagerError } from "./journal.server";

// Source, origin, JSON size and duplicate-key guards are identical to Social Studio.
export { checkRead, requestBody, response } from "../social-studio/http.server";
export type ManagerContext = { params: Promise<{ id: string }> };
export function failure(error: unknown): Response {
  if (!(error instanceof ManagerError)) return studioFailure(error);
  return Response.json({ok:false, error:{code:error.code,message:error.message}},
    {status:error.status, headers:clipHeaders});
}
