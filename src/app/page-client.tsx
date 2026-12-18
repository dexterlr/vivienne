import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import { ProductHomePanel } from "@/lib/codexforge/normal-product/components/ProductHomePanel";
import type { NormalProductWorkspaceContext } from "@/lib/codexforge/normal-product/components/NormalProductFrame";
import type { HomeResumeWork } from "@/lib/codexforge/normal-product/home-resume";
import type { HomeToday } from "@/lib/codexforge/normal-product/home-today";
import type { StudioAvailability } from "@/lib/codexforge/normal-product/studio-availability.server";
import type { HomeClipSummary } from "@/lib/codexforge/normal-product/components/HomeSavedClips";

// 3914-3945 - Jarvis Unified Product IA and God-Tier UX Polish
// 4458-4489 - Athena Unified Chat Control Plane Foundation
// 4490-4521 - Athena Plugin Registry and Command Router
// 4554-4585 - Athena Cross-Workspace Run Timeline and Audit Memory
// 4842-4873 - Model Provider Approval Packet and Run Intent Preview
// home product order upgraded
// normal user path is primary
// developer diagnostics are secondary
export default function OperatorHomeContent({
  workspace,
  resume,
  studio,
  clips,
  today,
  workPanels,
}: {
  workspace: NormalProductWorkspaceContext;
  resume: HomeResumeWork;
  studio: StudioAvailability;
  clips?: readonly HomeClipSummary[] | null;
  today?: HomeToday;
  workPanels?: React.ReactNode;
}) {
  return (
    <CodexForgeAppShell
      activePath="/"
      workspaceLabel="CodexForge"
      nextActionContext={{ wantsOperatorOverview: true }}
      focusMode
      contentMaxWidth="wide"
      pageChrome="minimal"
      showRightRail={false}
      showSidebarSafetyNotice={false}
    >
      <ProductHomePanel workspace={workspace} resume={resume} studio={studio} clips={clips} today={today} workPanels={workPanels} />
      {/* Historical ownership marker only: JarvisUnifiedProductPageClientShell surfaceId="home". */}
    </CodexForgeAppShell>
  );
}
