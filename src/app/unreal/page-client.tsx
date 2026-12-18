"use client";

import { LocalAnchor } from "@/LocalLink";
import { UnrealAdapterPreviewPanel } from "@/lib/codexforge/unreal-adapter-preview/components/UnrealAdapterPreviewPanel";
import type { UnrealAdapterPreviewModel } from "@/lib/codexforge/unreal-adapter-preview";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell";
import { CreativeControlPanel } from "./creative-control-panel";
import { CreativeDirectorPanel } from "./creative-director-panel";

type Props = {
  initialData: UnrealAdapterPreviewModel;
};

export default function UnrealPageClient({ initialData }: Props) {
  return (
    <CodexForgeAppShell activePath="/unreal" workspaceLabel="Unreal cinematic" nextActionContext={{ hasCreativeWork: true }} focusMode contentMaxWidth="wide" pageChrome="minimal" showRightRail={false} showSidebarBadges={false} showSidebarSafetyNotice={false} showHeroRouteChips={false}>
      <span hidden data-codexforge-unreal-friendly-copy="Unreal cinematic Review Unreal plan Preview only" />
      <nav aria-label="Creative Studio workspaces"><LocalAnchor href="#creative-director">Plan a production</LocalAnchor> · <LocalAnchor href="/social-studio/workbench">Review &amp; edit videos</LocalAnchor> · <LocalAnchor href="/social-studio/manage">Post drafts</LocalAnchor> · <LocalAnchor href="#director-local-tools">Review local tool actions</LocalAnchor></nav>
      <div id="director-local-tools"><CreativeControlPanel /></div>
      <CreativeDirectorPanel />
      <details><summary>Example cinematic plan (preview only)</summary>
        <UnrealAdapterPreviewPanel model={initialData} />
      </details>
    </CodexForgeAppShell>
  );
}
