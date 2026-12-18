import { isStartupEvidenceText } from "./startup-evidence";
import type { ProjectMemoryEntry } from "./project-learning";

// A new capture lane for first-person choices about named work. A casual personal
// preference, a quote, or an instruction for one reply is outside that lane.
const temporary = /\b(?:today|tonight|this time|this once|just once|one[- ]off|for now|for the moment|temporar(?:y|ily)|until|(?:this|the next) (?:reply|answer|chat|session|turn|task|conversation|request|draft|batch|run)|(?:don['’]t|do not|never) (?:remember|save|store|retain|record)|off the record|keep (?:it|this) private)\b/iu;
export function canCaptureProjectPreference(message: string) {
  return !temporary.test(message) && !/\b(?:in|for|from) (?:my |our |the |an? )?(?:other|another|different) (?:project|workspace)\b/iu.test(message) &&
    !/(?:^|\n)\s*(?:copied (?:text|from\b[^\n]*)|(?:someone|they|the assistant) (?:said|wrote)):\s*/iu.test(message);
}

const deliverable = /\b(?:projects?|release notes|change ?logs?|summar(?:y|ies)|reports?|documentation|docs|code|commits?|tests?|exports?|imports?|manifests?|dashboard|interface|layouts?|format|design|theme|updates?|briefs?|charts?|tables?|replies|responses|headings?|captions?|drafts?|reviews?)\b/iu;
const qualified = /\b(?:and|or|but|if|when|unless|except|only|maybe|sometimes|usually|probably|perhaps|apparently|think|guess|said|says|according to|instead of|rather than|because|should|might|could|would|previously|used to|not|never|other project|another project)\b/iu;
const plain = /^[\p{L}\p{N}][\p{L}\p{N} +#_-]{0,95}$/u;
const privateField = /\b(?:password|passphrase|secret|credentials?|passcode|pin(?: code)?|(?:recovery|backup|security|verification|one[- ]time) (?:codes?|keys?|phrases?)|(?:api|private|access) keys?|(?:access|refresh|bearer) tokens?|(?:employee|patient|account|customer|user|member|tax) (?:id|number)|(?:phone|mobile|passport|insurance|social security) number|(?:full|legal|real|patient) name|signing as|email address|home address|date of birth)\b/iu;
const privateIdentifier = /\d{5,}|\b(?:gh[pousr]_|github_pat_|xox[baprs]-|(?:sk|rk)_(?:test|live)_)[a-z0-9_-]+|\b\d{1,6}\s+(?:[\p{L}-]+\s+){1,4}(?:street|st|road|rd|lane|ln|avenue|ave|drive|dr|boulevard|blvd)\b/iu;
const reference = /^(?:it|them|as before|(?:the )?(?:same|usual|previous)(?: (?:one|format|style|choice|option))?|(?:this|that|these|those)(?: (?:one|format|style|choice|option)s?)?)$/iu;

export function isPreferenceStatement(text: string) {
  return /^(?:(?:for [^,\n]+|actually|correction|on second thought)[,:]\s*){0,3}(?:i|we) (?:(?:no longer |now )?prefer\b|(?:no longer have a|have no) preference\b)/iu.test(text.trim());
}

export function projectPreference(text: string) {
  if (!/\bprefer(?:ence)?\b/iu.test(text) || !isStartupEvidenceText(text) || !canCaptureProjectPreference(text)) return;
  const raw = text.trim().replace(/[.!]$/u, "").replace(/^for this project,\s*/iu, "");
  const statement = raw.replace(/^(?:actually|correction|on second thought)[,:]\s*/iu, "");
  const leading = /^for ([^,]+),\s*(.+)$/iu.exec(statement);
  const body = leading?.[2] ?? statement;
  const change = /^(?:i|we) no longer prefer (.+)$/iu.exec(body);
  const set = /^(?:i|we) (now )?prefer (.+)$/iu.exec(body);
  const clear = /^(?:i|we) (?:no longer have a|have no) preference(?: for (.+))?$/iu.exec(body);
  if (!change && !set && !clear) return;
  const choice = change?.[1] ?? set?.[2] ?? "";
  const parts = !leading && /^(.+?) for (.+)$/iu.exec(choice);
  const scope = (leading?.[1] ?? clear?.[1] ?? (parts ? parts[2] : "")).trim();
  const value = (leading ? choice : parts ? parts[1] : "").trim();
  const normalized = text.normalize("NFKC");
  if ((clear && leading && clear[1]) || !plain.test(scope) || !deliverable.test(scope) ||
      privateField.test(normalized) || privateIdentifier.test(normalized) || reference.test(value) ||
      (!clear && !plain.test(value)) || qualified.test(scope + " " + value) || /\bfor\b/iu.test(scope + " " + value)) return;
  return { scope, value: clear || change ? null : value, previous: change ? value : null,
    revision: raw !== statement || !!set?.[1] || !!clear || !!change };
}

// A clause isolated by the general chat parser has lost its surrounding attribution.
// Check the original turn before accepting it as the operator's own preference.
export function isDirectPreferenceTurn(message: string) {
  if (!canCaptureProjectPreference(message)) return false;
  return message.trim().split(/(?<=[.!?])\s+|\r?\n+/u).every(part => {
    const line = part.trim();
    return !line || /^(?:thanks|thank you|please remember (?:this|these) (?:project )?preferences?)[.!]?$/iu.test(line) ||
      !!projectPreference(line);
  });
}

// Only the composer can establish that the request came from the operator.
// Matching these words inside a paste never grants permission on its own.
export function pastedProjectPreference(message: string) {
  const text = message.trim();
  const request = /^(?:please )?(?:remember|save) (?:this|that)(?: as my (?:project )?preference| (?:project )?preference)?[.:!]?$/iu;
  const before = /^([^.!:\n]+[.!:]?)\s+((?:I |we |for |actually, |correction: ).+)$/iu.exec(text);
  const after = /^(.+[.!])\s+((?:please )?(?:remember|save) .+)$/iu.exec(text);
  if (before && request.test(before[1]) && projectPreference(before[2])) {
    return { statement: before[2], prefix: before[1] };
  }
  if (after && request.test(after[2]) && projectPreference(after[1])) {
    return { statement: after[1], suffix: after[2] };
  }
  if (projectPreference(text)) return { statement: text };
}

export function preferenceName(text: string) {
  return text.trim().toLowerCase().replace(/\s+/gu, " ");
}

export function preferenceScope(text: string) {
  return preferenceName(text).replace(/^(?:the|our|my|a|an) /u, "");
}

/** Withdrawing A leaves an independently stated B intact. A blanket withdrawal
 * or more than one remaining value still calls for clarification. */
export function remainingPreferenceChoices(entries: ProjectMemoryEntry[]) {
  if (entries.length < 2) return entries;
  const preferences = entries.map(entry => projectPreference(entry.text));
  const positive = new Set(preferences.flatMap(p => p?.value ? [preferenceName(p.value)] : []));
  if (positive.size !== 1) return entries;
  return entries.filter((entry, index) => {
    const withdrawn = preferences[index]?.previous;
    return !withdrawn || !entry.supersedesDecisionId || positive.has(preferenceName(withdrawn));
  });
}

/** Reapply admission to recognisable older rows without rewriting the source archive. */
export function preferenceEvidence<T extends Pick<ProjectMemoryEntry, "sourceType" | "kind" | "text"> & { sourceLabel?: string }>(entry: T): T | null {
  if ((entry.sourceType !== "codex-chat" && entry.sourceType !== "jarvis") || !isPreferenceStatement(entry.text)) return entry;
  if (entry.kind !== "decision" || !projectPreference(entry.text) ||
      (entry.sourceType === "codex-chat" && entry.sourceLabel !== "User message")) return null;
  return entry.sourceType === "jarvis" && entry.sourceLabel !== "User message" ? { ...entry, sourceLabel: "User message" } : entry;
}
