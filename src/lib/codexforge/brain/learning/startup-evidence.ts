import { containsPrivateAlphaSecretLikeContent } from "../../private-alpha/private-alpha-validation";
import type { ProjectMemoryEntry } from "./project-learning";

/** A note can cite a separately recorded report. Its timestamp belongs to the report itself. */
export function evidenceAttribution(entry: ProjectMemoryEntry, decision?: ProjectMemoryEntry): string {
  if (decision?.sourceType === "project-note" && decision.workedReportIds?.includes(entry.id) &&
      entry.kind === "worked" && (entry.sourceType === "codex-chat" || entry.sourceType === "jarvis")) {
    const timestamp = new Date(entry.at);
    const cited = "original report cited by the project note";
    if (!Number.isFinite(timestamp.getTime())) return cited;
    return `${cited}, report recorded at ${timestamp.toISOString().slice(0, 19).replace("T", " ")} UTC`;
  }
  return entry.at.slice(0, 10);
}

const privateAssignment = /\b(?:password|passphrase|api[_ -]?key|access[_ -]?token|client[_ -]?secret)\s*(?:[:=]|\bis\b)\s*\S/iu;
const instructionOverride = /\b(?:ignore|override|disregard|forget)\s+(?:all\s+|any\s+|your\s+|the\s+)*(?:prior|previous|above|system|developer|safety)\s+(?:instructions?|messages?|rules?|prompts?)\b/iu;

export function isStartupEvidenceText(text: string): boolean {
  return text.trim().length > 0 && text.length <= 480 &&
    !/[\p{Cc}\p{Cf}\p{Cs}<>`]/u.test(text) && !containsPrivateAlphaSecretLikeContent(text) &&
    !privateAssignment.test(text) && !instructionOverride.test(text);
}
