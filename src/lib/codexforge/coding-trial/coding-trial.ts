export const TRIAL_FILE = "greeting.mjs";
export const TRIAL_CHECK = 'greet("Ada") returns "Hi, Ada!"';
export const TRIAL_ID = /^[a-f0-9]{24}$/;
export const SELECTED_FILE_MAX_BYTES = 32 * 1024;
export const SELECTED_EDIT_MAX_CHARS = 512;
export type SelectedFileEdit = { path: string; beforeText: string; afterText: string; sourceDigest: string };

const generated = new Set(["node_modules", "dist", "build", "out", "coverage"]);
export function selectedFileEligible(path: string): boolean {
  if (typeof path !== "string" || path.length > 480 || !/\.(?:txt|md|json|[mc]?js|jsx|tsx?)$/i.test(path)) return false;
  const segments = path.split("/");
  return segments.length <= 48 && segments.every(part =>
    /^[a-z0-9_-][a-z0-9._-]{0,127}$/i.test(part) && !part.endsWith(".") &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) && !generated.has(part.toLowerCase()));
}
export type TrialAction = "approve" | "apply" | "check";
export type TrialStage = "proposed" | "approved" | "applying" | "applied" | "checked";

interface TrialRecord {
  id: string;
  conversationId: string;
  before: string;
  after: string;
  reviewDigest: string;
  stage: TrialStage;
  approvedAt: string | null;
  appliedAt: string | null;
  result: {
    passed: boolean;
    ran: boolean;
    output: string;
    exitCode: number | null;
    sourceDigest: string;
    checkedAt: string;
  } | null;
}

export type CodingTrial = TrialRecord & ({ version: 1 } | { version: 2; selection: SelectedFileEdit });

export type CodingTrialView = CodingTrial & {
  filePath: string;
  checkLabel: string;
  kind: "greeting" | "project-file";
  fileState: "original" | "proposed" | "changed" | "unavailable";
};
