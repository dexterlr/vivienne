import type { Metadata } from "next";
import { buildCodexForgeWorkspaceSummary } from "@/lib/codexforge/files/server/project-files";
import ValidationPageClient from "./page-client";
import { codingTrialPage, type TrialSearchParams } from "@/lib/codexforge/coding-trial/CodingTrialPage";
import { loadHomeResumeWork } from "@/lib/codexforge/normal-product/home-resume.server";

export const metadata: Metadata = {
  title: "Validation",
  description: "Run the fixed check for an applied Vivienne file change, review its output, or prepare a workspace validation checklist.",
};

export default async function ValidationPage({ searchParams }: { searchParams: Promise<TrialSearchParams> }) {
  const trial = codingTrialPage(await searchParams, "validation");
  if (trial) return trial;
  const [workspace, { pendingReviews, savedChecks }] = await Promise.all([
    buildCodexForgeWorkspaceSummary(),
    loadHomeResumeWork("validation"),
  ]);
  return (
    <ValidationPageClient
      workspace={{ root: workspace.root, fileCount: workspace.fileCount, countIsPartial: workspace.countIsPartial }}
      readyToCheck={pendingReviews}
      savedChecks={savedChecks}
    />
  );
}
