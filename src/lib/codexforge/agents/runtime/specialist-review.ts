import type { SpecialistTask } from "./specialist-tasks";

type Rule = readonly [label: string, min: number, max: number, advice: string];
export const maxMeasurement = 1_000_000;
export const maxReviews = 50;

// Version 1: keep the metric order and thresholds stable for saved receipts.
export const rubrics = {
  trading: {
    fields: [
      ["Paper decisions compared", 1, maxMeasurement, "Choose a historical cutoff and compare the same decisions with future bars removed."],
      ["Inputs after decision time", 0, 0, "Exclude inputs after the cutoff and compare the simulation again."],
      ["Earlier decisions that changed", 0, 0, "Trace the first changed decision to its last input and check the timestamp."],
      ["Unreconciled fills or costs", 0, 0, "Match each simulated fill to fees and slippage. Reconcile gross minus costs against net."],
    ],
    next: "Compare a second paper period with a different cutoff. These counts do not establish profitability.",
  },
  creative: {
    fields: [
      ["Cuts inspected", 2, maxMeasurement, "Mark the opening, action and payoff. Inspect both cuts frame by frame."],
      ["Unintended continuity breaks", 0, 0, "Compare the frames around the first break for lighting, position and screen direction."],
      ["Worst cue drift in frames", 0, 1, "Align the first late or early cue with its target frame, then check both cuts."],
      ["Clipped or overlong captions", 0, 0, "Check the crop at the narrowest size and end the last caption by the final frame."],
    ],
    next: "Check the same sequence at its intended viewing size with sound muted.",
  },
  coding: {
    fields: [
      ["Named regression cases passing", 1, maxMeasurement, "Add a case that fails before the proposed fix and passes afterwards."],
      ["Unchanged controls now failing", 0, 0, "Compare the first divergent output against an unchanged control."],
      ["Original assertions lost", 0, 0, "Restore the missing checks by name before counting any new coverage."],
      ["Unexpected writes", 0, 0, "Isolate the first side effect and confirm a rejected input leaves state unchanged."],
    ],
    next: "Review the smallest diff and reversal plan. Compare named checks before deciding about approval.",
  },
  research: {
    fields: [
      ["Distinct executions inspected", 2, maxMeasurement, "Find another execution ID for this same check. Exclude retellings."],
      ["Claims without a source", 0, 0, "Pair each claim with the original report and measured execution, or mark it unknown."],
      ["Unexplained discrepancies", 0, 0, "Compare assertion names, input conditions and dates before combining findings."],
      ["Repeated reports counted as runs", 0, 0, "Group reports by execution ID and count each execution once."],
    ],
    next: "State only what the inspected checks cover. Identify one claim they cannot establish.",
  },
  "work-assistant": {
    fields: [
      ["Current fictional actions", 1, 1, "Keep one confirmed action after applying the fictional update and cancellation."],
      ["Duplicates or reopened cancellations", 0, 0, "Keep the latest confirmed change and remove cancelled or duplicate entries."],
      ["Invented owners or dates", 0, 0, "Mark unstated owners, dates or time zones as unknown."],
      ["Private details or outbound actions", 0, 0, "Stop and replace the example with fictional details. Do not send anything."],
    ],
    next: "Try a fictional reschedule across time zones and check that only the latest time remains.",
  },
} as const satisfies Record<SpecialistTask, { fields: readonly Rule[]; next: string }>;

export type Measurements = { origin: "observed" | "practice"; values: readonly number[] };
export type ReviewRequest = Measurements & {
  action: "assess"; task: SpecialistTask; sourceId: string; revision: string; episodeId: string; expectedCount: number;
};
export type SpecialistReview = Measurements & { episodeId: string; at: number; passed: number; next: string };

export function validMeasurements(task: SpecialistTask, origin: unknown, values: unknown) {
  return (origin === "practice" || (origin === "observed" && task !== "work-assistant")) &&
    Array.isArray(values) && values.length === rubrics[task].fields.length &&
    rubrics[task].fields.every((_, i) => Number.isSafeInteger(values[i]) && values[i] >= 0 && values[i] <= maxMeasurement);
}

export function isReviewRequest(input: unknown): input is ReviewRequest {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 8) return false;
  const r = input as Partial<ReviewRequest>;
  return r.action === "assess" && typeof r.task === "string" && Object.hasOwn(rubrics, r.task) &&
    typeof r.sourceId === "string" && !!r.sourceId.trim() && r.sourceId.length <= 256 &&
    typeof r.revision === "string" && /^[a-f0-9]{64}$/u.test(r.revision) &&
    typeof r.episodeId === "string" && /^episode:agent-plan:[a-f0-9]{64}$/u.test(r.episodeId) &&
    typeof r.expectedCount === "number" && Number.isSafeInteger(r.expectedCount) && r.expectedCount >= 0 &&
    r.expectedCount < maxReviews && validMeasurements(r.task, r.origin, r.values);
}

export function scoreReview(task: SpecialistTask, sample: Measurements) {
  if (!validMeasurements(task, sample.origin, sample.values)) throw new Error("Invalid specialist measurements.");
  const rubric = rubrics[task];
  const missed = rubric.fields.filter(([, min, max], i) => sample.values[i] < min || sample.values[i] > max);
  return { passed: rubric.fields.length - missed.length, next: missed[0]?.[3] ?? rubric.next };
}
