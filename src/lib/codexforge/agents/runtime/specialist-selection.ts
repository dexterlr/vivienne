import type { AgentProgress } from "./agent-progress";
import type { SpecialistTask } from "./specialist-tasks";
import { relatedCheckName } from "@/lib/codexforge/agents/runtime/specialist-tasks";
import { specialistPerformance } from "@/lib/codexforge/agents/runtime/specialist-performance";
import { teamRoles, teamTasks } from "@/lib/codexforge/agents/runtime/team-workflow";
import { groupResults } from "@/lib/codexforge/agents/runtime/verified-results";

// The goal narrows the field. It cannot give anyone credit.
const topics: Record<SpecialistTask, RegExp> = {
  research: /\b(research|evidence|compare|sources?|citations?|verify|corroborate)\b/iu,
  trading: /\b(trading|trades?|crypto|replay|backtests?|risk|fees|slippage|portfolio)\b/iu,
  coding: /\b(code|coding|patch|regressions?|api|bugs?|parser|refactor|validation|unit tests?|software|debug|fix)\b/iu,
  creative: /\b(storyboards?|clips?|videos?|captions?|creative|shots?|animation|audio)\b/iu,
  "work-assistant": /\b(work assistant|handoffs?|agenda|meetings?|schedule|calendar|inbox|emails?)\b/iu,
};

export function matchingTasks(goal: string) {
  if (/\b(no|not|avoid|without|except|exclude|never|don['’]t)\b/iu.test(goal)) return [];
  return teamTasks.filter(task => topics[task].test(goal));
}

export function taskTopic(goal: string, task: SpecialistTask) {
  return goal.match(topics[task])?.[0];
}

type Snapshot = Pick<AgentProgress, "teams" | "memory">;

// Ordinary questions still go to chat. Match a request for work, not a
// mention of a topic, a pasted instruction or an answer from a model.
export function requestsSpecialists(message: string) {
  const text = message.trim().replace(/^vivienne[,\s]+/iu, "").replace(/\s+/gu, " ");
  if (/^(?:please )?(?:pick|choose|find|assign|suggest|recommend|use|ask|bring in)\b.{0,35}\b(?:specialists?|team)\b/iu.test(text)) return true;
  // A generic verb alone ("fix my bike", "compare prices") isn't a domain.
  if (!matchingTasks(text.replace(/\b(?:fix|compare|verify)\b/giu, "")).length) return false;
  return /^(?:(?:can|could|would) you |i (?:need|want) (?:you to )?|please |help me )*(?:review|check|research|compare|verify|investigate|audit|prepare|look into|design|create|make|write|draft|plan|build|fix|debug|refactor|test|analyse|analyze|assess|storyboard|backtest|organise|organize|triage)\b/iu.test(text)
    || /^i (?:need|want) (?:a |an |some |help with |help reviewing )/iu.test(text);
}

// Names only help shortlist the baseline, never establish a specialist win.
// Prefer the most specific name match; don't guess between equally good checks.
export function suggestedCheck(memory: Snapshot["memory"], goal: string) {
  const matches = matchingTasks(goal);
  const words = new Set(goal.toLowerCase().match(/[a-z0-9]{3,}/gu));
  for (const word of ["and", "the", "for", "with", "review", "this", "please", "help", "can", "you", "need", "from", "our", "make"]) {
    words.delete(word);
  }
  const candidates = groupResults(memory).map(([run]) => {
    const name = run.check.split("/").at(-1)!.toLowerCase();
    const terms = new Set(name.split(/[^a-z0-9]+/u).filter(w => !["test", "smoke", "codexforge"].includes(w)));
    const score = [...terms].filter(word => words.has(word)).length;
    return { run, score: score || (matches.some(t => relatedCheckName(t, run)) ? 0.5 : 0) };
  }).sort((a, b) => b.score - a.score);
  const [best, next] = candidates;
  return best?.score && best.score !== next?.score ? best.run.revision : "";
}

// Both preview and creation use the same policy. Only the server's fresh,
// project-scoped snapshot authorizes the choice. Count a specialist's own
// type of output once per execution, even across different team workflows.
export function suggestLead(progress: Snapshot, sourceId: string, members: SpecialistTask[], goal: string) {
  const matches = matchingTasks(goal);
  const sources = groupResults(progress.memory).find(group => group.some(run => run.sourceId === sourceId));
  const scores = specialistPerformance({ teams: progress.teams, memory: sources ?? [] })
    .filter(row => matches.includes(row.task) && members.includes(row.task))
    .map(({ task, entries }) => {
      const runs = new Map<string, boolean>();
      for (const { team, step, credited } of entries) {
        if (team.status === "cancelled" || step.acceptedAt === null) continue;
        // An accepted miss cannot be erased by repeating an easier brief.
        runs.set(team.sourceId, credited && runs.get(team.sourceId) !== false);
      }
      return { task, wins: [...runs.values()].filter(Boolean).length, total: runs.size };
    });
  const manual = (reason: string) => ({ task: null, reason, scores });
  if (!sources) return manual("The selected check is no longer available.");
  if (!matches.length) return manual("The goal doesn’t point clearly to a specialist.");
  if (!scores.length) return manual("No selected specialist matches the goal. Consider " + matches.map(t => teamRoles[t]).join(" or ") + ".");
  const ranking = scores.filter(s => s.wins >= 2 && s.wins * 3 >= s.total * 2)
    .sort((a, b) => b.wins * a.total - a.wins * b.total);
  const [best, next] = ranking;
  if (!best) return manual("No match has two wins and a pass rate of at least two-thirds on this check yet.");
  if (next && best.wins * next.total === next.wins * best.total) {
    return manual("The top pass rates are tied. There’s no clear winner.");
  }
  const topic = taskTopic(goal, best.task);
  const reason = "Vivienne picked " + teamRoles[best.task] + " for “" + topic + "”. " +
    "Their accepted work passed all local checks on " + best.wins + " of " + best.total + " distinct runs. " +
    (next ? "That beats " + teamRoles[next.task] + " (" + next.wins + " of " + next.total + ")."
      : "No other matching team member qualified.");
  return { task: best.task, reason, scores };
}
