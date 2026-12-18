import type { Metadata } from "next";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import { SocialManager } from "./SocialManager";

export const metadata: Metadata = {
  title: "Social Media Manager",
  description: "Prepare posts, review the exact copy and see what worked on each platform.",
};

export default function SocialManagerPage() {
  return <CodexForgeAppShell activePath="/social-studio/manage" workspaceLabel="Social Media Manager"
    workspaceDescription="" focusMode pageChrome="minimal" contentMaxWidth="wide" showRightRail={false}>
    <SocialManager />
  </CodexForgeAppShell>;
}
