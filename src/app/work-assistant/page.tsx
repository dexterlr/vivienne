import { LocalAnchor } from "@/LocalLink";
import type { Metadata } from "next";
import Link from "@/LocalLink";
import { CodexForgeCommandPalette } from "@/lib/codexforge/command-palette/components/CodexForgeCommandPalette";
import { WorkAssistant } from "./WorkAssistant";
import styles from "./WorkAssistant.module.css";

export const metadata: Metadata = {
  title: "Work Assistant",
  description: "Bring a question, task, or set of notes to Vivienne.",
};

export default async function WorkAssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ conversation?: string | string[]; email?: string | string[]; view?: string | string[] }>;
}) {
  const { conversation, email, view } = await searchParams;
  const conversationId = Array.isArray(conversation) ? conversation[0] : conversation;
  const emailView = email === "open" || email === "connected" || email === "failed" || email === "cancelled" ? email : undefined;
  return (
    <div className={styles.page}>
      <LocalAnchor href="#work-assistant-content" data-codexforge-skip-link>Skip to page content</LocalAnchor>
      <header className={styles.topbar}>
        <nav aria-label="Workspace navigation" className={styles.nav}>
          <Link href="/" aria-label="Vivienne home" className={styles.brand}>
            <span aria-hidden="true" className={styles.brandMark}>V</span>
            Vivienne
          </Link>
          <span className={styles.activeNav} aria-current="page">Work Assistant</span>
          <Link href="/jarvis" className={styles.chatLink}>Vivienne chat</Link>
          <div className={styles.commandSearch}><CodexForgeCommandPalette searchLabel="Search Vivienne" /></div>
        </nav>
      </header>
      <main id="work-assistant-content" tabIndex={-1} className={styles.workspace}>
        <WorkAssistant conversationId={conversationId ?? null} emailView={emailView} openAgenda={view === "agenda"} />
      </main>
    </div>
  );
}
