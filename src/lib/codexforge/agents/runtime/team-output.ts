import type { ProjectCheck } from "./agent-progress";
import type { SpecialistTask } from "./specialist-tasks";
import type { TeamStep } from "./team-workflow";

export type TeamContext = {
  goal: string; at: string; earlier?: ProjectCheck; prior?: Pick<TeamStep, "episodeId" | "handoff" | "task">;
};

const inheritedCheck = {
  trading: "Verify the fictional net result is 97 and reject a bar later than the example cutoff.",
  research: "Verify two different execution IDs and reject a duplicate report as corroboration.",
  coding: "Separate the proposed extra case from assertions that actually passed.",
  creative: "Check that all three caption windows fit within 12 seconds without overlap.",
  "work-assistant": "Keep one open item and reject an inferred owner or deadline.",
} satisfies Record<SpecialistTask, string>;

// Local document transformations only. Use the previous accepted finding, never the
// original goal as executable instructions. Keep handoffs short and non-recursive.
export function teamOutput(task: SpecialistTask, check: ProjectCheck, context: TeamContext) {
  const { goal, earlier, prior } = context;
  const count = check.passedAssertions;
  const floor = Math.max(count, earlier?.passedAssertions ?? 0);
  const change = count - (earlier?.passedAssertions ?? count);
  const finding = earlier ? `${earlier.passedAssertions} → ${count} passing assertions (${change > 0 ? "+" : ""}${change})`
    : `${count} passing assertions, no earlier comparison`;
  const input = prior?.handoff ?? finding;
  const inherited = prior && inheritedCheck[prior.task];
  const checkGap = change < 0 ? `Identify the ${-change}-assertion gap before relying on this result.`
    : earlier ? "Compare named cases. Totals alone do not establish coverage." : "Find a separate execution before claiming repeatability.";
  switch (task) {
    case "research":
      return {
        output: `Evidence note for “${goal}”. Claim to examine: ${input} Local record: ${finding}. ${earlier ? "Two distinct run IDs." : "One execution only."} The check does not prove the wider goal.`,
        handoff: `Evidence: ${finding}. ${checkGap}`, next: inherited ?? checkGap,
      };
    case "trading":
      return {
        output: `Paper-only risk card for “${goal}”. Review condition: ${input} Example cutoff: ${context.at} (check time, not market time). Bars later than this time are excluded. Expected pre-cutoff differences: 0. Fee test vector: 100 gross − 2 fees − 1 slippage = 97 net, in fictional units.`,
        handoff: "Paper test contract: zero changed decisions before cutoff, 97 net on the fictional cost example. No replay performed.",
        next: inherited ?? "Compare truncated and full paper inputs; separate unverified fees from any claim about returns.",
      };
    case "coding":
      return {
        output: `Regression specification for “${goal}”. Control: ${input} Keep the higher assertion count and propose one boundary case. Acceptance floor: ${floor + 1} passes; current count: ${count}. ${inherited ?? "Reject an invalid input with zero writes."}`,
        handoff: `Proposed coverage floor: ${floor} original cases plus one boundary case. ${checkGap}`,
        next: "Inspect the test file and identify the new case by name. No patch or validation has run.",
      };
    case "creative":
      return {
        output: `12-second storyboard · 0–3s: title “${goal}”. 3–8s: show the evidence card “${finding}”. 8–12s: close on “${inherited ?? checkGap}” Production note: ${input}`,
        handoff: `Storyboard: three shots over 12 seconds. Evidence caption: ${finding}. No render.`,
        next: "Check caption fit and legibility at both cuts before making any media.",
      };
    case "work-assistant":
      return {
        output: `Private planning note · ${goal}. One open item: review “${input}” against the measured result (${finding}). Owner: unassigned. Due date: unknown. No correspondence accessed.`,
        handoff: `One proposed review, owner and deadline unknown. ${checkGap}`,
        next: `${inherited ?? "Confirm the owner and deadline separately."} No task, email or appointment was created.`,
      };
  }
}
