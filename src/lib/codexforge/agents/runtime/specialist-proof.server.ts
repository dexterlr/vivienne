import "server-only";
import { createHash } from "node:crypto";
import { createAgentRuntimeMessage } from "./agent-events";
import type { AgentProgress } from "./agent-progress";
import { specialistTasks } from "./specialist-tasks";
import type { TeamStep, Workflow, WorkReceipt } from "./team-workflow";

type Memory = AgentProgress["memory"];
type Producer = Pick<WorkReceipt, "role" | "eventId">;
const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const check = (label: string, passed: boolean) => ({ label, passed });

// Separate from teamOutput: inspect the actual document, not the intended template.
// Remove the topic and incoming text before looking for the producer's own claims.
export function checkDocument(team: Workflow, step: TeamStep, base: Memory[number], earlier?: Memory[number]) {
  const prior = team.steps.at(-1);
  const input = prior?.handoff;
  const topic = step.task === "work-assistant" ? "Private planning note · " + team.goal + ". " : "“" + team.goal + "”";
  const withoutTopic = step.output.replace(topic, "");
  const body = input ? withoutTopic.replace(input, "") : withoutTopic;
  const count = base.passedAssertions;
  const difference = count - (earlier?.passedAssertions ?? count);
  const measured = earlier
    ? earlier.passedAssertions + " → " + count + " passing assertions (" + (difference > 0 ? "+" : "") + difference + ")"
    : count + " passing assertions, no earlier comparison";
  const context = check(input ? "Includes goal and accepted handoff" : "Includes the chosen goal",
    step.output.includes(topic) && (!input || withoutTopic.includes(input)));
  switch (step.task) {
    case "research":
      return [context, check("Reported totals and change match the evidence", body.includes("Local record: " + measured + ".")),
        check("Run count matches the distinct sources", body.includes(earlier ? "Two distinct run IDs." : "One execution only."))];
    case "trading": {
      const amounts = /(\d+) gross − (\d+) fees − (\d+) slippage = (\d+) net/u.exec(body);
      return [context, check("Paper cutoff matches the selected check time", body.includes("Example cutoff: " + base.at)),
        check("Fictional gross less fees and slippage equals net", !!amounts &&
          Number(amounts[1]) - Number(amounts[2]) - Number(amounts[3]) === Number(amounts[4]))];
    }
    case "coding": {
      const match = /Acceptance floor: (\d+) passes; current count: (\d+)\./u.exec(body);
      const floor = Math.max(count, earlier?.passedAssertions ?? 0) + 1;
      return [context, check("Current count matches the selected execution", !!match && Number(match[2]) === count),
        check("Coverage target adds one to the higher count", !!match && Number.isSafeInteger(floor) && Number(match[1]) === floor)];
    }
    case "creative": {
      const cuts = [...body.matchAll(/(\d+)–(\d+)s:/gu)];
      const contiguous = cuts.length === 3 && cuts.every((cut, i) =>
        Number(cut[1]) === (i ? Number(cuts[i - 1][2]) : 0) && Number(cut[2]) > Number(cut[1]));
      return [context, check("Three continuous shots cover exactly 12 seconds", contiguous && cuts[2][2] === "12"),
        check("Title fits the local 17 characters per second budget",
          !!cuts.length && [...team.goal].length <= 17 * (Number(cuts[0][2]) - Number(cuts[0][1])))];
    }
    case "work-assistant":
      return [context, check("Planning note cites the measured result", body.includes("measured result (" + measured + ")")),
        check("Owner and deadline marked unknown", body.endsWith("Owner: unassigned. Due date: unknown. No correspondence accessed."))];
  }
}

// Production and acceptance are different events. The native store protects the
// workflow; this digest binds the production evidence without changing upon review.
export function issueReceipt(team: Workflow, step: TeamStep, producer: Producer, memory: Memory): WorkReceipt {
  const base = memory.find(m => m.revision === team.sourceRevision && m.sourceId === team.sourceId);
  const earlier = memory.find(m => m.revision === team.comparison);
  const prior = team.steps.at(-1);
  const role = specialistTasks.find(t => t.task === step.task)?.role;
  const key = hash("team-step-v1", team.sourceRevision, team.id, step.task, team.revision);
  if (!base || (team.comparison && (!earlier || earlier.check !== base.check || earlier.at >= base.at)) ||
      team.order[team.steps.length] !== step.task || step.from !== (prior?.episodeId ?? null) ||
      (prior && (!prior.acceptedAt || prior.acceptedAt > step.at)) || !role || producer.role !== role ||
      step.episodeId !== "episode:agent-plan:" + key) throw new Error("Invalid specialist evidence.");
  const content = JSON.stringify([step.output, step.handoff, step.next]);
  const event = createAgentRuntimeMessage({ role, type: "handoff", taskId: key, content, createdAt: step.at });
  if (producer.eventId !== "event:" + event.id) throw new Error("Output does not match its producer event.");
  const checks = checkDocument(team, step, base, earlier);
  const digest = hash("specialist-output-v1", team.goal, team.order, team.sourceId, team.comparison,
    step.episodeId, step.from, step.at, role, producer.eventId, content, checks);
  return { version: 1, role, eventId: producer.eventId, revision: team.revision, digest, checks };
}

export function verifyReceipts(team: Workflow, memory: Memory) {
  for (const [index, step] of team.steps.entries()) {
    const proof = step.receipt;
    if (!proof) continue; // Legacy records stay readable without retroactive credit.
    const before = { ...team, revision: proof.revision, steps: team.steps.slice(0, index) };
    const expected = issueReceipt(before, step, proof, memory);
    if (proof.revision < 1 + 2 * index || proof.revision >= team.revision ||
        expected.digest !== proof.digest || JSON.stringify(expected.checks) !== JSON.stringify(proof.checks)) {
      throw new Error("Inconsistent specialist evidence.");
    }
  }
}
