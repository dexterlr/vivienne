import { bankLibraryVersion, listLibraryVersions } from "@/lib/codexforge/social-library/library.server";
import { libraryFailure, presentLibraryVersion } from "@/lib/codexforge/social-library/http.server";
import { checkRead, requestBody, response } from "@/lib/codexforge/social-studio/http.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    checkRead(request);
    return response({ versions: listLibraryVersions().map(presentLibraryVersion) });
  } catch (e) { return libraryFailure(e); }
}

export async function POST(request: Request) {
  try {
    return response({ version: presentLibraryVersion(bankLibraryVersion(await requestBody(request))) });
  } catch (e) { return libraryFailure(e); }
}
