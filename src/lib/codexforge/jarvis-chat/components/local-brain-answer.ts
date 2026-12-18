import { chosenValue } from "../../brain/learning/decision-change";
import { formatDecisionOutcomeCounts, summarizeDecisionOutcomes } from "../../brain/learning/decision-outcome-summary";
import { outcomeReportId, type RepeatedOutcome } from "../../brain/learning/outcome-identity";
import { isExecutedReport } from "../../brain/learning/outcome-recap";
import { searchDecisionHistories, type ProjectMemoryEntry } from "../../brain/learning/project-learning";
import { searchResultHistory, type ResultObservation } from "../../brain/learning/similar-work";

// Keep a decision lookup distinguishable from a draft asking Jarvis to do new work.
export function decisionSubject(question: string): string | null {
  const direct = /^(?:decision (?:history|lookup)|(?:current |latest )?decision|what(?: is| was|['’]s) (?:our |the )?(?:current |latest )?decision|what did we decide(?: to use)?|what (?:has )?changed)\s*(?::|\b(?:for|on|about)\b)\s*(.*)$/iu.exec(question);
  const leading = /^for\s+(.+?)[,;]\s*(?:what (?:has )?changed|what did we decide|what is (?:our|the) (?:current )?decision)\b/iu.exec(question);
  const named = /^what(?: is| was|['’]s) (?:our |the )?(?:current |latest )?(.+?) decision\b/iu.exec(question);
  const subject = direct?.[1] ?? leading?.[1] ?? named?.[1];
  if (subject === undefined) return /^(?:decision history|decision lookup|what did we decide|what (?:is|was) (?:our|the) (?:current )?decision)[?!.]?$/iu.test(question) ? "" : null;
  return subject.split(/[,;?]|\s+and\s+(?:what|which|how)\b/iu)[0].trim().replace(/[.!]+$/u, "");
}

function name(value: string) {
  return value.normalize("NFKC").toLowerCase().trim().replace(/^(?:the|a|an|our)\s+/u, "").replace(/[.!?]+$/u, "");
}
function subjectWords(value: string) {
  return name(value).match(/[\p{L}\p{N}]+(?:[./_-][\p{L}\p{N}]+|[+#]+)*/gu) ?? [];
}

export function resultSubject(query: string) {
  const explicit = /^result history(?:\s+(?:for|about|of)\b|\s*:)?\s*(.*)$/iu.exec(query);
  const question = /^was (.+?) (?:re-?run|repeated|restated)\b/iu.exec(query);
  return explicit?.[1] ?? question?.[1] ?? null;
}

export function composerResultHistory(entries: readonly ProjectMemoryEntry[], query: string, subject: string | null,
  repeats: readonly RepeatedOutcome[] = []) {
  if (subject === null) return searchResultHistory(entries, query, repeats);
  const required = subjectWords(subject).filter(word => !["result", "results", "report", "reports"].includes(word));
  if (!required.length) return;
  const owners = new Map(entries.filter(e => e.kind === "decision").map(e => [e.id, e.text]));
  const matching = entries.filter(entry => {
    const words = new Set(subjectWords(entry.text + " " + (owners.get(entry.relatedDecisionId ?? "") ?? "")));
    return required.every(word => words.has(word));
  });
  return searchResultHistory(matching, query, repeats);
}

/** Require every named subject word. An incidental hit on "fixture" cannot answer a question about an unknown fixture. */
export function decisionChoices(entries: readonly ProjectMemoryEntry[], question: string, subject: string | null) {
  if (subject === null) return searchDecisionHistories(entries, question);
  const literal = name(subject);
  const words = subjectWords(literal);
  if (!words.length) return [];
  const score = (decision: ProjectMemoryEntry) => {
    const scope = name(chosenValue(decision)?.scope ?? "");
    const statement = name(decision.text);
    if (literal === scope || literal === statement) return 2;
    const terms = new Set(subjectWords(statement));
    return words.every(word => terms.has(word)) ? 1 : 0;
  };
  const replaced = new Set(entries.map(entry => entry.supersedesDecisionId));
  const candidates = entries.filter(entry => entry.kind === "decision" && !entry.unresolvedDecisionChange &&
    !entry.supersededByDecisionId && !replaced.has(entry.id));
  const choices = new Map<string, { score: number; chain: ProjectMemoryEntry[] }>();
  const add = (chain: ProjectMemoryEntry[]) => {
    const rank = Math.max(...chain.map(score));
    if (rank) choices.set(chain[0].id, { score: rank, chain });
  };
  for (const chain of searchDecisionHistories(entries, "Decision history for " + subject)) add(chain);
  for (const entry of candidates) {
    if (choices.has(entry.id) || !score(entry)) continue;
    if (!entry.supersedesDecisionId) add([entry]);
    else {
      const chain = searchDecisionHistories(entries, entry.text).find(group => group[0].id === entry.id);
      if (chain) add(chain);
    }
  }
  const matches = [...choices.values()];
  const best = Math.max(...matches.map(choice => choice.score));
  return matches.filter(choice => choice.score === best).map(choice => choice.chain)
    .sort(([a], [b]) => a.text.localeCompare(b.text) || a.id.localeCompare(b.id));
}

type Line = { label: string; entry?: ProjectMemoryEntry };
const answerBudget = 1200;

/** Keep citations whole. Budget the source list together with the excerpts that reference it. */
function compact(lines: Line[]) {
  const sources = new Map<string, number>();
  const visible: string[] = [];
  let omitted = false;
  const footer = () => [...sources].map(([id, n]) => `[${n}] ${id}`);
  for (const { label, entry } of lines) {
    const id = entry && outcomeReportId(entry);
    const added = id && !sources.has(id);
    if (added) sources.set(id, sources.size + 1);
    const text = entry?.text.trim().replace(/\s+/gu, " ") ?? "";
    const excerpt = text.length > 160 ? text.slice(0, 159).trimEnd() + "…" : text;
    const line = id ? `${label} [${sources.get(id)}] · ${excerpt}` : label;
    if ([...visible, line, ...footer()].join("\n").length > answerBudget - 50) {
      if (added) sources.delete(id);
      omitted = true;
    } else visible.push(line);
  }
  return [...visible, ...(omitted ? ["More evidence is available in the full history."] : []), ...footer()].join("\n");
}

export function decisionAnswer(versions: readonly ProjectMemoryEntry[], entries: readonly ProjectMemoryEntry[], repeats: readonly RepeatedOutcome[] = []) {
  const counts = summarizeDecisionOutcomes(entries, true);
  const lines: Line[] = [];
  for (const [i, decision] of versions.slice(0, 2).entries()) {
    const label = i === 0 ? "Current" : "Earlier";
    lines.push({ label: label + " decision", entry: decision });
    const outcomes = entries.filter(entry => entry.relatedDecisionId === decision.id && entry.kind !== "decision");
    const ids = new Set(outcomes.map(entry => entry.id));
    const recaps = new Set(repeats.filter(pair => ids.has(pair.original.id)).map(pair => outcomeReportId(pair.repeat)));
    const summary = counts.get(decision.id);
    lines.push({ label: label + " results · " + (summary ? formatDecisionOutcomeCounts(summary) : "No recorded outcomes") +
      (recaps.size ? ` · ${recaps.size} repeated ${recaps.size === 1 ? "report" : "reports"}, 0 additional checks` : "") });
    const passed = outcomes.filter(entry => entry.kind === "worked");
    const failed = outcomes.filter(entry => entry.kind === "did-not-work");
    for (const entry of [...passed.slice(0, 1), ...failed.slice(0, 1), ...passed.slice(1), ...failed.slice(1)].slice(0, 3)) {
      lines.push({ label: label + (entry.kind === "worked" ? " passed" : " failed"), entry });
    }
    if (outcomes.length > 3) lines.push({ label: `Showing 3 of ${outcomes.length} saved observations for this version.` });
  }
  if (versions.length > 2) lines.push({ label: `${versions.length - 2} older versions in full history.` });
  return compact(lines);
}

export function resultAnswer(history: readonly ResultObservation[]) {
  const recaps = history.filter(row => row.label === "Repeated report · 0 new results");
  const reruns = history.filter(row => row.label === "Executed rerun · 1 new result" && isExecutedReport(row.entry));
  const representatives = new Set([history[0], recaps.at(-1), reruns.at(-1), history.at(-1)]);
  const selected = history.length <= 4 ? history : history.filter(row => representatives.has(row));
  const lines = selected.map(({ entry, label }) => ({
    label: label + (isExecutedReport(entry) ? ` · Run ID ${entry.outcomeRunId}` : ""), entry
  }));
  return compact([...(selected.length < history.length ? [{
    label: `Showing ${selected.length} of ${history.length} observations. The full history includes ${recaps.length} repeated ${recaps.length === 1 ? "report" : "reports"} (0 new results) and ${reruns.length} verified ${reruns.length === 1 ? "rerun" : "reruns"}.`
  }] : []), ...lines]);
}
