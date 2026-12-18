// Version 1 also verifies saved answers. Keep its result format stable on reopen.
const clock = "(?:noon|midnight|(?:1[0-2]|0?[1-9])(?::[0-5][0-9])? *[ap]m|(?:[01][0-9]|2[0-3]):[0-5][0-9])";
const offset = new RegExp("^(?:what time (?:is|would it be|will it be)|what is) (.+?) (before|after) (" + clock + ")$", "i");
const interval = new RegExp("^how (?:long|much time) (?:is (?:it |there )?)?(?:from (" + clock + ") to (" + clock +
  ")|between (" + clock + ") and (" + clock + "))(?: (?:on )?the (same|next) day)?$", "i");
const dayMinutes = 1440;

function parseClock(clock: string) {
  if (clock === "noon") return 720;
  if (clock === "midnight") return 0;
  const [hours, minutes = "0"] = clock.replace(/ *[ap]m$/, "").split(":");
  const hour = clock.endsWith("m") ? Number(hours) % 12 + (clock.endsWith("pm") ? 12 : 0) : Number(hours);
  return hour * 60 + Number(minutes);
}

function duration(text: string) {
  const hours = /^([0-9]{1,3}) (?:hours?|hrs?)(?: (?:and )?([0-9]{1,2}) (?:minutes?|mins?))?$/.exec(text);
  if (hours && Number(hours[2] ?? 0) < 60) return Number(hours[1]) * 60 + Number(hours[2] ?? 0);
  const minutes = /^([0-9]{1,5}) (?:minutes?|mins?)$/.exec(text);
  return minutes ? Number(minutes[1]) : null;
}

function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts = [];
  if (hours) parts.push(hours + (hours === 1 ? " hour" : " hours"));
  if (rest || !hours) parts.push(rest + (rest === 1 ? " minute" : " minutes"));
  return parts.join(" ");
}

function formatClock(minutes: number, twelveHour: boolean) {
  const h = Math.floor(minutes / 60);
  const m = String(minutes % 60).padStart(2, "0");
  return twelveHour ? (h % 12 || 12) + ":" + m + (h < 12 ? " am" : " pm") : String(h).padStart(2, "0") + ":" + m;
}

export function clockAnswer(question: string): string | null {
  if (question.length > 180 || /[\r\n]/u.test(question)) return null;
  const text = question.trim().toLowerCase().replace(/ +/g, " ").replace(/[?.]$/, "");
  const shift = offset.exec(text);
  if (shift) {
    const minutes = duration(shift[1]);
    if (minutes === null || minutes > 7 * dayMinutes) return null;
    const start = parseClock(shift[3]);
    const before = shift[2] === "before";
    const total = start + (before ? -minutes : minutes);
    const days = Math.floor(total / dayMinutes);
    const twelveHour = !/^[0-9]{2}:[0-9]{2}$/.test(shift[3]);
    const end = formatClock(total - days * dayMinutes, twelveHour);
    const rollover = days === 0 ? "" : days === 1 ? " the next day" : days === -1 ? " the previous day"
      : ", " + Math.abs(days) + " days " + (days < 0 ? "earlier" : "later");
    return formatClock(start, twelveHour) + (before ? " − " : " + ") + formatDuration(minutes) + " = " + end + rollover + ".";
  }
  const range = interval.exec(text);
  if (!range) return null;
  const start = parseClock(range[1] ?? range[3]);
  const end = parseClock(range[2] ?? range[4]);
  const delta = end - start + (range[5] === "next" ? dayMinutes : 0);
  if (delta < 0 || (delta === 0 && !range[5])) return null;
  return formatDuration(delta) + ".";
}

export function clockDecision(question: string) {
  const answer = clockAnswer(question);
  return answer === null ? null : {
    route: "clock" as const, reason: "Calculated from the clock times in this message.", answer, guidance: "" as const,
    teacherModel: null, inputTokens: 0, outputTokens: 0,
  };
}

export function readClockDecision(item: Record<string, unknown>, question: string) {
  const expected = clockDecision(question);
  if (!expected || Object.keys(item).length !== Object.keys(expected).length ||
      !Object.entries(expected).every(([key, value]) => item[key] === value)) return null;
  return expected;
}
