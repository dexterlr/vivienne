import "server-only";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { creatorNativeRootExists, openCreatorNativeRoot, type CreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { JarvisChatPolicyError } from "../jarvis-chat/jarvis-chat-policy";
import { readPrivateAlphaKillSwitchState } from "../private-alpha/private-alpha-kill-switch.server";
import { TRIAL_CHECK, TRIAL_FILE, TRIAL_ID, SELECTED_FILE_MAX_BYTES, type CodingTrial, type CodingTrialView, type SelectedFileEdit, type TrialAction, type TrialStage } from "./coding-trial";
import { checkSelectedSource, fileDigest, openTrialWorkspace, readSelectedFileForReview, replaceSelectedText, selectedCheckLabel, validateSelection } from "./selected-file.server";
import { compareSavedProposal } from "./proposal-reviewer";

export { readSelectedFileForReview };

const ROOT = [".codexforge", "coding-trials"];
const BEFORE = 'export function greet(name) {\n  return "Hello, " + name + "!";\n}\n';
const AFTER = 'export function greet(name) {\n  return "Hi, " + name + "!";\n}\n';
const GREETING_TEST = [
  'import { createHash } from "node:crypto";',
  'import { readFileSync } from "node:fs";',
  'const source = readFileSync(0);',
  'if (createHash("sha256").update(source).digest("hex") !== process.argv[1]) {',
  '  console.error("Revision check failed. The file changed after approval. Its code was not executed.");',
  '  process.exitCode = 1;',
  '} else {',
  '  const { greet } = await import("data:text/javascript;base64," + source.toString("base64"));',
  '  const actual = greet("Ada");',
  '  console.log(actual);',
  '  if (actual !== "Hi, Ada!") process.exitCode = 1;',
  '}',
].join("\n");
const RECORD_BYTES = 8 * SELECTED_FILE_MAX_BYTES;
const missing = () => new JarvisChatPolicyError(404, "trial_missing", "This coding proposal could not be found in this conversation.");
const conflict = (message: string) => new JarvisChatPolicyError(409, "trial_conflict", message);
const serialize = (value: CodingTrial) => Buffer.from(JSON.stringify(value));
const tempName = () => "trial-" + randomUUID() + ".tmp";

function reviewDigest(id: string, conversationId: string, before: string, after: string) {
  return fileDigest(JSON.stringify([1, id, conversationId, TRIAL_FILE, before, after, TRIAL_CHECK]));
}

function selectedDigest(id: string, owner: string, edit: SelectedFileEdit, before: string, after: string) {
  return fileDigest(JSON.stringify([2, id, owner, edit.path, edit.sourceDigest, edit.beforeText, edit.afterText,
    before, after, selectedCheckLabel(edit.path)]));
}

function validateIds(id: string, conversationId: string) {
  if (!TRIAL_ID.test(id) || !TRIAL_ID.test(conversationId)) throw missing();
}

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? error.code : undefined;
}

async function assertCanWrite() {
  if ((await readPrivateAlphaKillSwitchState()).killSwitchEngaged) {
    throw new JarvisChatPolicyError(423, "writes_paused", "Local changes and checks are paused by the kill switch.");
  }
}

function load(root: CreatorNativeRoot, id: string, conversationId: string, recordPath = [id, "proposal.json"]) {
  let raw: Buffer;
  try {
    raw = root.readFile(recordPath, RECORD_BYTES);
  } catch (error) {
    if (errorCode(error) === "not_found") throw missing();
    throw error;
  }
  const trial: CodingTrial = JSON.parse(raw.toString("utf8"));
  if (trial.id !== id || trial.conversationId !== conversationId) throw missing();
  let validChange: boolean;
  if (trial.version === 2) {
    try {
      validateSelection(trial.selection);
      validChange = typeof trial.before === "string" && fileDigest(trial.before) === trial.selection.sourceDigest &&
        replaceSelectedText(trial.before, trial.selection) === trial.after &&
        trial.reviewDigest === selectedDigest(id, conversationId, trial.selection, trial.before, trial.after);
    } catch (error) {
      // A damaged stored review is distinct from a newly rejected selection on Send.
      if (!(error instanceof JarvisChatPolicyError && error.code === "selected_file_invalid")) throw error;
      validChange = false;
    }
  } else {
    validChange = trial.version === 1 && trial.before === BEFORE && trial.after === AFTER &&
      trial.reviewDigest === reviewDigest(id, conversationId, trial.before, trial.after);
  }
  if (!validChange || !["proposed", "approved", "applying", "applied", "checked"].includes(trial.stage) ||
      (trial.stage === "checked") !== Boolean(trial.result)) {
    throw conflict("The saved proposal could not be verified.");
  }
  return { trial, raw };
}

function snapshot(root: CreatorNativeRoot, trial: CodingTrial, sourcePath: string[]): CodingTrialView {
  let fileState: CodingTrialView["fileState"] = "unavailable";
  try {
    const source = root.readFile(sourcePath, SELECTED_FILE_MAX_BYTES);
    fileState = source.equals(Buffer.from(trial.before)) ? "original" :
      source.equals(Buffer.from(trial.after)) ? "proposed" : "changed";
  } catch {
    // The saved review and its historical result can still be opened if the file is gone.
  }
  return trial.version === 1
    ? { ...trial, fileState, kind: "greeting", filePath: TRIAL_FILE, checkLabel: TRIAL_CHECK }
    : { ...trial, fileState, kind: "project-file", filePath: trial.selection.path, checkLabel: selectedCheckLabel(trial.selection.path) };
}

export async function prepareCodingTrial({ conversationId, turnId }: { conversationId: string; turnId: string }) {
  validateIds(turnId, conversationId);
  await assertCanWrite();
  const root = openCreatorNativeRoot(ROOT);
  try {
    const fresh: CodingTrial = {
      version: 1, id: turnId, conversationId, before: BEFORE, after: AFTER,
      reviewDigest: reviewDigest(turnId, conversationId, BEFORE, AFTER),
      stage: "proposed", approvedAt: null, appliedAt: null, result: null,
    };
    try {
      root.publishTreeExclusive([turnId], [
        [[TRIAL_FILE], Buffer.from(BEFORE)], [["proposal.json"], serialize(fresh)],
      ]);
    } catch (error) {
      if (errorCode(error) !== "already_exists") throw error;
    }
    const saved = load(root, turnId, conversationId).trial;
    if (saved.version !== 1) throw conflict("This turn already owns a different proposal.");
    return saved;
  } finally { root.close(); }
}

export async function prepareSelectedFileTrial({ conversationId, turnId, selection }: {
  conversationId: string; turnId: string; selection: SelectedFileEdit;
}) {
  validateIds(turnId, conversationId);
  validateSelection(selection);
  await assertCanWrite();
  const root = openCreatorNativeRoot(ROOT);
  try {
    const restore = () => {
      const saved = load(root, turnId, conversationId).trial;
      if (saved.version !== 2 || selectedDigest(turnId, conversationId, selection, saved.before, saved.after) !== saved.reviewDigest) {
        throw conflict("This turn already owns a different exact change.");
      }
      return saved;
    };
    try { return restore(); }
    catch (error) { if (!(error instanceof JarvisChatPolicyError && error.code === "trial_missing")) throw error; }
    const file = readSelectedFileForReview(selection.path);
    if (file.sourceDigest !== selection.sourceDigest) {
      throw new JarvisChatPolicyError(409, "selected_file_stale", "The file changed after selection. Reopen it in Project Files.");
    }
    const after = replaceSelectedText(file.content, selection);
    const fresh: CodingTrial = {
      version: 2, id: turnId, conversationId, before: file.content, after, selection,
      reviewDigest: selectedDigest(turnId, conversationId, selection, file.content, after),
      stage: "proposed", approvedAt: null, appliedAt: null, result: null,
    };
    try { root.publishTreeExclusive([turnId], [[["proposal.json"], serialize(fresh)]]); }
    catch (error) { if (errorCode(error) !== "already_exists") throw error; }
    return restore();
  } finally { root.close(); }
}

function withTrialFiles<T>(id: string, conversationId: string, write: boolean,
  visit: (root: CreatorNativeRoot, recordPath: string[], sourcePath: string[]) => T) {
  validateIds(id, conversationId);
  if (!creatorNativeRootExists(ROOT)) throw missing();
  const store = openCreatorNativeRoot(ROOT, write ? "persistent" : "existing");
  try {
    const trial = load(store, id, conversationId).trial;
    if (trial.version === 1) return visit(store, [id, "proposal.json"], [id, TRIAL_FILE]);
    const workspace = openTrialWorkspace(write);
    try { return visit(workspace, [...ROOT, id, "proposal.json"], trial.selection.path.split("/")); }
    finally { workspace.close(); }
  } finally { store.close(); }
}

export function getCodingTrial(id: string, conversationId: string) {
  return withTrialFiles(id, conversationId, false, (root, record, source) =>
    snapshot(root, load(root, id, conversationId, record).trial, source));
}

// Unlike the live Patch Review view, this reviewer never opens the target file,
// enumerates chats, or runs validation. Pin an *existing* proposal directory
// before granting a handle for its one permitted write: a create-only receipt.
function withSavedReviewerInput<T>(id: string, owner: string, digest: string,
  visit: (root: CreatorNativeRoot, directory: string[], trial: CodingTrial, raw: Buffer) => T): T {
  validateIds(id, owner);
  const directory = [...ROOT, id];
  let root: CreatorNativeRoot;
  try { root = openCreatorNativeRoot(directory, "existing"); }
  catch (error) { if (errorCode(error) === "not_found") throw missing(); throw error; }
  try {
    const { trial, raw } = load(root, id, owner, ["proposal.json"]);
    if (digest !== trial.reviewDigest) throw conflict("This review is for a different proposal revision. Reopen it from the requesting chat.");
    return visit(root, directory, trial, raw);
  } finally { root.close(); }
}

const reviewerPath = (trial: CodingTrial) => ["reviewer-v1-" + trial.reviewDigest + ".json"];

function readReviewerReceipt(root: CreatorNativeRoot, trial: CodingTrial) {
  let stored: Buffer;
  try { stored = root.readFile(reviewerPath(trial), 2048); }
  catch (error) { if (errorCode(error) === "not_found") return null; throw error; }
  const expected = compareSavedProposal(trial);
  if (!stored.equals(Buffer.from(JSON.stringify(expected)))) {
    throw conflict("The saved Reviewer result does not match this proposal. No findings were returned.");
  }
  return expected;
}

export function readProposalReviewer(id: string, owner: string, digest: string) {
  return withSavedReviewerInput(id, owner, digest, (root, _directory, trial) => readReviewerReceipt(root, trial));
}

export async function runProposalReviewer(id: string, owner: string, digest: string) {
  return withSavedReviewerInput(id, owner, digest, (root, directory, trial, raw) => {
    const prior = readReviewerReceipt(root, trial);
    if (prior) return prior;
    const result = compareSavedProposal(trial);
    const writer = openCreatorNativeRoot(directory, "persistent");
    try {
      writer.writeAtomicExclusive(reviewerPath(trial), tempName(), Buffer.from(JSON.stringify(result)), ["proposal.json"], raw);
    } catch (error) {
      if (!["already_exists", "busy", "conflict", "fence_mismatch"].some(code => code === errorCode(error))) throw error;
      // Another tab may have published first. Re-read both the owner/revision
      // and immutable receipt; never replace an uncertain or mismatched result.
      const winner = readProposalReviewer(id, owner, digest);
      if (winner) return winner;
      throw conflict("The proposal changed or is busy. Reopen the saved change and retry its review.");
    } finally { writer.close(); }
    return result;
  });
}

type ResumeOwner = Readonly<{ conversationId: string; proposalId: string; updatedAt: string }>;

type CodingTrialResumeRecord = Readonly<{ conversationId: string; proposalId: string; filePath: string }> & (
  | Readonly<{ stage: Exclude<TrialStage, "checked">; updatedAt: string }>
  | Readonly<{ stage: "checked"; checkedAt: string; passed: boolean; ran: boolean }>
);

function savedTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function readCodingTrialResumeRecords(owners: readonly ResumeOwner[]): CodingTrialResumeRecord[] {
  if (owners.length === 0 || !creatorNativeRootExists(ROOT)) return [];
  const store = openCreatorNativeRoot(ROOT, "existing");
  try {
    return owners.flatMap((owner): CodingTrialResumeRecord[] => {
      const { proposalId, conversationId } = owner;
      try {
        validateIds(proposalId, conversationId);
        const { trial } = load(store, proposalId, conversationId);
        const reference = { proposalId, conversationId, filePath: trial.version === 1 ? TRIAL_FILE : trial.selection.path };
        if (trial.stage === "checked") {
          const result = trial.result;
          if (!result || !savedTime(result.checkedAt) || typeof result.passed !== "boolean" ||
            typeof result.ran !== "boolean" || (result.passed && !result.ran)) {
            throw conflict("The saved check could not be verified.");
          }
          return [{ ...reference, stage: "checked", checkedAt: result.checkedAt, passed: result.passed, ran: result.ran }];
        }
        const updatedAt = [trial.appliedAt, trial.approvedAt, owner.updatedAt].find(savedTime) ?? owner.updatedAt;
        return [{ ...reference, stage: trial.stage, updatedAt }];
      } catch (error) {
        if (error instanceof JarvisChatPolicyError && error.code === "trial_missing") return [];
        throw error;
      }
    });
  } finally { store.close(); }
}

function checkSource(source: Buffer): NonNullable<CodingTrial["result"]> {
  const checkedAt = new Date().toISOString();
  const sourceDigest = fileDigest(source);
  // The digest comes from the built-in fixture, never a request or a mutable project file.
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", GREETING_TEST, fileDigest(AFTER)], {
    input: source, encoding: "utf8", shell: false,
    windowsHide: true, timeout: 5000, maxBuffer: 4096, env: { SystemRoot: process.env.SystemRoot, NODE_ENV: "test" },
  });
  if (child.error || child.status === null) {
    throw new JarvisChatPolicyError(503, "check_unavailable", "The local check could not finish. You can retry it.");
  }
  return { passed: child.status === 0, ran: true, exitCode: child.status, checkedAt, sourceDigest,
    output: (child.stdout + child.stderr).trim() };
}

export async function advanceCodingTrial(id: string, conversationId: string, action: TrialAction, digest: string) {
  validateIds(id, conversationId);
  await assertCanWrite();
  return withTrialFiles(id, conversationId, true, (root, recordPath, sourcePath) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const { trial, raw } = load(root, id, conversationId, recordPath);
      if (digest !== trial.reviewDigest) throw conflict("Reopen the exact change before continuing.");
      if (action === "approve" && trial.stage !== "proposed" ||
          action === "apply" && (trial.stage === "applied" || trial.stage === "checked") ||
          action === "check" && trial.stage === "checked") return snapshot(root, trial, sourcePath);
      if (action === "apply" && trial.stage === "proposed") throw conflict("Approve the exact change before applying it.");
      if (action === "check" && trial.stage !== "applied") throw conflict("Apply the approved change before running the check.");
      let source: Buffer;
      try { source = root.readFile(sourcePath, SELECTED_FILE_MAX_BYTES); }
      catch { throw conflict("The reviewed file is unavailable. Reopen the review before continuing."); }
      const original = Buffer.from(trial.before), proposed = Buffer.from(trial.after);
      const save = (next: CodingTrial) => root.writeAtomicReplace(recordPath, tempName(), serialize(next), raw, sourcePath, source);
      try {
        if (action === "check") {
          save({ ...trial, stage: "checked", result: trial.version === 1 ? checkSource(source) : checkSelectedSource(trial, source) });
        } else if (trial.stage === "applying" && action === "apply") {
          if (source.equals(proposed)) {
            save({ ...trial, stage: "applied", appliedAt: new Date().toISOString() });
          } else if (source.equals(original)) {
            root.writeAtomicReplace(sourcePath, tempName(), proposed, original, recordPath, raw);
          } else throw conflict("The file changed since review. The saved approval cannot apply to it.");
        } else {
          if (!source.equals(original)) throw conflict("The file changed since review. Start a fresh proposal in Vivienne.");
          if (action === "approve") save({ ...trial, stage: "approved", approvedAt: new Date().toISOString() });
          else save({ ...trial, stage: "applying" }); // Commit intent before changing the file so a retry can recover.
        }
      } catch (error) {
        if (!["busy", "conflict", "compare_mismatch", "fence_mismatch"].some(code => code === errorCode(error))) throw error;
      }
    }
    throw conflict("The project changed concurrently. Reopen the saved review and retry.");
  });
}
