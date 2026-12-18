import type { Metadata } from "next";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import { SocialWorkspace } from "./SocialWorkspace";
import { DirectorCopyEditor } from "./DirectorCopyEditor";
import { postSource } from "@/lib/codexforge/creative-director/social-copy";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Social Studio", description: "Plan characters, videos and posts in Vivienne." };

export default async function SocialStudioPage({ searchParams }: {
  searchParams: Promise<{ production?: string; new?: string; clip?: string; library?: string; asset?: string; version?: string;
    plan?:string;revision?:string;row?:string }>;
}) {
  const query = await searchParams;
  const fromPlan = query.plan!==undefined || query.row!==undefined || query.revision!==undefined;
  const source = fromPlan ? postSource(query) : null;
  const section = query.new === "character" || query.new === "video" || query.new === "post" ? query.new : null;
  const production = typeof query.production === "string" ? query.production : undefined;
  const clip = typeof query.clip === "string" ? query.clip : undefined;
  const library = query.library === "character" || query.library === "scene" ? query.library : undefined;
  const asset = typeof query.asset === "string" ? query.asset : undefined;
  const version = typeof query.version === "string" && /^[1-9]\d*$/.test(query.version) ? Number(query.version) : undefined;
  return (
    <CodexForgeAppShell activePath="/social-studio" workspaceLabel="Social Studio" workspaceDescription="" focusMode
      contentMaxWidth="wide" pageChrome="minimal" showRightRail={false} showSidebarSafetyNotice={false}>
      {fromPlan ? <DirectorCopyEditor key={JSON.stringify(source)} source={source}/> :
        <SocialWorkspace key={JSON.stringify([production,section,clip,library,asset,version])} productionId={production} firstSection={section}
          clipId={clip} libraryKind={library} asset={asset} version={version} />}
    </CodexForgeAppShell>
  );
}
