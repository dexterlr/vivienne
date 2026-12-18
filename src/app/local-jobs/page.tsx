import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import LocalJobs from "./LocalJobs";

export const metadata = { title: "Local jobs" };

export default function LocalJobsPage() {
  return (
    <CodexForgeAppShell activePath="/local-jobs" workspaceLabel="Local jobs" workspaceDescription=""
      focusMode pageChrome="minimal" contentMaxWidth="wide" showRightRail={false}>
      <LocalJobs />
    </CodexForgeAppShell>
  );
}
