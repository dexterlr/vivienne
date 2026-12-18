import { PrivateAlphaHttpError } from "@/lib/codexforge/private-alpha/private-alpha-http.server";
import { readSecurityReport } from "@/lib/codexforge/security-centre/report.server";
import { assertStatusRequest, result } from "../social-accounts/http.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    assertStatusRequest(request);
    return result(await readSecurityReport());
  } catch (error) {
    return result({ error: "Open Security Centre on this PC and try again." },
      error instanceof PrivateAlphaHttpError ? error.status : 503);
  }
}

export {
  readOnlyEndpoint as POST, readOnlyEndpoint as HEAD, readOnlyEndpoint as PUT,
  readOnlyEndpoint as PATCH, readOnlyEndpoint as DELETE, readOnlyEndpoint as OPTIONS,
} from "../social-accounts/http.server";
