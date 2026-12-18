import type { Metadata } from "next";
import { Suspense } from "react";
import { HomeTodayPanel } from "@/lib/codexforge/normal-product/components/HomeTodayPanel";
import { HomeSavedClips } from "@/lib/codexforge/normal-product/components/HomeSavedClips";
import { HomeResumePanel } from "@/lib/codexforge/normal-product/components/HomeResumePanel";
import { buildCodexForgeWorkspaceSummary } from "@/lib/codexforge/files/server/project-files";
import { loadHomeResumeWork } from "@/lib/codexforge/normal-product/home-resume.server";
import { buildHomeToday, rankedHomeSuggestions } from "@/lib/codexforge/normal-product/home-today";
import { projectCreatorCatalogue } from "@/lib/codexforge/creator/creator-persistence.server";
import { getCreatorRuntimePersistence } from "@/lib/codexforge/creator/creator-runtime.server";
import { director } from "@/lib/codexforge/creative-director/store.server";
import { readStudioAvailability } from "@/lib/codexforge/normal-product/studio-availability.server";
import { listSocialClips } from "@/lib/codexforge/social-clips/social-clips.server";
import { listProductions } from "@/lib/codexforge/social-studio/productions.server";
import OperatorHomeContent from "./page-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Home",
  description: "Start a new Vivienne chat or reopen recent chats, pending reviews, and saved checks.",
};

export default async function OperatorHomePage({ searchParams }: { searchParams: Promise<{ studio?: string | string[] }> }) {
  const [workspace, studio] = await Promise.all([
    Promise.resolve({ root: "Local edition", fileCount: 0, selectedFile: null, countIsPartial: false }),
    searchParams.then(({ studio }) => readStudioAvailability(studio === "check")),
  ]);
  return <OperatorHomeContent workspace={workspace} studio={studio}
    resume={{attentionItems:null,recentChats:null,pendingReviews:null,savedChecks:null}}
    workPanels={<Suspense fallback={<p role="status" id="resume-work">Opening recent work and checking what needs your attention…</p>}>
      <CurrentWork />
    </Suspense>} />;
}

async function CurrentWork() {
  // Flush the interactive shell before opening the native chat catalogue.
  await new Promise<void>(resolve => setImmediate(resolve));
  const [work, websites, directorPlans] = await Promise.all([
    loadHomeResumeWork(),
    readHomeWebsites(),
    director({ action: "list" }).then(reply => reply.list ?? null).catch(() => null),
  ]);
  const { noteTasks, approvals, ...resume } = work;
  const items = buildHomeToday(noteTasks, readHomeProductions(), websites, new Date(), directorPlans);
  const today = { ...items, approvals, suggestions: rankedHomeSuggestions(items, resume.attentionItems) };
  return <>
    <HomeTodayPanel today={today} attention={resume.attentionItems} />
    <HomeSavedClips clips={readHomeClips()} />
    <HomeResumePanel work={resume} />
  </>;
}

async function readHomeWebsites() {
  try {
    return await projectCreatorCatalogue(getCreatorRuntimePersistence(), ({ identity, status, updatedAt }) => [
      { id: identity.projectId, title: identity.projectTitle, status, updatedAt },
    ]);
  } catch {
    return null;
  }
}

function readHomeProductions() {
  try {
    return listProductions().productions;
  } catch {
    return null;
  }
}

function readHomeClips() {
  try {
    return listSocialClips().map(({ id, title, projectId, renderId }) => ({ id, title, projectId, renderId }));
  } catch {
    return null;
  }
}
