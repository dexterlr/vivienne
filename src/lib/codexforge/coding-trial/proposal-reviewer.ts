import type { CodingTrial } from "./coding-trial";
import { TRIAL_FILE } from "./coding-trial";

export type ProposalReviewerResult = Readonly<{
  version: 1;
  kind: "deterministic-change-facts";
  proposalId: string;
  conversationId: string;
  reviewDigest: string;
  filePath: string;
  firstChangedLine: number;
  originalChangedLines: number;
  proposedChangedLines: number;
  beforeBytes: number;
  afterBytes: number;
  whitespaceOnly: boolean;
  lineEndingsChanged: boolean;
  finalNewlineChanged: boolean;
}>;

// Keep terminators on their lines: EOF/newline-only edits affect the last real
// line, not a fictitious empty line after it. Counts describe a span, not a diff score.
const linesOf = (text: string) => text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/gu) ?? [];
const endingStyles = (text: string) => [...new Set(text.match(/\r\n|\r|\n/gu) ?? [])].sort().join("|");
const hasFinalNewline = (text: string) => text.endsWith("\r") || text.endsWith("\n");

export function compareSavedProposal(trial: CodingTrial): ProposalReviewerResult {
  const original = linesOf(trial.before), proposed = linesOf(trial.after);
  let start = 0, oldEnd = original.length, newEnd = proposed.length;
  while (start < oldEnd && start < newEnd && original[start] === proposed[start]) start++;
  while (start < oldEnd && start < newEnd && original[oldEnd - 1] === proposed[newEnd - 1]) {
    oldEnd--; newEnd--;
  }
  return {
    version: 1, kind: "deterministic-change-facts",
    proposalId: trial.id, conversationId: trial.conversationId, reviewDigest: trial.reviewDigest,
    filePath: trial.version === 2 ? trial.selection.path : TRIAL_FILE,
    firstChangedLine: start + 1, originalChangedLines: oldEnd - start, proposedChangedLines: newEnd - start,
    beforeBytes: Buffer.byteLength(trial.before), afterBytes: Buffer.byteLength(trial.after),
    whitespaceOnly: trial.before.replace(/\s/gu, "") === trial.after.replace(/\s/gu, ""),
    lineEndingsChanged: endingStyles(trial.before) !== endingStyles(trial.after),
    finalNewlineChanged: hasFinalNewline(trial.before) !== hasFinalNewline(trial.after),
  };
}
