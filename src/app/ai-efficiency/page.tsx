import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import EfficiencyPanel from "./EfficiencyPanel";
import s from "./efficiency.module.css";

export const metadata = { title: "AI efficiency" };

export default function EfficiencyPage() {
  return <CodexForgeAppShell activePath="/ai-efficiency" workspaceLabel="AI efficiency" workspaceDescription=""
    focusMode pageChrome="minimal" contentMaxWidth="wide" showRightRail={false}>
    <main className={s.page}><EfficiencyPanel /></main>
  </CodexForgeAppShell>;
}
