import type { ProjectMemoryEntry } from "./project-learning";
import { isStartupEvidenceText } from "./startup-evidence";
import { preferenceName, preferenceScope, projectPreference, remainingPreferenceChoices } from "./project-preference";

export type DecisionChange = Readonly<{
  previous: string | null;
  replacementText: string;
  scope: string | null;
  runsPlannedTest?: true;
  requiresScopedPlan?: true;
  valueOnly?: true;
}>;

export function isPlanningRestriction(text: string) {
  return /^(?:(?:please|let['’]s)\s+)?keep\s+(?:this|it|this (?:task|test|check|validation|chat|review))\s+(?:strictly\s+)?(?:planning[- ]only|in planning mode)(?:\s+for now)?[.!]?$/iu.test(text.trim());
}

export function planningRevisionLines({ planningRevision }: ProjectMemoryEntry): string[] {
  if (!planningRevision || !isPlannedTestDecision(planningRevision.restriction) ||
      !isStartupEvidenceText(planningRevision.request)) return [];
  return [
    "Superseded instruction in that chat — " + JSON.stringify(planningRevision.restriction),
    "Operator’s replacement request — " + JSON.stringify(planningRevision.request),
  ];
}

// Use the operator's own bounded description of the test, never infer its subject from an assistant reply.
export function plannedTestScope(task: string) {
  if (!isStartupEvidenceText(task)) return null;
  const sentence = task.trim();
  if (sentence.endsWith("?") && !/^(?:can|could|would|will) you\s/iu.test(sentence)) return null;
  const action = sentence.replace(/[.!?]$/u, "")
    .replace(/^(?:(?:can|could|would|will) you\s+|let['’]s\s+)?(?:please\s+)?(?:just\s+)?/iu, "")
    .replace(/^help (?:me|us) (?:to )?(?=plan\s)/iu, "");
  if (/[?!;"“”]|\.\s/u.test(action) || /\b(?:and(?: then)?|then)\s+(?:actually\s+)?(?:run|execute)\b/iu.test(action)) return null;
  const named = /^plan\s+(?:a|the)\s+(?:test|check|validation)\s+(for|of|to)\s+(.+)$/iu.exec(action);
  if (named) return (named[1].toLowerCase() === "to" ? "to " : "for ") + named[2];
  const namedTest = /^plan\s+((?:a|an|the|our)\s+(?:[\p{L}\p{N}_-]+\s+)+(?:test|check|trial|validation))$/iu.exec(action);
  if (namedTest && !/\b(?:if|unless|whether|or|and|without|except|not|never|instead|before|after)\b/iu.test(namedTest[1])) return namedTest[1];
  const described = /^(?:draft|outline|write|prepare|create|make|give me|sketch)\s+(?:a|the)\s+(?:[\w-]+\s+){0,4}plan\s+(to .+|for .+)$/iu.exec(action);
  const direct = /^plan\s+how\s+(to\s+(?:test|check|validate|verify)\s+.+)$/iu.exec(action);
  const scope = described?.[1] ?? direct?.[1];
  if (!scope) return null;
  const test = /\b(?:test(?:ing)?|check(?:ing)?|validat(?:e|ing|ion)|verif(?:y|ying|ication))\b/iu.exec(scope);
  if (!test || /\b(?:avoid|skip|defer|postpone|stop|without|not|never|whether|instead of|[\w]+n['’]t)\b/iu.test(scope.slice(0, test.index))) return null;
  return scope;
}

export function scopeFromPlanningDecision(text: string) {
  const parts = /^(.+[.!?])\s+(keep\s+.+|please keep\s+.+|let['’]s keep\s+.+)$/iu.exec(text);
  return plannedTestScope(parts && isPlanningRestriction(parts[2]) ? parts[1] : text);
}

export function isPlannedTestDecision(text: string) {
  return isPlanningRestriction(text) || !!scopeFromPlanningDecision(text);
}

/** A deictic execution request needs the immediately preceding operator's plan in this same chat. */
function plannedTestChange(text: string): DecisionChange | null {
  const sentence = text.trim().replace(/^(?:ok(?:ay)?|yes|actually|on second thought|change of plans?)(?:\s+please)?[, ]+/iu, "");
  if (sentence.endsWith("?") && !/^(?:can|could|would|will) you\s/iu.test(sentence)) return null;
  const request = sentence.replace(/^(?:(?:can|could|would|will) you\s+|let['’]s\s+)?(?:please\s+)?(?:actually\s+)?/iu, "").replace(/[.!?]$/u, "");
  const followUp = /,?\s+(?:and|then)\s+(?:check|verify|confirm|record|report|compare|see|open)\b[^?!]*$/iu.exec(request)?.[0] ?? "";
  const action = request.slice(0, request.length - followUp.length)
    .replace(/\s+(?:instead of|rather than) (?:just )?planning (?:it|(?:this|that|the) (?:test|check|validation))$/iu, "")
    .replace(/,?\s+please$/iu, "")
    .replace(/(?:\s+(?:for (?:me|us)|now|instead))+$/iu, "");
  const namesTest = /^(?:go ahead and )?(?:run|execute) (?:that|this|the(?: planned)?) (?:test|check|validation)$/iu.test(action);
  const goAhead = /^(?:(?:go ahead and )?(?:do|run|execute) (?:it|that)|go ahead(?: with (?:it|that|(?:this|that|the) (?:test|check|validation|plan)))?)$/iu.test(action);
  const refersToPlan = /^(?:go ahead and )?(?:run|execute) (?:the|that) (?:test|check|trial|validation) (?:that )?we (?:just )?planned$/iu.test(action);
  if (!namesTest && !goAhead && !refersToPlan) return null;
  if (/\b(?:if|unless|instead|maybe|or)\b/iu.test(followUp.replace(/\b(?:see|check|verify|confirm|find out) if\b/giu, ""))) return null;
  const replacementText = "In the original chat, the operator asked to run the previously planned test" + followUp + ".";
  return isStartupEvidenceText(replacementText) ? {
    runsPlannedTest: true, ...(!namesTest ? { requiresScopedPlan: true } : {}), previous: null, scope: null, replacementText,
  } : null;
}

const tentativeOrReported = /\b(?:if|unless|whether|when|maybe|perhaps|possibly|probably|might|may|could|would|should|consider|considering|suggest|recommend|try|trying|experiment|example|hypothetical|suppose|imagine|said|says|quoted|proposed|thinking|think|wonder|hope|plan to|want to see|or)\b/iu;
const qualifiedChange = /\b(?:except|only|until|temporarily|also|additionally|alongside|together with|as well|in addition|as a backup|and (?:then|keep|use|switch|add|remove|replace|update|set|enable|disable))\b/iu;
const correctionLead = /^(?:actually|on second thought|change of plans?|scratch that|correction|no[, ]+actually|(?:we|i)(?:'ve| have)? changed (?:our|my) minds?)[,:!.\s—-]+/iu;

export function isCorrectionCue(text: string) {
  const cue = text.trim().replaceAll("’", "'") + " ";
  return correctionLead.test(cue) && cue.replace(correctionLead, "") === "" && isStartupEvidenceText(text);
}
const commitmentLead = /^(?:please\s+|let(?:'s| us)\s+|(?:we|i)(?:'ll| will)\s+|(?:we|i)(?:'ve| have)? (?:decided|agreed) to\s+|(?:decision|decided)\s*:\s*)/iu;
const preferenceLead = /^(?:i|we)(?:'d| would) rather (?=(?:use|go with|choose|adopt)\s)/iu;
const attribute = /\b(?:database|engine|format|provider|service|tool|system|color|colour|font|frequency|choice|policy|setting|strategy|schedule|method)$/iu;

function clean(text: string) {
  return text.trim().replace(/[,.!;]+$/u, "").trim();
}

function splitPurpose(text: string): { value: string; scope: string | null } {
  const parts = /^(.+?)\s+for\s+(.+)$/iu.exec(text);
  return parts ? { value: clean(parts[1]), scope: clean(parts[2]) } : { value: clean(text), scope: null };
}

const articles = /^(?:the|a|an|our|my)\s+/iu;
function tokens(text: string) {
  // Keep technical identifiers distinct, e.g. C, C#, C++ and Node.js.
  return (text.toLowerCase().replace(articles, "").match(/[\p{L}\p{N}]+(?:[./_-][\p{L}\p{N}]+|[+#]+)*/gu) ?? [])
    .map(word => word.length > 3 && !/(?:ss|is|us|ics)$/u.test(word) ? word.replace(/s$/u, "") : word);
}

function samePhrase(left: string, right: string) {
  const a = tokens(left), b = tokens(right);
  return a.length > 0 && a.length === b.length && a.every((token, index) => token === b[index]);
}

function scopeMatches(left: string, right: string) {
  // "The export database" can refer to a choice written "for exports". Two explicitly
  // different settings, e.g. "export format" and "export database", remain distinct.
  return samePhrase(left, right) || (attribute.test(left) && samePhrase(left.replace(/\s+\S+$/u, ""), right)) ||
    (attribute.test(right) && samePhrase(left, right.replace(/\s+\S+$/u, "")));
}

function statedChange(previous: string | null, next: string, topic: string | null): DecisionChange | null {
  const target = splitPurpose(next);
  const original = previous ? splitPurpose(previous) : null;
  const scopes = [topic, target.scope, original?.scope].filter((s): s is string => !!s);
  if (scopes.some(s => !scopeMatches(s, scopes[0]))) return null;
  const scope = scopes[0] ?? null;
  if (!target.value || /^(?:that|this|it|the other one|something else|the alternative)$/iu.test(target.value) ||
      /\b(?:instead|rather than|not|never|without|but|because|and then)\b/iu.test(target.value) ||
      (original && samePhrase(original.value, target.value))) return null;
  const named = original && !/^(?:(?:that|this|it)(?: (?:one|decision|choice|plan|approach))?|(?:our|the) (?:prior|previous|old|earlier) decision)$/iu.test(original.value)
    ? original.value : null;
  const replacementText = "Use " + target.value + (scope ? " for " + scope : "") + ".";
  if (!isStartupEvidenceText(replacementText)) return null;
  return { previous: named, replacementText, scope };
}

/** Recognize an operator committing to change a choice, never a suggestion or a request to build change detection. */
export function parseDecisionChange(text: string, cue?: string): DecisionChange | null {
  if (cue !== undefined) {
    if (!isCorrectionCue(cue)) return null;
    text = cue + " " + text;
  }
  if (!isStartupEvidenceText(text) || /[";“”]/u.test(text)) return null;
  const explicit = projectPreference(text);
  if (explicit) return { previous: explicit.previous, replacementText: text, scope: explicit.scope };
  const execution = plannedTestChange(text);
  if (execution) return execution;
  if (text.includes("?")) return null;
  let action = clean(text.replaceAll("’", "'")).replace(/^(?:can|could|would|will) you\s+(?:please\s+)?/iu, "");
  const marked = correctionLead.test(action);
  action = action.replace(correctionLead, "");
  let scope: string | null = null;
  const scoped = /^for\s+([^,]+),\s*(.+)$/iu.exec(action);
  if (scoped) { scope = clean(scoped[1]); action = scoped[2]; }
  // In "I'd rather use X", "would" expresses a preference. A condition or
  // hedge anywhere else in the choice still prevents it from revising memory.
  const preference = preferenceLead.test(action);
  action = action.replace(preferenceLead, "");
  const assertion = scope ? scope + " " + action : action;
  if (tentativeOrReported.test(assertion) || qualifiedChange.test(assertion)) return null;
  action = action.replace(commitmentLead, "");
  action = action.replace(/^(?:we're|we are|i'm|i am) switching\s+/iu, "switch ")
    .replace(/^(?:we're|we are|i'm|i am) replacing\s+/iu, "replace ")
    .replace(/^(?:we|i)(?:'ve| have)? switched\s+/iu, "switch ")
    .replace(/^(?:we|i)(?:'ve| have)? replaced\s+/iu, "replace ");
  const fromTo = /^(?:switch|change|move|migrate)(?:\s+(.+?))?\s+from\s+(.+?)\s+to\s+(.+)$/iu.exec(action);
  if (fromTo) {
    const topic = fromTo[1] ?? null;
    if (scope && topic && !scopeMatches(scope, topic)) return null;
    return statedChange(fromTo[2], fromTo[3], scope ?? (/^(?:decision|choice|plan|approach)$/iu.test(topic?.replace(articles, "") ?? "") ? null : topic));
  }
  const replace = /^replace\s+(.+?)\s+with\s+(.+)$/iu.exec(action);
  if (replace) return statedChange(replace[1], replace[2], scope);
  const setting = /^(?:switch|change|update)\s+(.+?)\s+to\s+(.+)$/iu.exec(action);
  if (setting && attribute.test(setting[1])) {
    if (scope && !scopeMatches(scope, setting[1])) return null;
    return statedChange(null, setting[2], scope ?? setting[1]);
  }
  // "Make that weekly" borrows the setting from the conversation. "Make it"
  // also introduces ordinary tasks, so require a correction cue for that form.
  const make = /^make (that|it)\s+(.+?)(?:\s+instead)?$/iu.exec(action);
  if (make && (marked || make[1].toLowerCase() === "that" || /\sinstead$/iu.test(action))) {
    const change = statedChange(null, make[2], scope);
    return change ? { ...change, valueOnly: true } : null;
  }
  const selection = /^(use|go with|choose|adopt|switch to)\s+(.+)$/iu.exec(action);
  if (!selection) {
    // In "Actually, TSV instead" the preceding choice supplies the missing verb and subject.
    const value = marked && /^([\p{L}\p{N}][\p{L}\p{N}./+#_-]*)\s+instead$/iu.exec(action);
    const change = value && statedChange(null, value[1], scope);
    return change ? { ...change, valueOnly: true } : null;
  }
  const contrast = /^(.+?)(?:,?\s+(?:instead of|rather than)\s+|,\s*not\s+)(.+)$/iu.exec(selection[2]);
  if (contrast) {
    const change = statedChange(contrast[2], contrast[1], scope);
    return preference && change ? { ...change, valueOnly: true } : change;
  }
  const trailing = /\s+instead$/iu.test(selection[2]);
  if (!marked && !preference && !trailing && selection[1].toLowerCase() !== "switch to") return null;
  const change = statedChange(null, selection[2].replace(/\s+instead$/iu, ""), scope);
  return change && (preference || (cue && !change.scope)) ? { ...change, valueOnly: true } : change;
}

export function chosenValue(entry: ProjectMemoryEntry) {
  const preference = projectPreference(entry.text);
  if (preference) return { value: preference.value ?? "no preference", scope: preference.scope };
  let text = clean(entry.text.replaceAll("’", "'")).replace(/^(?:we|i)(?:'ve| have)? (?:chose|selected|picked|adopted|went with|opted for)\s+/iu, "")
    .replace(commitmentLead, "");
  if (/\b(?:not|never|avoid|drop|stop|remove|without|instead|won't|don't|cannot|can't|if|unless|except|only|and|but)\b/iu.test(text)) return null;
  const setting = /^set\s+(.+?)\s+to\s+(.+)$/iu.exec(text);
  if (setting) return { value: clean(setting[2]), scope: setting[1].replace(articles, "") };
  const scoped = /^for\s+([^,]+),\s*(.+)$/iu.exec(text);
  if (scoped) text = scoped[2];
  const value = splitPurpose(text.replace(/^(?:use|using|choose|keep|adopt|go with|stick with)\s+/iu, ""));
  return { value: value.value, scope: scoped?.[1] ?? value.scope };
}

export function refersToEarlierVersion(text: string) {
  return /\b(?:previous(?:ly)?|earlier|formerly|former|original(?:ly)?|older|oldest|prior|superseded|legacy)\b/iu.test(text);
}

/** Recover an orphaned report only when its own words identify one applicable decision version. */
export function linkVersionReports(byId: Map<string, ProjectMemoryEntry>) {
  const choices = [...byId.values()].flatMap(entry => {
    if (entry.kind !== "decision" || entry.unresolvedDecisionChange) return [];
    const choice = chosenValue(entry);
    if (!choice?.scope) return [];
    return [{ entry, value: tokens(choice.value).join(" "), scope: tokens(choice.scope).join(" ") }];
  });
  if (!choices.some(({ entry }) => entry.supersedesDecisionId)) return;
  for (const report of byId.values()) {
    if (report.kind === "decision" || report.relatedDecisionId ||
        (report.sourceType !== "jarvis" && report.sourceType !== "codex-chat")) continue;
    // A retrospective comparison can refer to an earlier use of exactly the same format.
    if (refersToEarlierVersion(report.text)) continue;
    const evidence = " " + tokens(report.text).join(" ") + " ";
    const at = Date.parse(report.at);
    const named = choices.filter(({ entry, value, scope }) =>
      entry.sourceId === report.sourceId && entry.sourceType === report.sourceType && Date.parse(entry.at) <= at &&
      evidence.includes(" " + value + " ") && evidence.includes(" " + scope + " "));
    const active = named.filter(({ entry }) => {
      const successor = entry.supersededByDecisionId && byId.get(entry.supersededByDecisionId);
      return !entry.supersededByDecisionId || (successor && Date.parse(successor.at) > at);
    });
    if (active.length !== 1) continue;
    const [target] = active;
    if (!target.entry.supersedesDecisionId || Date.parse(target.entry.at) === at) continue;
    // A repeated choice is unambiguous within a confirmed chain. A second value or an
    // independently recorded choice with the same wording keeps the report unresolved.
    const lineage = new Set<string>();
    let version: ProjectMemoryEntry | undefined = target.entry;
    while (version && !lineage.has(version.id)) {
      lineage.add(version.id);
      version = version.supersedesDecisionId ? byId.get(version.supersedesDecisionId) : undefined;
    }
    if (named.every(choice => lineage.has(choice.entry.id) && choice.value === target.value)) {
      byId.set(report.id, { ...report, relatedDecisionId: target.entry.id });
    }
  }
}

// A bare purpose ("for dispatch") can apply to quite different choices. Require
// a shared noun, a specifically named setting, or two values of a known setting.
const valueFamilies = [
  /^(?:sqlite|postgres(?:ql)?|mysql|mariadb|mongodb|dynamodb|duckdb|redis|sql server)$/iu,
  /^(?:csv|tsv|jsonl?|ndjson|yaml|yml|xml|parquet|avro|xlsx|pdf)$/iu,
  /^(?:daily|weekly|monthly|hourly|nightly|quarterly|yearly|annually)$/iu,
  /^(?:black|white|red|blue|green|amber|orange|yellow|purple|gray|grey|cobalt|teal)$/iu,
];

function comparableChoices(oldValue: string, newValue: string, namedSetting: boolean, immediate: boolean) {
  if (namedSetting || valueFamilies.some(family => family.test(oldValue) && family.test(newValue))) return true;
  const a = tokens(oldValue), b = tokens(newValue);
  if (a.length > 1 && b.length > 1) return a.at(-1) === b.at(-1);
  return immediate && a.length === 1 && b.length === 1;
}

function operatorEntry(entry: ProjectMemoryEntry) {
  return entry.kind === "decision" && (entry.sourceType === "jarvis" ||
    (entry.sourceType === "codex-chat" && entry.sourceLabel === "User message"));
}

/** Match only a unique active, earlier choice. Equal timestamps need recorded conversational order. */
export function resolveDecisionChangeTarget(entry: ProjectMemoryEntry, activeEntries: readonly ProjectMemoryEntry[]) {
  const change = operatorEntry(entry) ? parseDecisionChange(entry.text, entry.changeCue) : null;
  const none = { target: null, ambiguous: false };
  if (!change) return none;
  if (change.runsPlannedTest) {
    const target = activeEntries.find(candidate => candidate.id === entry.changeContextId && candidate.kind === "decision" &&
      candidate.sourceId === entry.sourceId && candidate.sourceType === entry.sourceType && !candidate.supersededByDecisionId &&
      !candidate.unresolvedDecisionChange && candidate.at <= entry.at &&
      (change.requiresScopedPlan ? scopeFromPlanningDecision(candidate.text) : isPlannedTestDecision(candidate.text)));
    return { target: target ?? null, ambiguous: !target };
  }
  const preference = projectPreference(change.replacementText);
  if (preference) {
    const prior = remainingPreferenceChoices(activeEntries.filter(candidate => {
      if (!operatorEntry(candidate) || candidate.id === entry.id || candidate.supersededByDecisionId || candidate.unresolvedDecisionChange ||
          candidate.at > entry.at || (candidate.at === entry.at && candidate.id !== entry.changeContextId)) return false;
      const earlier = projectPreference(candidate.text);
      return earlier && preferenceScope(earlier.scope) === preferenceScope(preference.scope) &&
        (!earlier.previous || !!candidate.supersedesDecisionId);
    }));
    if (!preference.revision) {
      // A new declaration starts a new choice after a uniquely established withdrawal.
      // Two independently stated positive preferences still require clarification.
      const cleared = prior.length === 1 && projectPreference(prior[0].text)?.value === null;
      return { target: cleared ? prior[0] : null, ambiguous: false };
    }
    const previous = preference.previous && preferenceName(preference.previous);
    const matches = previous ? prior.filter(candidate => preferenceName(projectPreference(candidate.text)?.value ?? "") === previous) : prior;
    return { target: matches.length === 1 ? matches[0] : null, ambiguous: matches.length > 1 || (!!previous && !matches.length) };
  }
  let conflictingValue = false;
  const nextValue = splitPurpose(change.replacementText.slice(4)).value;
  const matches = activeEntries.filter(candidate => {
    if (candidate.kind !== "decision" || candidate.id === entry.id || candidate.supersededByDecisionId || candidate.unresolvedDecisionChange) return false;
    const immediate = !!entry.changeContextId && candidate.id === entry.changeContextId &&
      candidate.sourceType === entry.sourceType && candidate.sourceId === entry.sourceId;
    if (candidate.at > entry.at || (candidate.at === entry.at && !immediate)) return false;
    const choice = chosenValue(candidate);
    if (!choice) return false;
    const namedSetting = !!change.scope && !!choice.scope && attribute.test(change.scope) && samePhrase(change.scope, choice.scope);
    if (change.valueOnly && (!immediate ||
        !comparableChoices(choice.value, nextValue, namedSetting, false))) return false;
    if (change.previous && !samePhrase(choice.value, change.previous)) {
      if (choice.scope && change.scope && scopeMatches(change.scope, choice.scope) &&
          (comparableChoices(choice.value, change.previous, namedSetting, immediate) ||
           comparableChoices(choice.value, nextValue, namedSetting, immediate))) conflictingValue = true;
      return false;
    }
    if (samePhrase(choice.value, nextValue)) return false;
    if (change.scope) return !!choice.scope && scopeMatches(change.scope, choice.scope) &&
      (!!change.previous || comparableChoices(choice.value, nextValue, namedSetting, immediate));
    return change.previous !== null || immediate;
  });
  if (matches.length === 1) return { target: matches[0], ambiguous: false };
  if (matches.length > 1 && !change.scope && entry.changeContextId) {
    const focus = matches.find(candidate => candidate.id === entry.changeContextId &&
      candidate.sourceType === entry.sourceType && candidate.sourceId === entry.sourceId);
    if (focus) return { target: focus, ambiguous: false };
  }
  return { target: null, ambiguous: matches.length > 1 || conflictingValue || !change.scope || !!change.valueOnly };
}

/** Keep the old, unambiguous purpose when the operator only names the new value. */
export function replacementDecisionText(change: DecisionChange, original: ProjectMemoryEntry) {
  if (change.runsPlannedTest) {
    const scope = scopeFromPlanningDecision(original.text);
    if (!scope) return change.replacementText;
    const subject = /^(?:for|to) /iu.test(scope) ? "the test " + scope.replace(/^to test /iu, "for ") : scope;
    const scoped = change.replacementText.replace("the previously planned test", () => subject);
    return isStartupEvidenceText(scoped) ? scoped : change.replacementText;
  }
  const inherited = !change.scope && chosenValue(original)?.scope;
  if (!inherited) return change.replacementText;
  const text = clean(change.replacementText) + " for " + inherited + ".";
  return isStartupEvidenceText(text) ? text : change.replacementText;
}
