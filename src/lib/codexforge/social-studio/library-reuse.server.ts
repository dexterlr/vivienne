import "server-only";
import { LibraryError } from "../social-library/errors";
import type { LibraryKind, LibraryPin, LibrarySettings, LibraryVersion } from "../social-library/types";
import { createBlankSocialBrief, parseSocialBrief } from "./social-studio";

export type PinnedLibrarySettings = LibraryPin & LibrarySettings;
const validId = (v: unknown): v is string => typeof v === "string" && v.length === 64 && /^[a-f0-9]{64}$/u.test(v);

/** Copy only the requested version's brief settings. Review decisions and media stay with their source. */
export function readPinnedSettings(stage: LibraryKind, assetId: string, version: number, targetProductionId: string): PinnedLibrarySettings {
  if ((stage !== "character" && stage !== "scene") || !validId(assetId) || !validId(targetProductionId) ||
      !Number.isSafeInteger(version) || version < 1) {
    throw new LibraryError("invalid_input");
  }
  let row: LibraryVersion | null;
  try {
    // The bank's source-capture path uses productions. Defer loading it until after Studio initialization;
    // the synchronous reader also allows reuse inside the existing production compare-and-swap flow.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getLibraryVersion } = require("../social-library/library.server") as typeof import("../social-library/library.server");
    row = getLibraryVersion(assetId, version);
  } catch {
    throw new LibraryError("unavailable");
  }
  if (row === null) throw new LibraryError("not_found");
  if (!row || row.assetId !== assetId || row.version !== version || !validId(row.source?.productionId) ||
      (row.kind !== "character" && row.kind !== "scene")) {
    throw new LibraryError("unavailable");
  }
  if (row.kind !== stage) throw new LibraryError("wrong_kind");
  if (row.source.productionId === targetProductionId) throw new LibraryError("same_production");
  try {
    const brief = parseSocialBrief({ ...createBlankSocialBrief(), [stage]: row.settings });
    return stage === "character" ? { assetId, version, kind: stage, settings: brief.character }
      : { assetId, version, kind: stage, settings: brief.scene };
  } catch {
    throw new LibraryError("unavailable");
  }
}
