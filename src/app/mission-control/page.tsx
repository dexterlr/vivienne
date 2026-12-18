import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import MissionControl from "./MissionControl";

export const metadata = { title:"Mission Control" };
export default function MissionControlPage(){
  return <CodexForgeAppShell activePath="/mission-control" workspaceLabel="Mission Control" workspaceDescription=""
    focusMode pageChrome="minimal" contentMaxWidth="wide" showRightRail={false}>
    <MissionControl />
  </CodexForgeAppShell>;
}
