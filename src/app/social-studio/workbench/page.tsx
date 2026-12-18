import type { Metadata } from "next";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import { Workbench } from "./Workbench";
import { latestBenchmark } from "./benchmark.server";

export const metadata: Metadata = { title: "Creative Studio" };

export default async function CreativeStudio({searchParams}: {searchParams: Promise<Record<string,string|string[]|undefined>>}) {
  const query = await searchParams;
  const clip = query.clip === undefined ? undefined : typeof query.clip === "string" ? query.clip : "";
  const draft = typeof query.draft === "string" && /^[0-9a-f]{64}$/.test(query.draft) ? query.draft : "";
  return <CodexForgeAppShell activePath="/social-studio" workspaceLabel="Creative Studio" workspaceDescription=""
    focusMode pageChrome="minimal" contentMaxWidth="wide" showRightRail={false} showSidebarSafetyNotice={false}>
    <Workbench initial={clip} draft={draft} benchmark={await latestBenchmark()}/>
  </CodexForgeAppShell>;
}
