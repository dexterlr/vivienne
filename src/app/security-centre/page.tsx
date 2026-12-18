import type { Metadata } from "next";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import { SecurityCentre } from "./SecurityCentre";

export const metadata: Metadata = {
  title: "Security Centre",
  description: "Review saved connections, AI sharing permissions and unusual activity on this PC.",
};

export default function SecurityCentrePage() {
  return <CodexForgeAppShell activePath="/security-centre" workspaceLabel="Security Centre" workspaceDescription=""
    focusMode pageChrome="minimal" contentMaxWidth="wide" showRightRail={false}>
    <SecurityCentre />
  </CodexForgeAppShell>;
}
