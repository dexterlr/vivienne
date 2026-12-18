import type { WorkEmailSummary } from "../work-email/work-email-types";
import { isWorkNoteActionDate } from "./work-note-actions";

export type WorkEmailBucket = "reply" | "waiting" | "task" | "updates" | "low";

type EmailPreview = WorkEmailSummary & { snippet?: string };
export type WorkEmailTriage = {
  bucket: WorkEmailBucket;
  reason: string;
  summary: string;
  calendarDate: string | null;
  calendarTime: string | null;
  dateEvidence: string | null;
};

const asksForReply = /\b(?:please\s+(?:reply|respond|confirm|advise|let (?:me|us) know)|(?:can|could|would|will) you (?:please )?(?:confirm|advise|let (?:me|us) know|tell (?:me|us))|(?:awaiting|waiting (?:for|on)) your (?:reply|response|confirmation|approval|feedback)|(?:reply|response|rsvp|confirmation) (?:requested|required|needed)|rsvp by|what (?:do you think|works for you))\b/i;
const taskVerb = "(?:send|submit|upload|sign|review|complete|pay|update|approve|deliver|return|book|prepare|provide|check|finish|bring|renew)";
const asksForTask = new RegExp("\\b(?:(?:please|(?:can|could|would) you(?: please)?) " + taskVerb + "|you (?:need to|must) " + taskVerb + "|(?:action|signature|payment|approval) (?:required|needed|due)|(?:invoice|payment|subscription|balance) (?:is )?(?:overdue|due)|deadline|due date)\\b", "i");
const upcomingTask = new RegExp("^" + taskVerb + "\\b.{0,78}\\bby\\b", "i");
const pendingOtherPerson = /\b(?:(?:i|we)(?:['’]ll| will) (?:get back to you|let you know|follow up|send|confirm|reply|respond|investigate|check)|(?:waiting (?:for|on)|awaiting|pending) (?:their|our|the (?:supplier|vendor|team|client)(?:['’]s)?|a) (?:response|approval|confirmation|reply)|(?:your|the) (?:request|application|submission) is (?:pending|under review|being (?:reviewed|processed)))\b/i;
const noAction = /\b(?:no (?:further )?(?:action|reply|response) (?:is )?(?:needed|required|necessary)|(?:do not|don['’]t) (?:need to )?reply)\b/i;
const importantUpdate = /\b(?:security alert|security code|verification code|payment receipt|password reset|(?:new|unusual|unrecognised|unrecognized) (?:activity|sign[- ]in|login|device)|account (?:suspended|locked)|fraud alert|payment failed|card declined|order confirmation|(?:your|attached) invoice|(?:appointment|meeting|booking) (?:is |has been )?(?:confirmed|rescheduled|cancelled|canceled))\b/i;
const marketingSubject = /\b(?:newsletter|(?:weekly|monthly|daily) (?:digest|deals|offers|roundup)|flash sale|special offers?|exclusive (?:offer|discount)|promo code|shop (?:now|the sale)|up to \d+% off|sale ends)\b/i;
const marketingSender = /(?:^|[<\s])(?:newsletter|newsletters|promotions|offers|deals)@/i;
const listFooter = /\b(?:unsubscribe|manage (?:your )?(?:(?:email|marketing|newsletter) )?preferences)\b/i;
const campaignSubject = /\b(?:black friday|cyber monday|members?[- ]exclusive|member savings|upgrade and save|unlock (?:your )?rewards|members get first dibs|limited[- ]time offer)\b/i;
const orderUpdate = /\b(?:your (?:order|parcel|package|shipment) (?:is|has been)|order (?:shipped|delivered|dispatched)|out for delivery|account (?:alert|update)|confirm your email address)\b/i;
const directQuestion = /\b(?:can|could|would|will|did|do|have|are|should) (?:you|we)\b[^?]{1,220}\?/i;
const saleTerms = /(?:^|[.!?\n·]\s*)(?:book by|redeem your prize|please check (?:our|their|the) (?:terms|policies) (?:before reserving|for details))\b/gim;
const resolved = /(?:^|[.!]\s+)(?:(?:this|it|the (?:request|issue|problem|ticket)) (?:is|has been) (?:now |already )?(?:resolved|fixed|completed|closed)|(?:we|i)(?:['’]ve| have) (?:now )?(?:resolved|fixed|completed) (?:this|it)|(?:issue |ticket )?resolved|paid in full|no (?:further )?action (?:is )?(?:needed|required|necessary))\s*(?:[.!]|$)/i;
const productInvitation = /\b(?:try (?:it|now|for free)|start (?:your |a )?free trial|upgrade (?:now|today|your plan)|explore (?:our |the )?(?:latest|new) features|see what['’]s new|get started (?:today|for free))\b/i;
// Remove only the shopping invitation before looking for genuine requests in the same message.
const shoppingPhrases = [
  /(?:review|browse|view|explore|check(?: out)?|discover|see|shop) (?:our|the|these) (?:(?:latest|special|exclusive|new|weekly|seasonal) )?(?:offers|deals|discounts)\b(?! (?:page|copy|draft|proposal|report|before (?:publication|we publish)))/,
  /(?:check out|shop|browse) (?:our |the )?(?:flash |seasonal )?sale\b(?! (?:contract|agreement|report))/,
  /shop now|(?:claim|unlock|redeem|use) (?:your |this |our )?(?:(?:exclusive|special) )?(?:discount|promo code|coupon)|(?:get|save) (?:up to )?\d+% off/,
];
const shoppingInvitation = new RegExp("\\b(?:" + shoppingPhrases.map(phrase => phrase.source).join("|") + ")\\b(?:,?\\s+and\\s+)?", "gi");
const preferenceFooter = /\b(?:update|manage|change) your (?:email|marketing|newsletter) preferences\b/gi;
const meetingReply = /\b(?:(?:can|could|will) you (?:meet|attend)(?: us)?\b|are you (?:available|free) (?:to meet|for (?:our|the) (?:meeting|call)))\b/i;

type MailGroup = Pick<WorkEmailTriage, "bucket" | "reason">;
const resolvedGroup = { bucket: "updates", reason: "The sender reports this is resolved or needs no further action." } as const;
const questionReason = "The message includes a question.";

export function isResolvedSuggestion(plan: Pick<WorkEmailTriage, "reason" | "bucket">) {
  return plan.bucket === resolvedGroup.bucket && plan.reason === resolvedGroup.reason;
}

function explicitRequest(text: string): MailGroup | undefined {
  if ((asksForReply.test(text) || meetingReply.test(text)) && !noAction.test(text)) return { bucket: "reply", reason: "The sender asks for a reply or confirmation." };
  if (asksForTask.test(text) || upcomingTask.test(text)) return { bucket: "task", reason: "The message asks for an action or mentions a deadline." };
  if (pendingOtherPerson.test(text)) return { bucket: "waiting", reason: "The sender describes a pending response or follow-up." };
  if (noAction.test(text)) return { bucket: "updates", reason: "The message says no response is needed." };
}

function workRequest(text: string): MailGroup | undefined {
  const cleaned = text.replace(shoppingInvitation, "").replace(preferenceFooter, "");
  if (!resolved.test(cleaned)) return explicitRequest(cleaned);
  // A closed issue can be followed by a different request in the same message.
  for (const sentence of cleaned.split(/(?<=[.!?])\s+|\n+/)) {
    if (resolved.test(sentence)) continue;
    const request = explicitRequest(sentence);
    if (request && request.bucket !== "updates") return request;
    if (sentence.includes("?")) return { bucket: "reply", reason: questionReason };
  }
  if (/\b(?:but|however|pending|still|not yet|unresolved|reopened|remains open)\b/i.test(cleaned)) {
    return { bucket: "updates", reason: "The message also mentions a possible outstanding issue." };
  }
  return resolvedGroup;
}

function isCampaign(subject: string, snippet: string) {
  return campaignSubject.test(subject) || (listFooter.test(snippet) && productInvitation.test(subject + "\n" + snippet));
}

function withoutSaleTerms(subject: string, text: string) {
  return isCampaign(subject, text) ? text.replace(saleTerms, " ") : text;
}

function groupMail(subject: string, snippet: string, from: string): MailGroup {
  const text = subject + "\n" + snippet;
  // A response can retain the old subject after the sender takes ownership.
  const current = workRequest(withoutSaleTerms(subject, snippet));
  if (current) return current;
  const title = workRequest(subject);
  if (title && (title !== resolvedGroup || !snippet.trim())) return title;
  if (importantUpdate.test(text) || orderUpdate.test(text) || bookedSubject.test(subject)) return { bucket: "updates", reason: "The message mentions account security, a transaction or a booking." };
  if (directQuestion.test(text)) return { bucket: "reply", reason: questionReason };
  if (text.search(shoppingInvitation) !== -1) return { bucket: "low", reason: "The message invites you to browse a sale or claim an offer." };
  if (marketingSubject.test(subject) || marketingSender.test(from)) return { bucket: "low", reason: "The subject or sender suggests a newsletter or promotion." };
  if (isCampaign(subject, snippet)) return { bucket: "low", reason: "The message promotes a sale, product or upgrade." };
  if (/\?[”’"']?(?:\s|$)/.test(text)) return { bucket: "reply", reason: questionReason };
  return { bucket: "updates", reason: "The available text contains no clear request." };
}

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const monthName = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const ordinal = "\\d{1,2}(?:st|nd|rd|th)?";
const optionalYear = "(?:,?\\s+\\d{4})?";
const weekday = "(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
// Numeric day/month order is safe only when the first field cannot be a month.
const dayFirstDate = /\b(?:1[3-9]|2\d|3[01])\/(?:0?[1-9]|1[0-2])\/\d{4}\b/g;
const writtenDate = "(?:\\d{4}-\\d{2}-\\d{2}|" + dayFirstDate.source + "|" + ordinal + "\\s+" + monthName + optionalYear + "|" + monthName + "\\s+" + ordinal + optionalYear + ")";
const weekdayWithDate = "(" + weekday + ")(?:,\\s*|\\s+)(" + writtenDate + ")";
const combinedDate = new RegExp("^" + weekdayWithDate + "$", "i");
const datePattern = new RegExp("\\b(?:" + weekdayWithDate + "|" + writtenDate + "|today|tomorrow|" + weekday + ")\\b", "gi");
const bookedSubject = new RegExp("^(?:(?:re|fw|fwd):\\s*)?(?:(?:our|your|team) )?(?:meeting|appointment|interview|call) " +
  "(?:(?:is|scheduled|booked|for|on) )*(?:" + writtenDate + "|" + weekday + "|today|tomorrow)\\b", "i");
const datePrefix = /\b(?:due(?: date)?|deadline|by|no later than|before|scheduled|rescheduled|appointment|meet(?:ing)?|call|catch[- ]up|interview|workshop|delivery|arrives?|follow[- ]up|rsvp)\b(?:\s+(?:is|for|on|by|to|at|the))*\s*[:–—-]?\s*$/i;
const nonSchedule = /\b(?:cancelled|canceled|postponed|previously|last|yesterday|expired|completed|was due|might|possibly|tentative|either|instead|next\s+(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)|not due)\b/i;

const clockPattern = /(?<![\d:.])\b(?:noon|midday|(?:0?[1-9]|1[0-2])(?:[:.][0-5]\d)?\s*[ap]m|(?:[01]?\d|2[0-3]):[0-5]\d)\b(?![:\d])/gi;
const uncertainTime = /\b(?:maybe|possibly|possible|tentativ\w*|propos\w*|around|approx\w*|between|either|instead|unless|or|might|pencill?ed|not confirmed|to be confirmed|tbc|tbd|time (?:has )?change[ds]?|new time|actually|now at|move[d]? (?:it|the meeting)|would .{0,20} work)\b/i;
// The agenda shows local wall times. A zoned invitation needs its original offset and date.
const zonedTime = /\b(?:utc|gmt|bst|cet|cest|eet|eest|[ecmp][sd]?t|ist|jst|kst|a[ewc][sd]t|[a-z]+\/[a-z_]+|[a-z]+ (?:standard |daylight |summer |local )?time)\b|[+-]\d{2}:?\d{2}\b/i;
const noCalendarSuggestion = { calendarDate: null, calendarTime: null, dateEvidence: null };
const referenceOnly = /\b(?:as (?:it|they) stood (?:immediately )?before|hopefully,? [^.!?\n]{0,45}will be (?:resolved|fixed) by|(?:won['’]t|will not|don['’]t|do not) need (?:(?!but\b|please\b)[^,.!?\n]){0,65}(?:by|before))\s*$/i;

function hasScheduleCue(prefix: string) {
  return datePrefix.test(prefix) && !referenceOnly.test(prefix);
}

function normalizeClock(token: string) {
  if (/^(?:noon|midday)$/i.test(token)) return "12:00";
  const [, hour, minute = "00", period] = /^(\d+)(?:[:.](\d+))?\s*(am|pm)?$/i.exec(token)!;
  const hours = period ? Number(hour) % 12 + (period.toLowerCase() === "pm" ? 12 : 0) : Number(hour);
  return String(hours).padStart(2, "0") + ":" + minute;
}

// Use UTC arithmetic on a date-only copy of the recipient's local calendar day.
// This keeps tomorrow one calendar day away on either side of a DST transition.
function receivedDay(value: string): Date | null {
  if (isWorkNoteActionDate(value)) return new Date(value + "T00:00:00Z");
  const instant = new Date(value);
  return Number.isFinite(instant.getTime())
    ? new Date(Date.UTC(instant.getFullYear(), instant.getMonth(), instant.getDate()))
    : null;
}

function resolveDate(token: string, received: Date | null): string | null {
  const combined = token.match(combinedDate);
  if (combined) {
    const date = resolveDate(combined[2], received);
    const expected = weekdays.indexOf(combined[1].slice(0, 3).toLowerCase());
    return date && new Date(date + "T00:00:00Z").getUTCDay() === expected ? date : null;
  }
  if (/^\d{4}-/.test(token)) return isWorkNoteActionDate(token) ? token : null;
  if (token.includes("/")) {
    const [day, month, year] = token.split("/");
    const date = [year, month.padStart(2, "0"), day].join("-");
    return isWorkNoteActionDate(date) ? date : null;
  }
  const lower = token.toLowerCase();
  const weekdayIndex = weekdays.indexOf(lower.slice(0, 3));
  if (lower === "today" || lower === "tomorrow" || weekdayIndex !== -1) {
    if (!received) return null;
    const days = weekdayIndex !== -1 ? (weekdayIndex - received.getUTCDay() + 7) % 7 : Number(lower === "tomorrow");
    return new Date(received.getTime() + days * 86400000).toISOString().slice(0, 10);
  }
  const parts = lower.replace(/(\d)(?:st|nd|rd|th)/, "$1").replace(",", "").split(/\s+/);
  const dayFirst = /^\d/.test(parts[0]);
  const month = months.indexOf(parts[dayFirst ? 1 : 0].slice(0, 3)) + 1;
  const day = Number(parts[dayFirst ? 0 : 1]);
  let year = parts[2] ? Number(parts[2]) : received?.getUTCFullYear();
  if (year === undefined) return null;
  if (!parts[2] && received) {
    // Allow an imminent year boundary, but don't silently roll a past date into next year.
    if (received.getUTCMonth() === 11 && month === 1) year++;
    if (Date.UTC(year, month - 1, day) < received.getTime()) return null;
  }
  const candidate = [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
  return isWorkNoteActionDate(candidate) ? candidate : null;
}

function inferCalendar(subject: string, snippet: string, received: string) {
  const candidates = new Map<string, string>();
  const attachedTimes = new Set<string>();
  const day = receivedDay(received);
  // A real invoice or appointment can include a discount deadline in the same email.
  const passages = [subject, ...snippet.split(/(?<=[.!?])\s+/)].filter(text => text.search(shoppingInvitation) === -1);
  const message = passages.join("\n");
  if (/\b(?:cancelled|canceled|postponed|called off|no longer (?:needed|scheduled|going ahead))\b/i.test(message)) return noCalendarSuggestion;
  const mentionedTimes = new Set(Array.from(message.matchAll(clockPattern), match => normalizeClock(match[0])));
  for (const text of passages) {
    const remainder = text.replace(/\d{4}-\d{2}-\d{2}/g, " ").replace(dayFirstDate, " ").replace(clockPattern, " ");
    if (/\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/.test(remainder)) return noCalendarSuggestion;
    const matches = Array.from(text.matchAll(datePattern));
    const clocks = Array.from(text.matchAll(clockPattern));
    let scheduled = false;
    for (const match of matches) {
      const start = match.index;
      const end = start + match[0].length;
      const prefix = text.slice(0, start);
      const cue = hasScheduleCue(prefix);
      scheduled ||= cue;
      for (const clock of clocks) {
        const timeEnd = clock.index + clock[0].length;
        // "by 5pm on Friday" and "meeting Friday at 10:30" bind a time to this date.
        const timeFirst = timeEnd <= start && /^\s*,?\s*(?:on\s+)?$/i.test(text.slice(timeEnd, start)) && hasScheduleCue(text.slice(0, clock.index));
        // An unrecognised suffix such as "NZDT" might specify a different time zone.
        const clockEndsPhrase = /^\s*(?:$|[.,;!?)]|\b(?:at|sharp|in the|with)\b)/i.test(text.slice(timeEnd));
        const dateFirst = cue && end <= clock.index && /^\s*,?\s*(?:(?:at|by)\s+)?$/i.test(text.slice(end, clock.index)) && clockEndsPhrase;
        if (timeFirst || dateFirst) {
          attachedTimes.add(normalizeClock(clock[0]));
          scheduled = true;
        }
      }
    }
    if (!scheduled) continue;
    if (nonSchedule.test(text)) return noCalendarSuggestion;
    for (const match of matches) {
      const resolvedDate = resolveDate(match[0], day);
      if (!resolvedDate) return noCalendarSuggestion;
      candidates.set(resolvedDate, match[0]);
    }
  }
  if (candidates.size !== 1) return noCalendarSuggestion;
  const [[calendarDate, dateEvidence]] = candidates;
  const [time] = attachedTimes;
  const hasRange = Array.from(message.matchAll(clockPattern)).some(match =>
    /^\s*(?:[-–—]\s*\d|(?:to|until|through)\s+\d)/i.test(message.slice(match.index + match[0].length)));
  const calendarTime = attachedTimes.size === 1 && mentionedTimes.size === 1 && !hasRange &&
    !uncertainTime.test(message) && !zonedTime.test(message) ? time : null;
  return { calendarDate, calendarTime, dateEvidence };
}

function summarizePreview(subject: string, snippet: string, bucket: WorkEmailBucket) {
  const preview = snippet || subject;
  if (preview.length <= 180) return preview;
  const request = snippet.split(/(?<=[.!?])\s+/).find(sentence => workRequest(sentence)?.bucket === bucket);
  const excerpt = request || preview;
  return excerpt.length > 180 ? excerpt.slice(0, 179).trimEnd() + "…" : excerpt;
}

export function triageWorkEmail(message: EmailPreview): WorkEmailTriage {
  const subject = message.subject.slice(0, 500).replace(/\s+/g, " ").trim();
  const snippet = (message.snippet ?? "").slice(0, 600).replace(/\s+/g, " ").trim();
  const group = groupMail(subject, snippet, message.from);
  return {
    ...group,
    summary: summarizePreview(subject, snippet, group.bucket),
    ...(group.bucket === "low" ? noCalendarSuggestion : inferCalendar(resolved.test(snippet) ? "" : subject, withoutSaleTerms(subject, snippet), message.date)),
  };
}

/** Revisit automatic suggestions from short local extracts, without replacing the saved evidence. */
export function reviewSavedPlan(message: EmailPreview, plan: WorkEmailTriage): WorkEmailTriage {
  if (plan.bucket === "low") return plan;
  const subject = message.subject.trim();
  const snippet = message.snippet?.trim() ?? "";
  const subjectOnly = plan.summary.trim() === subject;
  const detail = subjectOnly ? snippet : snippet + "\n" + plan.summary;
  const group = groupMail(subject, detail, message.from);
  if (group === resolvedGroup && (subjectOnly || resolved.test(plan.summary))) {
    return { ...plan, ...group, ...noCalendarSuggestion };
  }
  // Never demote a specific body request just because its preview looks like an offer.
  const genericQuestion = plan.bucket === "reply" && plan.reason === questionReason;
  if (group.bucket === "low" && (genericQuestion || (plan.bucket === "task" && plan.summary.search(saleTerms) >= 0))) {
    return { ...plan, ...group, ...noCalendarSuggestion };
  }
  if (plan.dateEvidence) {
    const evidence = plan.dateEvidence.toLowerCase();
    const parts = (subject + "\n" + detail).toLowerCase().split(evidence).slice(0, -1);
    if (parts.some(part => referenceOnly.test(part)) && !parts.some(hasScheduleCue)) {
      return { ...plan, ...noCalendarSuggestion };
    }
  }
  // Older scans saved the request but did not understand day/month/year.
  // Require this request's own evidence and check the wider preview for changes.
  if (!plan.calendarDate && !plan.dateEvidence && (plan.bucket === "task" || plan.bucket === "reply") &&
      plan.summary.search(dayFirstDate) >= 0 && !/[…]|\.\.\.|\b(?:or|correction|changed|reschedul\w*|instead|postponed|revised|ignore|alternative)\b/i.test(subject + "\n" + detail)) {
    const request = inferCalendar("", plan.summary, message.date);
    if (request.dateEvidence?.includes("/")) {
      const context = inferCalendar(subject, detail, message.date);
      if (context.calendarDate === request.calendarDate) {
        return { ...plan, ...request, calendarTime: request.calendarTime === context.calendarTime ? request.calendarTime : null };
      }
    }
  }
  return plan;
}

export type FullMailPlan = { localPlan: WorkEmailTriage; localPlanItems?: WorkEmailTriage[] };

function evidenceExcerpt(part: string, dateEvidence: string | null) {
  if (part.length <= 160) return part;
  const cues = [asksForReply, asksForTask, pendingOtherPerson].map(pattern => part.search(pattern)).filter(i => i >= 0);
  const start = cues.length ? Math.min(...cues) : Math.max(0, part.toLowerCase().indexOf(dateEvidence?.toLowerCase() || "") - 40);
  return (start > 0 ? "…" : "") + part.slice(start, start + 160).trimEnd() + (part.length > start + 160 ? "…" : "");
}

/** Scan the provider's bounded plain-text part. Return just the planning evidence. */
export function triageWorkEmailBody(message: EmailPreview, body: string): FullMailPlan {
  const subject = message.subject.slice(0, 500).trim();
  const currentLines: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(?:-{2,}\s*(?:original|forwarded) message\s*-{2,}|on .{1,350} wrote:|begin forwarded message:|from:\s.+@)/i.test(line)) break;
    if (line.trim() === "--") break;
    if (!/^\s*>/.test(line)) currentLines.push(line.trim());
  }
  const current = currentLines.join("\n").trim();
  if (!current) return { localPlan: triageWorkEmail({ ...message, snippet: "" }) };
  const group = groupMail(subject, current, message.from);
  const work = withoutSaleTerms(subject, current);
  const calendar = group.bucket === "low" ? noCalendarSuggestion : inferCalendar(resolved.test(current) ? "" : subject, work, message.date);
  const passages = work.split(/\n+|(?<=[.!?])\s+/).map(part => part.trim()).filter(Boolean);
  const independent: WorkEmailTriage[] = [];
  if (group.bucket !== "low") {
    for (const passage of new Set(passages)) {
      const request = workRequest(passage);
      const date = inferCalendar("", passage, message.date);
      if ((!request || request.bucket === "updates") && !date.calendarDate) continue;
      const summary = evidenceExcerpt(passage, date.dateEvidence);
      independent.push({ ...(request ?? { bucket: "updates", reason: "The email mentions a scheduled date." }), ...date, summary });
    }
  }
  const summary = independent.slice(0, 3).map(item => item.summary).join(" · ") || subject || "(No subject)";
  const localPlan = { ...group, ...calendar, summary };
  // A reply chain, revised time or choice of dates is never two firm commitments.
  const ambiguous = /\b(?:or|rather than|alternative|instead|correction|previous(?:ly)?|changed|reschedul\w*|mov(?:e|ed) to|ignore|cancell?ed|postponed|no (?:longer|further)|tentative|maybe|might|possibly|called off)\b/i.test(subject + "\n" + current);
  return independent.length > 1 && !ambiguous ? { localPlan, localPlanItems: independent } : { localPlan };
}
