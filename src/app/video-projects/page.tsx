import type { Metadata } from "next";
import { headers } from "next/headers";
import { buildCodexForgeWorkspaceSummary, resolveCodexForgeFilesRoot } from "@/lib/codexforge/files/server/project-files";
import { assertPrivateAlphaLoopbackRequest } from "@/lib/codexforge/private-alpha/private-alpha-http.server";
import VideoProjectsPageClient from "./page-client";

export const metadata: Metadata = {
  title: "Projects",
  description: "Use the same local project folder in Codex and find its saved evidence in Brain.",
};

async function configuredFolderForLocalRequest(): Promise<string | null> {
  const incoming = await headers();
  const host = incoming.get("host");
  const forwardedHost = incoming.get("x-forwarded-host");
  if (!host || (forwardedHost !== null && forwardedHost !== host)) return null;

  try {
    assertPrivateAlphaLoopbackRequest(new Request(`http://${host}/video-projects`, { headers: { host } }));
  } catch {
    return null;
  }

  return resolveCodexForgeFilesRoot();
}

export default async function VideoProjectsPage() {
  const projectFolder = await configuredFolderForLocalRequest();
  const workspace = projectFolder ? await buildCodexForgeWorkspaceSummary() : null;
  return (
    <VideoProjectsPageClient
      workspace={workspace}
      projectFolder={projectFolder}
    />
  );
}
