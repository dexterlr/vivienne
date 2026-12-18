import type { ProjectCheck } from "./agent-progress";
import type { CodexForgeAgentRuntimeRole } from "./agent-types";

// A task is a distinct proposal from a routing role, not an extra tool or worker.
export const specialistTasks = [
  { task: "trading", label: "Trading", role: "RiskAnalysisAgent", goal: "Audit a paper replay for future data and hidden costs." },
  { task: "creative", label: "Creative", role: "PlannerAgent", goal: "Review a short video for shot continuity and readable captions." },
  { task: "coding", label: "Coding", role: "ExecutionAgent", goal: "Specify a regression case and the smallest change it would justify." },
  { task: "research", label: "Research", role: "ResearchAgent", goal: "Test whether a reported result has independent support." },
  { task: "work-assistant", label: "Work Assistant", role: "VerificationAgent", goal: "Check a private work handoff for missed or invented commitments." },
] as const satisfies readonly { task: string; label: string; role: CodexForgeAgentRuntimeRole; goal: string }[];

export type SpecialistTask = typeof specialistTasks[number]["task"];

// These are navigation choices, not part of the saved proposal or its evidence digest.
export const taskWorkspaces = {
  trading: { label: "Open paper replay", href: "/jarvis-trading/crypto#coin-replay" },
  creative: { label: "Open Social Studio", href: "/social-studio" },
  coding: { label: "Open Validation", href: "/validation" },
  research: { label: "Open project memory", href: "/brain#project-memory-heading" },
  "work-assistant": { label: "Open Work Assistant", href: "/work-assistant" },
} as const satisfies Record<SpecialistTask, { label: string; href: `/${string}` }>;

export type TaskProposal = Readonly<{
  focus: string;
  checks: readonly string[];
  boundary: string;
  relatedName: boolean;
}>;

const hints: Record<SpecialistTask, RegExp> = {
  trading: /\b(trading|trader|crypto|market|backtest|broker|portfolio|candles?)\b/u,
  creative: /\b(creative|studio|video|render|animation|shots?|clips?|captions?|audio|storyboard)\b/u,
  coding: /\b(coding|code|patch|validation|diff|implementation|api|parser|refactor|regression)\b/u,
  research: /\b(research|evidence|sources?|citations?|recall|learning|memory|provenance)\b/u,
  "work-assistant": /\b(work assistant|work email|work agenda|inbox|gmail|mailbox|calendar|triage|agenda)\b/u,
};

// A name helps people find a starting point. It never proves what the assertions covered.
// Do not read report prose, assertion labels, mailbox contents, or free-form instructions.
const checkName = (source: ProjectCheck) => source.check.toLowerCase().replace(/[^a-z0-9]+/gu, " ");
export const relatedCheckName = (task: SpecialistTask, source: ProjectCheck) => hints[task].test(checkName(source));

export function taskProposal(task: SpecialistTask, source: ProjectCheck): TaskProposal {
  const name = checkName(source);
  const relatedName = hints[task].test(name);
  const total = source.passedAssertions;
  switch (task) {
    case "trading":
      return {
        relatedName, focus: /\b(fees?|costs?|slippage)\b/u.test(name) ? "Reconcile replay costs" : "Check the replay cutoff",
        checks: [
          "Pick one historical cutoff. Compare the last input timestamp for every simulated decision with its decision time. Flag any later input.",
          /\b(fees?|costs?|slippage)\b/u.test(name)
            ? "Reconcile each simulated fill against its fee schedule. Require zero missing fees or double-counted costs."
            : "Compare two paper replays with identical settings, one with future bars removed. Require zero changed decisions before the cutoff.",
          "Record the gross result before costs. Subtract fees and slippage once and compare with the reported net result. Flag missing inputs.",
        ],
        boundary: "Paper evidence only. No live prices, broker access, orders or profitability claim.",
      };
    case "creative":
      return {
        relatedName, focus: /\b(audio|voice|sound)\b/u.test(name) ? "Check sound and picture sync" : "Review a three-shot sequence",
        checks: [
          "Outline the opening, action and payoff. Give each a start and end frame and flag unintended gaps or overlaps.",
          /\b(audio|voice|sound)\b/u.test(name)
            ? "Mark a sound cue and its matching frame at each cut. Flag drift greater than one frame."
            : "Compare the frames on both sides of the two cuts. Flag unexplained changes in subject, light or screen direction.",
          "Check every caption against the intended crop and shot times. Require zero clipped lines and zero captions past the final frame.",
        ],
        boundary: "Storyboard review only. No media generation, rendering, upload or posting.",
      };
    case "coding":
      return {
        relatedName, focus: /\b(api|route|http)\b/u.test(name) ? "Check the request boundary" : "Isolate one regression",
        checks: [
          /\b(api|route|http)\b/u.test(name)
            ? "Specify one valid request and one rejected request. Record expected status, response fields and zero writes for the rejection."
            : "Identify one failing input and one unchanged control. Record expected and observed outputs separately for both.",
          "Propose one minimal change at the first divergent function. List affected callers and one way to reverse it.",
          `For a future rerun of ${source.check}, require the original ${total} passing assertions plus a named regression case. Stop on lost coverage, even if the total is unchanged.`,
        ],
        boundary: "Proposal only. No file edits, patch application, commands or test execution.",
      };
    case "research":
      return {
        relatedName, focus: "Separate observation from corroboration",
        checks: [
          `Limit the observation to the ${total} passed assertions in this execution. Cite the source and report IDs together.`,
          "Compare a second execution of the same check. Count distinct execution IDs once each. A single run leaves repeatability open.",
          `Subtract ${total} from the second assertion total. Investigate any difference. If the totals match, compare the named checks before claiming equal coverage.`,
        ],
        boundary: "Local evidence only. No external research. Missing corroboration stays an open question.",
      };
    case "work-assistant": {
      const agenda = /\b(agenda|calendar|meeting)\b/u.test(name);
      return {
        relatedName, focus: agenda ? "Check a meeting handoff" : "Triage a synthetic work thread",
        checks: [
          agenda
            ? "Use a fictional meeting with one reschedule. Keep only the latest confirmed time, with timezone, and flag any duplicate appointment."
            : "Use a fictional request, update and cancellation. Expect one open action, no duplicate and no reopened cancellation.",
          "For every action, tie the owner and due date to an explicit statement. Mark missing values as unknown.",
          "Review the proposed handoff for names, addresses and quoted correspondence. Require zero private details and zero outbound actions.",
        ],
        boundary: "Synthetic examples only. No mailbox or calendar access, private messages, drafts, invitations or sends.",
      };
    }
  }
}
