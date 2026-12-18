import { chosenValue, parseDecisionChange } from "./decision-change";
import type { ProjectMemoryEntry } from "./project-learning";
import { canCaptureProjectPreference, preferenceName, preferenceScope, projectPreference, remainingPreferenceChoices } from "./project-preference";
import { phrase } from "./solution-intent";
import { isStartupEvidenceText } from "./startup-evidence";

type Question = { kind: "preference" | "apply" | "draft" | "current" | "original" | "previous" | "replacement" | "confirm";
  subject: string; value?: string; preferenceOnly?: boolean };

function requestedChoice(text: string): Question | undefined {
  if (!isStartupEvidenceText(text)) return;
  const query = text.trim().replace(/[.?!]$/u, "").replace(/^(?:(?:could|can|would) you )?(?:please )?/iu, "")
    .replace(/^(?:remind|tell|show) (?:me|us) /iu, "");
  if (/[?!;\n]|\.\s|\b(?:and|then|or|also|another project|other workspace)\b/iu.test(query)) return;
  const pref = /^(?:what (?:do (?:i|we) prefer|is (?:my|our) (?:saved |usual )?preference)|what (?:i|we) prefer) for (.+)$/iu.exec(query);
  if (pref) return { kind: "preference", subject: pref[1] };
  const task = /^(?:draft|prepare|write|format) (.+?) (?:using|with) (?:my|our) (?:usual|saved|preferred) (?:preference|format|style)$/iu.exec(query);
  if (task) return { kind: "apply", subject: task[1] };
  const draft = /^(?:draft|write|format) (.+)$/iu.exec(query);
  if (draft) return { kind: "draft", subject: draft[1] };
  const current = /^what did (?:i|we) (?:settle on|choose|agree to use|pick) for (.+)$/iu.exec(query);
  if (current) return { kind: "current", subject: current[1] };
  const previous = /^(?:what did (?:we|i) (?:originally|previously) (?:choose|use)|what was (?:my|our|the) (?:previous|prior) (?:choice|decision|preference)|what was (?:my|our) preference) for (.+)$/iu.exec(query);
  if (previous) return { kind: /\boriginally\b/iu.test(query) ? "original" : "previous", subject: previous[1],
    preferenceOnly: /\bpreference for\b/iu.test(query) };
  const replacement = /^what replaced (.+?) for (.+)$/iu.exec(query);
  if (replacement) return { kind: "replacement", subject: replacement[2], value: replacement[1] };
  const confirm = /^(?:are we still using|do we still use|did we settle on) (.+?) for (.+)$/iu.exec(query);
  if (confirm) return { kind: "confirm", subject: confirm[2], value: confirm[1] };
}

function author(entry: ProjectMemoryEntry) {
  if (entry.sourceType === "jarvis") return "Jarvis user message";
  if (entry.sourceType === "codex-chat" && entry.sourceLabel === "User message") return "Codex user message";
  if (entry.sourceType === "brain-review" && entry.sourceLabel === "Brain review" && entry.supersedesDecisionId) return "Brain decision review";
}

function cite(entry: ProjectMemoryEntry) {
  return entry.text + " " + author(entry) + " [" + entry.id + "]";
}

function choiceOf(entry: ProjectMemoryEntry) {
  if (!author(entry) || !isStartupEvidenceText(entry.text) || !isStartupEvidenceText(entry.id) ||
      !canCaptureProjectPreference(entry.text) || /https?:\/\/|[A-Z]:[\\/]|\/(?:Users|home)\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu.test(entry.text)) return;
  if (projectPreference(entry.text) || /^(?:use |set |(?:decision|decided): |(?:let['’]s|we will|we decided to|i decided to) use |(?:we|i) (?:chose|selected|picked|agreed to use) )/iu.test(entry.text)) {
    return chosenValue(entry);
  }
}

/** Entries have already passed the current workspace's capture and supersession rules. */
export function recallProjectChoice(question: string, entries: readonly ProjectMemoryEntry[]) {
  const request = requestedChoice(question);
  if (!request) return;
  const subject = phrase(request.subject);
  if (!/[\p{L}\p{N}]/u.test(subject)) return;
  const decisions = entries.filter(entry => entry.kind === "decision");
  const byId = new Map(decisions.map(entry => [entry.id, entry]));
  const retired = new Set(decisions.map(entry => entry.supersedesDecisionId));
  const matching = decisions.filter(entry => phrase(chosenValue(entry)?.scope ?? "") === subject);
  if (request.kind === "draft" && !matching.some(row => author(row) && projectPreference(row.text))) return;
  const current = remainingPreferenceChoices(matching.filter(entry => !entry.unresolvedDecisionChange && !retired.has(entry.id) &&
    !entry.supersededByDecisionId && author(entry) && (!projectPreference(entry.text)?.previous || !!entry.supersedesDecisionId)));
  const reply = (answer: string | null, records: ProjectMemoryEntry[] = [], guidance = "") => ({ answer, records, guidance });
  const clarify = () => reply("There are competing or unresolved choices for that subject. Which project choice do you mean?");
  const unsettled = decisions.some(entry => {
    if (!entry.unresolvedDecisionChange || !author(entry)) return false;
    const withdrawal = projectPreference(entry.text);
    if (withdrawal?.value === null) {
      // An unmatched withdrawal cannot retire a different value, or a new
      // declaration made after the withdrawal. Never guess among possible targets.
      const previous = withdrawal.previous && preferenceName(withdrawal.previous);
      return preferenceScope(withdrawal.scope) === subject && current.some(item => item.at <= entry.at &&
        (!previous || preferenceName(choiceOf(item)?.value ?? "") === previous));
    }
    const change = parseDecisionChange(entry.text, entry.changeCue);
    return matching.includes(entry) || matching.some(item => item.id === entry.changeContextId) ||
      (change?.scope ? phrase(change.scope) === subject : !!change?.previous &&
        current.some(item => phrase(choiceOf(item)?.value ?? "") === phrase(change.previous!)));
  });
  if (unsettled || current.length > 1) return clarify();
  const head = current[0];
  const headChoice = head && choiceOf(head);
  if (!headChoice) return request.kind === "draft" ? undefined :
    reply("I couldn’t find a current user-stated choice for that exact subject in this project. Which saved subject do you mean?");
  const versions = [head];
  const seen = new Set([head.id]);
  let newer = head;
  while (newer.supersedesDecisionId) {
    const prior = byId.get(newer.supersedesDecisionId);
    if (!prior || seen.has(prior.id) || prior.supersededByDecisionId !== newer.id || prior.unresolvedDecisionChange ||
        phrase(choiceOf(prior)?.scope ?? "") !== subject) return clarify();
    const withdrawnValue = projectPreference(newer.text)?.previous;
    if (withdrawnValue && preferenceName(withdrawnValue) !== preferenceName(projectPreference(prior.text)?.value ?? "")) return clarify();
    versions.push(prior);
    seen.add(prior.id);
    newer = prior;
  }
  const wantsPreference = request.kind === "preference" || request.kind === "apply" || request.kind === "draft";
  if (wantsPreference || request.preferenceOnly) {
    if (!versions.some(row => projectPreference(row.text))) return request.kind === "draft" ? undefined :
      reply("The project has a recorded decision. I couldn’t find an explicit user preference for that subject.");
  }
  if (wantsPreference) {
    const line = "Recorded project preference · " + cite(head);
    if (request.kind === "draft" && projectPreference(head.text)?.value === null) return;
    if (request.kind === "apply" && projectPreference(head.text)?.value === null) {
      return reply(line + "\nWhich style would you like for this draft?", [head]);
    }
    return request.kind === "preference" ? reply(line, [head]) : reply(null, [head], line);
  }
  if (request.kind === "replacement") {
    const prior = versions.filter((row, i) => i > 0 && phrase(choiceOf(row)!.value) === phrase(request.value!));
    if (!prior.length) return reply("I couldn’t verify a replacement for that value in the recorded decision history.");
    if (prior.length > 1) return reply("That value was replaced more than once. Which revision do you mean?");
    const successor = versions[versions.indexOf(prior[0]) - 1];
    const records = successor === head ? [prior[0], head] : [prior[0], successor, head];
    const lines = ["Earlier choice · " + cite(prior[0]), "Replacement · " + cite(successor)];
    if (successor !== head) lines.push("Current choice · " + cite(head));
    return reply(lines.join("\n"), records);
  }
  if (request.kind === "original" || request.kind === "previous") {
    const prior = request.kind === "original" && versions.length > 1 ? versions.at(-1) : versions[1];
    if (!prior) return reply("I found a current decision with no linked earlier choice. " + cite(head), [head]);
    return reply("Earlier choice · " + cite(prior) + "\nCurrent choice · " + cite(head), [prior, head]);
  }
  const confirms = request.kind === "confirm" && phrase(headChoice.value) === phrase(request.value!);
  return reply((confirms ? "Yes, that is the recorded choice. " : "Current recorded choice · ") + cite(head), [head]);
}
