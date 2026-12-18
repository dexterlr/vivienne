export type AnswerSource = { ordinal: number; messageId: string; excerpt: string; role?: string };
export type Finding = { label: string; claim: string; detail: string; sources: AnswerSource[] };

type Time = { day?: string; minutes?: number };
type Target = { subject: string; kind: "due" | "start" };
type Schedule = Target & Time;
type Entry = { target: Target | null; time: Time | null; mode: "statement" | "change" | "unclear"; from?: Time; source: AnswerSource; possibleTargets?: Target[] };
export type ScheduleHistory = Entry[];

const day = "(monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
const clock = "((?:1[0-2]|0?[1-9])(?::[0-5]\\d)?\\s*[ap]m|(?:[01]?\\d|2[0-3]):[0-5]\\d)";
const dayFirst = new RegExp("^(?:on\\s+)?" + day + "(?:\\s+(?:at\\s+)?" + clock + ")?$", "iu");
const timeFirst = new RegExp("^(?:at\\s+)?" + clock + "(?:\\s+(?:on\\s+)?" + day + ")?$", "iu");
const timePrefix = new RegExp("^(?:(?:on|at|next|this)\\s+)?(?:" + day + "|" + clock + "|today|tomorrow)\\b", "iu");
function readTime(value: string): Time | null {
  const byDay = dayFirst.exec(value.toLowerCase());
  const byTime = byDay ? null : timeFirst.exec(value.toLowerCase());
  if (!byDay && !byTime) return null;
  const time = byDay?.[2] ?? byTime?.[1];
  let minutes;
  if (time) {
    const [h, m = "0"] = time.replace(/\s*[ap]m$/u, "").split(":");
    const hour = /[ap]m$/u.test(time) ? Number(h) % 12 + (time.endsWith("pm") ? 12 : 0) : Number(h);
    minutes = hour * 60 + Number(m);
  }
  return { day: byDay?.[1] ?? byTime?.[2], minutes };
}

function target(name: string, kind: Target["kind"] = "start"): Target | null {
  let subject = name.toLowerCase().trim().replace(/\s+/gu, " ").replace(/^(?:the|our|your)\s+/u, "");
  const deadline = /^deadline for (?:the )?(.+)$|^(.+?) deadline$/u.exec(subject);
  if (deadline) {
    subject = deadline[1] ?? deadline[2];
    kind = "due";
  }
  if (/^(?:it|this|that|them|this one|that one|deadline|start time)$/u.test(subject)) return null;
  return { subject, kind };
}

const name = "([\\p{L}][\\p{L}\\d '’\\-]{0,60}?)";
const statement = new RegExp("^" + name + "\\s+((?:is|are)(?: now)? due|starts?|begins?|is|are)\\s+(?:(now)\\s+)?(.+)$", "iu");
const command = "^(?:please\\s+)?(?:move|reschedule|shift|change)\\s+" + name;
const changed = "^" + name + "\\s+(?:(?:has|have) (?:been )?|(?:is|are|was|were) )?(?:moved|rescheduled|shifted|changed)";
const from = "(?:\\s+from\\s+(.+?))?";
const destination = (prefix: string, prep: string) => new RegExp(prefix + from + "\\s+" + prep + "\\s+(.+)$", "iu");
const commandTo = destination(command, "to"), commandFor = destination(command, "for");
const changedTo = destination(changed, "to"), changedFor = destination(changed, "for");
const postponed = new RegExp("^" + name + "\\s+(?:(?:has|have) been|is|are|was|were) (?:postponed|cancelled|canceled|rescheduled|moved)$", "iu");
const unspecified = new RegExp(command + "(?:\\s+(?:earlier|later))?$", "iu");
const correction = /^(?:correction\s*:\s*|actually[,:\s]+|update\s*:\s*)/iu;
const tentative = /^(?:maybe|perhaps|(?:could|can|should|shall) we|what if we|we (?:could|might|may))\s+/iu;
const conditional = /^(?:if|unless|when)\s+[^,]{1,120},\s*/iu;

function declaration(text: string) {
  const match = statement.exec(text);
  if (!match) return null;
  return { target: target(match[1], /due$/iu.test(match[2]) ? "due" : "start"), time: readTime(match[4]),
    mentionsTime: timePrefix.test(match[4]), revised: Boolean(match[3]) || /\bnow\b/iu.test(match[2]) };
}

export function schedule(line: string): Schedule | null {
  const text = line.replace(/[.!]$/u, "").replace(correction, "");
  const change = changedTo.exec(text) ?? changedFor.exec(text);
  const parsed = change ? { target: target(change[1]), time: readTime(change[3]) } : declaration(text);
  return parsed?.target && parsed.time ? { ...parsed.target, ...parsed.time } : null;
}

function scheduleEntry(line: string, source: AnswerSource): Entry | null {
  const corrected = correction.test(line);
  const raw = line.replace(correction, "");
  const uncertain = tentative.test(raw) || conditional.test(raw) || raw.endsWith("?");
  const text = raw.replace(conditional, "").replace(tentative, "").replace(/[.?!]$/u, "");
  const move = commandTo.exec(text) ?? changedTo.exec(text) ?? commandFor.exec(text) ?? changedFor.exec(text);
  if (move) {
    const event = target(move[1]);
    const priorTime = move[2] && readTime(move[2]);
    const time = readTime(move[3]);
    const definite = event && time && !uncertain && (!move[2] || priorTime);
    return { target: event, time, from: priorTime || undefined, mode: definite ? "change" : "unclear", source };
  }
  const pending = postponed.exec(text) ?? unspecified.exec(text);
  if (pending) return { target: target(pending[1]), time: null, mode: "unclear", source };
  const parsed = declaration(text);
  if (!parsed) {
    // A correction without a named event cannot establish which schedule changed.
    return corrected && readTime(text.replace(/\s+instead$/iu, "")) ? { target: null, time: null, mode: "unclear", source } : null;
  }
  const revised = corrected || parsed.revised;
  const { target: event, time } = parsed;
  if (!time && !revised && !parsed.mentionsTime) return null;
  return { target: event, time, mode: uncertain || !time || !event ? "unclear" : revised ? "change" : "statement", source };
}

export function disagrees(a: Time, b: Time) {
  return (a.day !== undefined && b.day !== undefined && a.day !== b.day)
    || (a.minutes !== undefined && b.minutes !== undefined && a.minutes !== b.minutes);
}
function covers(source: Time, claim: Time) {
  return (!claim.day || claim.day === source.day) && (claim.minutes === undefined || claim.minutes === source.minutes);
}
function sameTarget(a: Target, b: Target) {
  return a.subject === b.subject && a.kind === b.kind;
}

// A shortened event name can identify several earlier events. Keep it as a question
// for those events only, unless the literal name already has its own saved schedule.
export function recordSchedule(entries: Entry[], line: string, source: AnswerSource) {
  const entry = scheduleEntry(line, source);
  if (!entry) return;
  const event = entry.target;
  if (event && entry.mode !== "statement") {
    const known = entries.flatMap(e => e.target && e.mode !== "unclear" && e.target.kind === event.kind ? [e.target] : []);
    if (!known.some(t => sameTarget(t, event))) {
      const possible = known.filter(t => t.subject.endsWith(" " + event.subject));
      if (possible.length) {
        entry.possibleTargets = possible;
        entry.mode = "unclear";
      }
    }
  }
  entries.push(entry);
}

export function checkSchedule(claim: string, fact: Schedule, entries: Entry[], unavailable: number): Finding {
  const previous: Entry[] = [];
  let active: Entry[] = [];
  let unresolved: Entry | undefined;
  for (const entry of entries) {
    const relevant = entry.target ? sameTarget(entry.target, fact) || entry.possibleTargets?.some(t => sameTarget(t, fact)) : active.length > 0;
    if (!relevant) continue;
    const priorSlot = entry.from;
    const unconfirmedSlot = priorSlot && (unresolved || !active.some(e => e.time && covers(e.time, priorSlot))
      || active.some(e => e.time && disagrees(e.time, priorSlot)));
    if (entry.mode === "unclear" || unconfirmedSlot) {
      unresolved = entry;
      continue;
    }
    // A plain restatement is evidence, but only an explicit change retires earlier statements.
    if (entry.mode === "change") {
      for (const older of active) previous.push(older);
      active = [];
      unresolved = undefined;
    }
    active.push(entry);
  }
  const sources: AnswerSource[] = [];
  function cite(entry?: Entry, role?: string) {
    if (entry) sources.push(role ? { ...entry.source, role } : entry.source);
  }
  function result(label: string, detail: string): Finding {
    return { label, claim, detail, sources };
  }
  if (unresolved) {
    cite(active.at(-1), "Earlier schedule");
    cite(unresolved, "Possible change");
    if (unresolved.possibleTargets) return result("Unclear schedule change", "The shorter event name in the change needs clarification.");
    if (unresolved.from && unresolved.mode === "change") return result("Unclear schedule change", "The original slot named in the move could not be confirmed from the earlier messages.");
    return result("Unclear schedule change", unresolved.target
      ? "The message leaves the change or its replacement time unconfirmed."
      : "The message does not identify which event changed.");
  }
  const agrees = active.find(e => e.time && covers(e.time, fact));
  const differs = active.find(e => e.time && disagrees(e.time, fact));
  const change = active[0]?.mode === "change" ? active[0] : undefined;
  const outdated = change?.time && disagrees(change.time, fact) && !agrees && previous.findLast(e => e.time && covers(e.time, fact));
  cite(outdated || previous.at(-1), "Previous schedule");
  cite(change, "Schedule change");
  const support = agrees ?? differs ?? active[0];
  if (support !== change) cite(support);
  if (agrees && differs && differs !== change) cite(differs);

  if (unavailable) return result("Incomplete evidence", "A referenced user message is unavailable, so the schedule for this reply cannot be confirmed.");
  if (agrees && differs) return result("Conflicting sources", "Your saved messages give different schedules. Check which applies.");
  if (outdated) return result("Outdated schedule", "The reply matches an earlier schedule that your later instruction changed.");
  if (differs) return result("Schedule differs", "Compare the day or time with your saved wording.");
  if (agrees) return result("Schedule matches", "The stated day or time matches the schedule in the checked messages.");
  if (active.length) return result("Partial support", "Your message leaves a day or time in the reply unconfirmed.");
  return result("Missing support", "No matching schedule was found in the checked user messages.");
}
