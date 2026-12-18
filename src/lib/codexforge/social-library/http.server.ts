import "server-only";
import { clipHeaders } from "../social-clips/http.server";
import { failure } from "../social-studio/http.server";
import { LibraryError } from "./errors";
import { hasSourceBundle } from "./source-bundles.server";
import type { LibraryVersion } from "./types";

export function presentLibraryVersion(version: LibraryVersion): LibraryVersion {
  try {
    if (hasSourceBundle(version.assetId, version.version)) {
      return { ...version, sourceBundleHref: `/api/codexforge/social-library/${version.assetId}/${version.version}/source` };
    }
  } catch {
    // A damaged optional archive must not hide the stored settings or turn a committed save into a failed request.
  }
  return version;
}

export function libraryFailure(error: unknown) {
  if (!(error instanceof LibraryError)) return failure(error);
  return Response.json({ ok: false, error: { code: error.code, message: error.message } },
    { status: error.status, headers: clipHeaders });
}
