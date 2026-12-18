import type { SocialBrief } from "../social-studio/social-studio";
import type { SocialPreview } from "../social-previews/previews.server";

export type LibraryKind = "character" | "scene";
export type LibraryPin = { assetId: string; version: number };
export type LibrarySettings =
  | { kind: "character"; settings: SocialBrief["character"] }
  | { kind: "scene"; settings: SocialBrief["scene"] };

export type LibrarySource = {
  productionId: string;
  productionRevision: number;
  projectId: string | null;
  assetId: string | null;
  designRevision: number;
};
export type LibraryEvidence = {
  source: LibrarySource;
  approval: "draft" | "approved";
  preview: (SocialPreview & { href: string }) | null;
  thumbnailHref: string | null;
};
export type LibraryVersion = LibraryPin & LibrarySettings & LibraryEvidence & {
  name: string;
  savedAt: string;
  /** Returned by the library API when this exact version has an imported editable source bundle. */
  sourceBundleHref?: string;
};
export type BankVersionInput = {
  requestKey: string;
  productionId: string;
  expectedRevision: number;
  kind: LibraryKind;
  name: string;
} & ({ assetId?: never; expectedLatestVersion?: never } | { assetId: string; expectedLatestVersion: number });
