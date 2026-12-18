import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { readCompletedTeacherReview } from "../../chatgpt/review-receipts.server";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";
import { openBrainDataRoot } from "./brain-storage.server";

export function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

const projectLead = /^(?:in|for) (?:the |our )?[\p{L}]+ (?:booking |scheduling |calendar )?(?:check|fixture|project),\s*/u;
const failedCheckLead = /^(?:(?:our|the|my) )?(?:interval )?overlap (?:check|test|validation) (?:has |still )?failed\.\s+/u;
const comparisonLead = /^(?:(?:how (?:do|can|should) (?:we|i|you) |(?:can|could) you |please )?(?:check|tell|determine|test) (?:if|whether) |(?:when )?(?:do|does|would|will|could|can|are) )/u;
const commonAxis = /\s+(?:(?:in|on|using) (?:the |a )?(?:same|common|shared|single) (?:time ?zone|timeline|time axis|coordinate system|time coordinate system)|both in utc)(?=$| (?:overlap|conflict|collide|intersect))/u;
const pairSubject = /^(?:(?:these|the|my|our) )?(?:(?:two|2|both|a pair of) )?(?:nonempty )?(?:half-open )?(?:nonempty )?(?:meeting |booking |time )?(?:intervals|meetings|bookings|slots)(?: a and b)?$/u;
const numericPair = /(?:^|\s+)\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)\s*(?:and|&)\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)$/u;
const timeQualifier = / at \d{1,2}(?::[0-5]\d)? and \d{1,2}(?::[0-5]\d)?$/u;
type IntervalPair = { startA: number; endA: number; startB: number; endB: number };
type IntervalTask = { pair: IntervalPair | null };

/** Compare decimals as integers at a common scale. Converting the original decimal
 * strings to binary floats could silently turn a small overlap into a shared endpoint. */
function exactPair(literals: string[]): IntervalPair | null {
  const decimals = literals.map(literal => {
    const [whole, fractional = ""] = literal.split(".");
    return { whole, fraction: fractional.replace(/0+$/u, "") };
  });
  const scale = Math.max(...decimals.map(value => value.fraction.length));
  const ticks = decimals.map(({ whole, fraction }) => Number(whole + fraction.padEnd(scale, "0")));
  const [startA, endA, startB, endB] = ticks;
  if (!ticks.every(Number.isSafeInteger) || startA >= endA || startB >= endB) return null;
  return { startA, endA, startB, endB };
}

/** The completed check concerns two nonempty intervals on one axis. Consume the whole
 * question so an extra interval, endpoint exception or conversion cannot extend that proof. */
export function parseHalfOpenTask(text: string): IntervalTask | null {
  // Preserve the meaning of literal coordinates (e.g. a superscript is not another digit).
  const request = text.normalize("NFC").toLowerCase().replace(/[\u2010\u2011]/gu, "-")
    .trim().replace(/\s+/gu, " ").replace(/\bnon[- ]empty\b/gu, "nonempty").replace(/\bhalf open\b/gu, "half-open")
    .replace(/[?.!]$/u, "").replace(projectLead, "").replace(failedCheckLead, "");
  const question = request.replace(comparisonLead, "").replace(commonAxis, "");
  const comparison = /^(.+?) (?:overlap(?:ping)?|conflict(?:ing)?|collide|intersect)(?: (?:each other|with each other|one another))?$/u.exec(question.replace(timeQualifier, ""));
  if (!comparison) return null;
  const subject = comparison[1];
  const bounds = numericPair.exec(subject);
  if (!bounds) return /\bhalf-open\b/u.test(subject) && pairSubject.test(subject) ? { pair: null } : null;
  // Two literal [start,end) ranges carry their own endpoint convention.
  const subjectName = subject.slice(0, bounds.index);
  if (subjectName && !pairSubject.test(subjectName)) return null;
  const pair = exactPair(bounds.slice(1));
  if (!pair) return null;
  const asksForResult = !/^(?:how|when)\b/u.test(request) &&
    (comparisonLead.test(request) || text.trimEnd().endsWith("?")) && !timeQualifier.test(question);
  return { pair: asksForResult ? pair : null };
}

export function halfOpenTask(text: string) {
  return parseHalfOpenTask(text) !== null;
}

export function intervalAnswer({ startA, endA, startB, endB }: IntervalPair, receiptId: string) {
  let answer: string;
  if (startA < endB && startB < endA) answer = "Yes. The two half-open intervals overlap.";
  else if (endA === startB || endB === startA) answer = "No. The intervals touch at an excluded endpoint.";
  else answer = "No. There is a gap between the intervals.";
  return answer + " Checked method [" + receiptId + "].";
}

const endpoints = ["a.start", "a.end", "b.start", "b.end"];
const condition = String.raw`([ab]\.(?:start|end))\s*(<=|>=|<|>)\s*([ab]\.(?:start|end))`;
const rule = new RegExp("^\\s*(?:method\\s*:\\s*)?(?:(?:two |the )?(?:nonempty |non-empty )?(?:half[- ]open )?intervals? )?overlap(?:s)? " +
  "(?:if and only if|iff|when|if)\\s+" + condition + "\\s*(?:and|&&)\\s*" + condition +
  "[.!]?\\s*(?:\\n\\s*check\\s*:[^\\n]{1,420})?\\s*$", "iu");

/** Check the teacher's own predicate, never evaluate teacher-supplied code. Four positions
 * cover every endpoint ordering and tie for two nonempty half-open intervals. */
function checkIntervalPredicate(method: string) {
  const match = rule.exec(method.trim());
  if (!match) return;
  const comparison = (index: number, times: number[]) => {
    const x = times[endpoints.indexOf(match[index].toLowerCase())];
    const y = times[endpoints.indexOf(match[index + 2].toLowerCase())];
    switch (match[index + 1]) {
      case "<": return x < y;
      case "<=": return x <= y;
      case ">": return x > y;
      default: return x >= y;
    }
  };
  for (let a = 0; a < 3; a++) for (let endA = a + 1; endA < 4; endA++) {
    for (let b = 0; b < 3; b++) for (let endB = b + 1; endB < 4; endB++) {
      const times = [a, endA, b, endB];
      if ((comparison(1, times) && comparison(4, times)) !== (Math.max(a, b) < Math.min(endA, endB))) return false;
    }
  }
  // Only the tested expression is promoted. A free-text "Check" remains in the private receipt.
  return match.slice(1, 4).join(" ") + " and " + match.slice(4, 7).join(" ");
}

function directory() {
  const { testSuffix } = resolveJarvisCreatorRuntimeIdentity();
  return [".codexforge", ...(testSuffix ? ["brain-tests", testSuffix] : ["brain"]), "verified-lessons", "teacher-methods"];
}

function completed(receiptId: string) {
  const ids = receiptId.split("/");
  return ids.length === 2 ? readCompletedTeacherReview(ids[0], ids[1]) : null;
}

type Saved = { version: 1; receiptId: string; responseDigest: string; evidenceKey: string; model?: string };
export type TeacherInput = { question: string; method: string; receiptId: string; evidenceKey: string };
export type TeacherStatus = { status: "verified" | "provisional" | "rejected"; reason: string };

/** A provisional pointer (no question or review text) retains provenance in the original account's receipt. */
export function recordTeacherCheck(input: TeacherInput, currentKey: string, allowInterval: boolean): TeacherStatus {
  const review = completed(input.receiptId);
  if (!review || review.text !== input.method || !/^[a-f0-9]{64}$/u.test(input.evidenceKey)) {
    return { status: "rejected", reason: "A matching completed review and evidence key are required." };
  }
  const fresh = input.evidenceKey === currentKey;
  const predicate = fresh && allowInterval ? checkIntervalPredicate(review.text) : undefined;
  const record: Saved = { version: 1, receiptId: input.receiptId, responseDigest: fingerprint(review.text), evidenceKey: input.evidenceKey, model: review.model };
  const root = openBrainDataRoot(directory(), "persistent");
  try {
    const bucket = predicate === false ? "failed-interval-v1" : predicate ? "checked-interval-v1" : "provisional";
    const folder = [bucket, input.evidenceKey];
    root.ensureDirectory(folder);
    const file = [...folder, fingerprint(record) + ".json"];
    const bytes = Buffer.from(JSON.stringify(record));
    try { root.writeAtomicExclusive(file, randomUUID() + ".tmp", bytes); }
    catch (error) {
      if (!["already_exists", "conflict"].includes((error as NodeJS.ErrnoException)?.code ?? "") ||
          !root.readFile(file, 2048).equals(bytes)) throw error;
    }
  } finally { root.close(); }
  if (predicate) return { status: "verified", reason: "The interval predicate agreed with all 36 endpoint cases." };
  return { status: "provisional", reason: fresh ? "No independent check verified a reusable method for this scope." : "The supporting evidence changed." };
}

function* intervalChecks(evidenceKey: string, passed: boolean, profileId?: string) {
  const bucket = passed ? "checked-interval-v1" : "failed-interval-v1";
  let root;
  try { root = openBrainDataRoot([...directory(), bucket, evidenceKey], "existing"); }
  catch (error) { if ((error as NodeJS.ErrnoException)?.code === "not_found") return; throw error; }
  try {
    for (const file of root.listDirectory([]).sort()) {
      if (!/^[a-f0-9]{64}\.json$/u.test(file)) continue;
      const record: Saved = JSON.parse(root.readFile([file], 2048).toString("utf8"));
      if (record?.version !== 1 || fingerprint(record) + ".json" !== file || record.evidenceKey !== evidenceKey ||
          typeof record.receiptId !== "string" || (profileId && record.receiptId.split("/")[0] !== profileId)) continue;
      const review = completed(record.receiptId);
      if (!review || fingerprint(review.text) !== record.responseDigest || (record.model !== undefined && review.model !== record.model)) continue;
      const predicate = checkIntervalPredicate(review.text);
      if (predicate !== undefined && Boolean(predicate) === passed) yield { receiptId: record.receiptId, model: review.model, predicate, passed };
    }
  } finally { root.close(); }
}

export function readCheckedIntervalMethod(evidenceKey: string) {
  for (const check of intervalChecks(evidenceKey, true)) return { receiptId: check.receiptId,
    guidance: "For two nonempty half-open intervals in the same time coordinate system, test " + check.predicate +
      ". Touching endpoints do not overlap. Checked locally against all 36 endpoint cases. Teacher receipt " + check.receiptId + "." };
}

/** Recheck the current receipt and predicate locally. Unchecked advice has no model outcome. */
export function* readIntervalModelOutcomes(evidenceKey: string, profileId: string) {
  for (const passed of [true, false]) for (const check of intervalChecks(evidenceKey, passed, profileId)) {
    yield { receiptId: check.receiptId, model: check.model, passed };
  }
}
