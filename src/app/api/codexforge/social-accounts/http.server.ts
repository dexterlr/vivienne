import "server-only";
import { assertPrivateAlphaLoopbackRequest, PrivateAlphaHttpError } from "@/lib/codexforge/private-alpha/private-alpha-http.server";

export const privateHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

function checkForwarding(request: Request, authority: URL) {
  // Next adds these headers locally. They must not establish or override authority.
  const host = request.headers.get("x-forwarded-host");
  const proto = request.headers.get("x-forwarded-proto");
  const port = request.headers.get("x-forwarded-port");
  const address = request.headers.get("x-forwarded-for");
  if (request.headers.has("forwarded") ||
      (host !== null && host.toLowerCase() !== request.headers.get("host")?.toLowerCase()) ||
      (proto !== null && proto !== authority.protocol.slice(0, -1)) ||
      (port !== null && port !== (authority.port || (authority.protocol === "https:" ? "443" : "80"))) ||
      (address !== null && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address))) {
    throw new PrivateAlphaHttpError(403, "Local request required.");
  }
}

// Checks the actual process listeners in addition to the request URL and Host.
export function localAuthority(request: Request) {
  const authority = assertPrivateAlphaLoopbackRequest(request);
  checkForwarding(request, authority);
  return authority;
}
export function assertStatusRequest(request: Request, mutation = false) {
  const authority = assertPrivateAlphaLoopbackRequest(request, mutation);
  if (new URL(request.url).search) throw new PrivateAlphaHttpError(400, "Unexpected query.");

  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if ((site === null && origin === null) || (site !== null && site !== "same-origin") ||
      (origin !== null && origin !== authority.origin)) {
    throw new PrivateAlphaHttpError(403, "Same-origin status request required.");
  }
  checkForwarding(request, authority);
  return authority;
}

export function result(body: unknown, status = 200) { return Response.json(body, { status, headers: privateHeaders }); }
export function requestFailure(error: unknown) {
  if (error instanceof PrivateAlphaHttpError) {
    return result({ error: { code: "request_rejected", message: "Open the account manager locally to view status." } }, error.status);
  }
  return statusUnavailable();
}
export function statusUnavailable() {
  return result({ error: { code: "unavailable", message: "Local account status is unavailable." } }, 503);
}
export function methodDenied(allow: string) {
  return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: allow } });
}
export const readOnlyEndpoint = () => methodDenied("GET");
export const postOnlyEndpoint = () => methodDenied("POST");
export const getPostEndpoint = () => methodDenied("GET, POST");
