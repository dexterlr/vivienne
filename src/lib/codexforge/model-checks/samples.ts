// Public, invented inputs only. The test runner accepts no user prompts, mail or history.
export const version = "everyday-1";
export const models = ["gpt-oss:120b", "gpt-6.2-sol", "gpt-6.2-astra"] as const;
export type Model = typeof models[number];
export type PlanModel = Exclude<Model, "gpt-oss:120b">;

// Keep the original batch and the separately requested UTC-day runs addressable
// after restart. The local report stores no account or question identifiers.
export function comparisonKey(batch: string, model: PlanModel, singleDay?: string) {
  return [version, batch, model, ...(singleDay ? ["single", singleDay] : [])].join(":");
}
export const cases = [
  { skill: "Reply triage", question: "A says 'Sale ends soon'. B says 'Could you confirm the guest list by noon?' C says 'Guest list received, no action needed'. Which item asks for a reply? Give its letter.", answer: "B" },
  { skill: "Priorities", question: "It is 09:00. Task R takes 20 minutes and is due at 10:00. Task S takes 10 minutes and is due at 09:15. Which must go first? Give its letter.", answer: "S" },
  { skill: "Project decisions", question: "The earlier note says ship in red. The approved revision says blue. A later draft suggests green. Which colour was last approved?", answer: "blue" },
  { skill: "Code boundaries", question: "How many integers x in [0, 2, 5, 7, 8] satisfy x >= 2 and x < 7?", answer: 2 },
  { skill: "Post analytics", question: "Post A got 9 saves from 150 views, B got 15 from 300, C has no save count. Which has the highest measured save rate? Give its letter.", answer: "A" },
  { skill: "Missing evidence", question: "An export records 60 views but omits the shares field. What is the exact share count? Use JSON null for unknown.", answer: null },
  { skill: "Paper trading", question: "A simulation buys 3 units at 1200 pence each and sells them all at 1275 pence each. One fee of 25 pence per order. What is the net profit in pence?", answer: 175 },
  { skill: "Scheduling", question: "A and B start together and take 12 and 8 minutes. C takes 14 minutes after A. D takes 5 minutes after both B and C. Earliest finish of D in minutes from start?", answer: 31 },
] as const;

export const prompt = "Solve these independent fictional tasks. Return only a JSON array of eight answers in order. Use numbers for counts, strings for letters and words, null for unknown. No explanation.\n" +
  cases.map(({ question }, i) => (i + 1) + ". " + question).join("\n");

export function grade(text: string): boolean[] | null {
  let values: unknown;
  try { values = JSON.parse(text.trim()); } catch { return null; }
  if (!Array.isArray(values) || values.length !== cases.length) return null;
  return cases.map(({ answer }, index) => {
    const value: unknown = values[index];
    return typeof value === "string" && typeof answer === "string"
      ? value.trim().toLowerCase() === answer.toLowerCase() : value === answer;
  });
}

export type Observation = {
  version: string; batch: string; measuredAt: string; model: Model; reportedModel: string | null;
  elapsedMs: number; inputTokens: number | null; outputTokens: number | null; checks: boolean[] | null;
};

// A receipt recovered after an interruption has no trustworthy elapsed time.
// Keep this distinct from the on-disk report, where every row must be timed.
export type DisplayObservation = Omit<Observation, "elapsedMs"> & { elapsedMs: number | null };

function count(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

export function validObservation(value: unknown): value is Observation {
  if (typeof value !== "object" || !value) return false;
  const row = value as Observation;
  return row.version === version && models.includes(row.model) &&
    typeof row.batch === "string" && /^[a-f0-9]{32}$/.test(row.batch) &&
    typeof row.measuredAt === "string" && Number.isFinite(Date.parse(row.measuredAt)) &&
    (row.reportedModel === null || (typeof row.reportedModel === "string" && /^[a-zA-Z0-9_.:-]{1,100}$/.test(row.reportedModel))) &&
    count(row.elapsedMs) && (row.inputTokens === null || count(row.inputTokens)) &&
    (row.outputTokens === null || count(row.outputTokens)) &&
    (row.checks === null || (Array.isArray(row.checks) && row.checks.length === cases.length && row.checks.every(v => typeof v === "boolean")));
}

export function totalTokens(row: DisplayObservation) {
  return row.inputTokens === null || row.outputTokens === null ? null : row.inputTokens + row.outputTokens;
}
