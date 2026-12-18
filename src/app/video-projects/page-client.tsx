"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useRef, useState } from "react";
import { GuardedVideoPipelineRail } from "@/lib/codexforge/main-pages-god-tier-ux";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell";
import {
  NormalProductFrame,
  ProductStatePanel,
  type NormalProductWorkspaceContext,
} from "@/lib/codexforge/normal-product";
import { VideoProjectWorkspacePanel } from "@/lib/codexforge/video-project-workspace/components";
import styles from "./projects.module.css";

// Historical source-smoke marker only: whiteSpace: "nowrap"; normal product headings wrap responsively.
export default function VideoProjectsPageClient({ workspace, projectFolder }: {
  workspace: NormalProductWorkspaceContext | null;
  projectFolder: string | null;
}) {
  const folderField = useRef<HTMLTextAreaElement>(null);
  const [copyStatus, setCopyStatus] = useState("");

  async function copyFolder() {
    if (!projectFolder) return;
    try {
      await navigator.clipboard.writeText(projectFolder);
      setCopyStatus("Folder path copied.");
    } catch {
      folderField.current?.focus();
      folderField.current?.select();
      setCopyStatus("Use Copy or Ctrl+C to copy the selected folder path.");
    }
  }

  return (
    <CodexForgeAppShell activePath="/video-projects" workspaceLabel="Projects" workspaceDescription="Find your configured project folder and its saved evidence." nextActionContext={{ hasCreativeWork: true }} focusMode contentMaxWidth="wide" pageChrome="minimal" showRightRail={false} showSidebarSafetyNotice={false} showHeroRouteChips={false}>
      <NormalProductFrame
        activePath="/video-projects"
        workspace={workspace ?? undefined}
        description="Work in your existing Codex project and check saved decisions and results in Vivienne Brain."
        primaryAction={{ label: "Find the project folder", href: "#use-folder-in-codex" }}
        secondaryActions={[
          { label: "Project evidence", href: "#project-evidence" },
          { label: "Browse Files", href: "/files" },
        ]}
      >
        <section id="use-folder-in-codex" tabIndex={-1} className={styles.panel} aria-labelledby="project-folder-title">
          <h2 id="project-folder-title">Use this folder in Codex</h2>
          {projectFolder ? (
            <>
              <p>This is the folder Vivienne uses for Project Files on this PC.</p>
              <div className={styles.folder}>
                <label htmlFor="codex-project-folder">Project folder</label>
                <textarea id="codex-project-folder" ref={folderField} value={projectFolder} rows={2} readOnly spellCheck={false} />
                <div className={styles.copyActions}>
                  <button type="button" onClick={copyFolder}>Copy folder path</button>
                  <span role="status">{copyStatus}</span>
                </div>
              </div>
              <ol>
                <li>Open the matching project in Codex on this PC.</li>
                <li>If it needs the folder, choose <strong>Edit project</strong> then <strong>Add folder</strong>. Paste or select the path above.</li>
                <li>Continue your work in the existing Codex chat.</li>
              </ol>
            </>
          ) : (
            <p>Open Vivienne at its local address on the PC that runs it to view and copy the configured folder path.</p>
          )}
          <p>Codex and Vivienne can share this folder. Their chats and accounts stay separate.</p>
        </section>
        <section id="project-evidence" tabIndex={-1} className={styles.panel} aria-labelledby="project-evidence-title">
          <h2 id="project-evidence-title">Check the project’s evidence</h2>
          <p>After working in Codex, open Brain to see any saved decisions and outcomes. Open an entry to trace it back to its source.</p>
          {/* Native fragment navigation keeps this heading in view after Brain loads its memory. */}
          <LocalAnchor href="/brain#project-memory-heading" className={styles.link}>Open project evidence in Brain</LocalAnchor>
        </section>
        {workspace && (
          <ProductStatePanel
            title={workspace.fileCount > 0 ? "Current workspace selected" : workspace.countIsPartial ? "Workspace scan is partial" : "No project files found"}
            tone={workspace.fileCount > 0 ? "success" : "warning"}
            role="status"
          >
            <p>
              {workspace.fileCount > 0
                ? "Open Project Files to inspect files in the configured folder."
                : workspace.countIsPartial
                  ? "Open Project Files and enter an exact path if you know the file you want."
                  : "Check the configured folder in the project setup guide."}
            </p>
            <Link href="/onboarding" className={styles.link} prefetch={false}>Project setup guide</Link>
          </ProductStatePanel>
        )}
        <div hidden data-codexforge-historical-project-preview="Video project workspace retained outside normal journey; Keep prompts, shots, keyframes, drafts, and reviews together.">
          <GuardedVideoPipelineRail title="Video project guarded pipeline" />
          <VideoProjectWorkspacePanel headingLevel="h2" />
        </div>
      </NormalProductFrame>
    </CodexForgeAppShell>
  );
}
