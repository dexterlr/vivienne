import type { ProjectMemoryEntry } from "./project-learning";

export type ReportCopyInfo = {
  reportId: string; copyId: string; savedAt: string; reportAt: string; excerpt: string;
};
export type ReportCopy = ReportCopyInfo & { message: string };

export function canKeepReport(entry: ProjectMemoryEntry) {
  return entry.kind !== "decision" && (entry.sourceType === "jarvis" ||
    (entry.sourceType === "codex-chat" && ["Assistant report", "User message", "Chat retelling"].includes(entry.sourceLabel)));
}
