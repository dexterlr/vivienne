import { LibraryError } from "@/lib/codexforge/social-library/errors";
import { getLibraryVersion } from "@/lib/codexforge/social-library/library.server";
import { libraryFailure, presentLibraryVersion } from "@/lib/codexforge/social-library/http.server";
import { checkRead, response } from "@/lib/codexforge/social-studio/http.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ assetId: string; version: string }> };

export async function GET(request: Request, context: Context) {
  try {
    checkRead(request);
    const { assetId, version } = await context.params;
    if (!/^[1-9]\d*$/u.test(version)) throw new LibraryError("invalid_input");
    const saved = getLibraryVersion(assetId, Number(version));
    if (!saved) throw new LibraryError("not_found");
    return response({ version: presentLibraryVersion(saved) });
  } catch (e) { return libraryFailure(e); }
}
