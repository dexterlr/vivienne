import type { SocialBrief, SocialPlatform } from "./social-studio";
import type { StudioClipBinding, StudioClipOption } from "./clip-binding.server";
import type { DesignStage, DesignReview } from "./design-gates.server";
import type { LibraryKind, LibraryPin } from "../social-library/types";

export type LibraryOrigin = LibraryPin & {
  status: "pinned" | "forked"; appliedRevision: number; appliedAt: string; forkedAtRevision: number | null;
};
export type LibraryOrigins = Record<LibraryKind, LibraryOrigin | null>;

export type ProductionStatus = "planned" | "in_production" | "ready_to_review" | "scheduled_locally" | "manually_posted";
export type SourceIdentity = Pick<StudioClipBinding, "projectId" | "characterId" | "sceneId">;
export type ProductionHandoff = {
  version: 1; productionId: string; briefRevision: number; brief: SocialBrief; digest: string; createdAt: string;
  target: "local_unreal_studio"; studioHref: string; visualGoal: "original_photorealistic_character";
  expectedExport: SourceIdentity & { renderId: string }; steps: string[];
  approvals: { stage: DesignStage; designRevision: number; previewId: string; sha256: string }[];
};
export type PreviewHandoff = { version: 1; target: "local_unreal_studio"; purpose: "preview_only"; stage: DesignStage;
  designRevision: number; briefRevision: number; productionId: string; brief: SocialBrief; source: SourceIdentity; studioHref: string };
export type LocalSchedule = { plannedAt: string; platform: SocialPlatform; draftRevision: number; clipId: string };
export type ManualPost = { publicUrl: string; recordedAt: string; platform: SocialPlatform; copy: string; draftRevision: number; clipId: string };
export type ProductionRecord = {
  id: string; revision: number; createdAt: string; updatedAt: string; status: ProductionStatus;
  brief: SocialBrief; source: SourceIdentity; handoff: ProductionHandoff | null; clip: StudioClipBinding | null;
  clipOrigin: "existing_export" | "handoff_export" | null; schedule: LocalSchedule | null; posted: ManualPost | null;
  referenceClip: StudioClipBinding | null; design: DesignReview; previewHandoff: PreviewHandoff | null;
  libraryOrigins: LibraryOrigins;
};
export type ProductionView = ProductionRecord & {
  recordedStatus: ProductionStatus; linkedDraft: { text: string; revision: number } | null;
  draftHref: string | null; clipAvailability: "available" | "unavailable" | "not_linked"; scheduleNeedsReview: boolean;
  nextStage: DesignStage | null; openStages: DesignStage[];
  /** Exact settings still in use; locally edited copies retain ancestry in libraryOrigins. */
  libraryRefs: Record<LibraryKind, LibraryPin | null>;
};
export type ProductionSummary = Pick<ProductionView, "id" | "revision" | "status" | "updatedAt" | "clipAvailability" | "scheduleNeedsReview"> &
  { title: string; characterName: string; clipId: string | null; referenceClipId: string | null; plannedAt: string | null; platform: SocialPlatform };
export type SocialStudioCollection = { productions: ProductionSummary[]; clips: StudioClipOption[] };
export type CreateProduction = { requestKey: string; brief: SocialBrief } &
  ({clip?: never; expectedDraftRevision?: never} | {clip: StudioClipBinding; expectedDraftRevision: number});
export type EditProduction = { expectedRevision: number; brief: SocialBrief };
export type ProductionAction =
  | { action: "handoff" | "start_design" | "unschedule"; expectedRevision: number }
  | { action: "preview_handoff"; expectedRevision: number; stage?: DesignStage }
  | { action: "use_library_asset"; expectedRevision: number; stage: LibraryKind; assetId: string; version: number }
  | { action: "attach_preview"; expectedRevision: number; stage: DesignStage; previewId: string }
  | { action: "approve_preview" | "request_changes"; expectedRevision: number; stage: DesignStage; previewId: string; reason: string }
  | { action: "link_clip"; expectedRevision: number; clip: StudioClipBinding; expectedDraftRevision: number }
  | { action: "schedule"; expectedRevision: number; expectedDraftRevision: number }
  | { action: "record_posted"; expectedRevision: number; expectedDraftRevision: number; publicUrl: string };
