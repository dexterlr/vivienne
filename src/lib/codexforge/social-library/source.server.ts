import "server-only";
import { getSocialPreview, type SocialPreview } from "../social-previews/previews.server";
import { getProduction, ProductionError } from "../social-studio/productions.server";
import type { ProductionView } from "../social-studio/production-types";
import type { DesignHistoryEntry, DesignPreview } from "../social-studio/design-gates.server";
import { LibraryError } from "./errors";
import type { LibraryEvidence, LibraryKind, LibrarySettings } from "./types";

function matchesPreview(event: DesignHistoryEntry | undefined, preview: DesignPreview) {
  return event?.stage === preview.stage && event.designRevision === preview.designRevision &&
    event.previewId === preview.id && event.previewSha256 === preview.sha256;
}

function captureReview(production: ProductionView, kind: LibraryKind): Pick<LibraryEvidence, "approval" | "preview" | "thumbnailHref"> {
  const gate = production.design.stages[kind];
  const saved = gate.preview;
  // A change request advances the gate and keeps the rejected image for the Studio review history.
  if (gate.decision === "changes_requested" || (!saved && gate.decision === null)) {
    return { approval: "draft", preview: null, thumbnailHref: null };
  }
  if (!saved) throw new LibraryError("unavailable");

  const history = production.design.history.filter(entry => entry.stage === kind);
  const last = history.at(-1);
  const approved = gate.decision === "approved";
  if (!last || last.action !== (approved ? "approved" : "preview_attached") ||
      last.productionRevision > production.revision || !matchesPreview(last, saved)) {
    throw new LibraryError("unavailable");
  }
  if (approved) {
    const attached = history.at(-2);
    if (attached?.action !== "preview_attached" || attached.productionRevision >= last.productionRevision ||
        !matchesPreview(attached, saved)) throw new LibraryError("unavailable");
  }

  let media: SocialPreview | null;
  try { media = getSocialPreview(production.id, kind, saved.id); }
  catch { throw new LibraryError("unavailable"); }
  const href = `/api/codexforge/social-previews/${production.id}/${kind}/${saved.id}`;
  if (!media || media.productionId !== saved.productionId || media.stage !== saved.stage ||
      media.designRevision !== gate.designRevision || media.designRevision !== saved.designRevision ||
      media.id !== saved.id || media.sha256 !== saved.sha256 || media.byteLength !== saved.byteLength ||
      media.kind !== saved.kind || media.mimeType !== saved.mimeType || href !== saved.href) {
    throw new LibraryError("unavailable");
  }
  return { approval: approved ? "approved" : "draft", preview: { ...media, href }, thumbnailHref: media.kind === "image" ? href : null };
}

export function captureLibrarySource(productionId: string, expectedRevision: number, kind: LibraryKind): LibrarySettings & LibraryEvidence {
  if ((kind !== "character" && kind !== "scene") || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw new ProductionError("invalid_input");
  }
  const production = getProduction(productionId);
  if (production.revision !== expectedRevision) throw new ProductionError("conflict");
  const settings: LibrarySettings = kind === "character"
    ? { kind, settings: production.brief.character }
    : { kind, settings: production.brief.scene };
  const source = {
    productionId: production.id,
    productionRevision: production.revision,
    projectId: production.source.projectId ?? null,
    assetId: (kind === "character" ? production.source.characterId : production.source.sceneId) ?? null,
    designRevision: production.design.stages[kind].designRevision,
  };
  const review = captureReview(production, kind);
  // Verification reads the immutable media separately. Recheck the source even if another process writes mid-read.
  if (getProduction(productionId).revision !== expectedRevision) throw new ProductionError("conflict");
  return { ...settings, source, ...review };
}
