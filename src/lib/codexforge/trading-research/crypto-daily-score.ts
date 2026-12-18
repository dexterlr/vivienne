export type CryptoDailyRun = {
  date: string;
  status: "completed" | "blocked" | "missed" | "failed";
  action: "cash" | "held" | "paper-buy" | "paper-sell" | null;
  reason: string;
  scanned: number | null;
  finishedAt: string | null;
  exitDueAt: string | null;
  scores?: CryptoDailyBalances | null;
};

export type CryptoDailyBalances = {
  startedAt: string | null;
  asOf: string;
  cashPence: number;
  strategyPence: number | null;
  bitcoinPence: number | null;
  bitcoinReason: string;
  strategyReason: string;
  bitcoinEntryAt: string | null;
  bitcoinMarkAt: string | null;
  strategyMarkAt: string | null;
  bitcoinQuantity: string | null;
  bitcoinEntryFeePence: number | null;
};

export type CryptoDailyScore = { version: 1; scores: CryptoDailyBalances | null; runs: CryptoDailyRun[] };

const dateTime = (s: unknown): s is string => typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s));
const optionalTime = (s: unknown) => s === null || dateTime(s);
const amount = (n: unknown) => n === null || (typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function runShape(run: unknown): boolean {
  if (!object(run) || typeof run.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(run.date)) return false;
  const day = Date.parse(run.date);
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === run.date &&
    ["completed", "blocked", "missed", "failed"].includes(String(run.status)) &&
    (run.action === null || ["cash", "held", "paper-buy", "paper-sell"].includes(String(run.action))) &&
    typeof run.reason === "string" && amount(run.scanned) && optionalTime(run.finishedAt) && optionalTime(run.exitDueAt) &&
    (run.scores === undefined || run.scores === null || balanceShape(run.scores));
}

function balanceShape(s: unknown): boolean {
  if (!object(s)) return false;
  if (!dateTime(s.asOf) || s.cashPence !== 10000 || !amount(s.strategyPence) || !amount(s.bitcoinPence) ||
    typeof s.bitcoinReason !== "string" || typeof s.strategyReason !== "string") return false;
  if (s.strategyPence === null ? s.strategyMarkAt !== null : !dateTime(s.strategyMarkAt)) return false;
  if (s.bitcoinPence === null ? s.bitcoinMarkAt !== null : !dateTime(s.bitcoinMarkAt)) return false;
  if (s.startedAt === null) {
    return s.bitcoinEntryAt === null && s.bitcoinMarkAt === null && s.bitcoinPence === null &&
      s.bitcoinQuantity === null && s.bitcoinEntryFeePence === null;
  }
  return dateTime(s.startedAt) && dateTime(s.bitcoinEntryAt) && s.bitcoinEntryFeePence !== null &&
    amount(s.bitcoinEntryFeePence) && typeof s.bitcoinQuantity === "string" &&
    /^\d+(?:\.\d+)?$/.test(s.bitcoinQuantity) && Number.isFinite(Number(s.bitcoinQuantity)) && Number(s.bitcoinQuantity) > 0;
}

export function isCryptoDailyScore(data: unknown): data is CryptoDailyScore {
  return object(data) && data.version === 1 && (data.scores === null || balanceShape(data.scores)) &&
    Array.isArray(data.runs) && data.runs.every(runShape) &&
    new Set(data.runs.map(run => run.date)).size === data.runs.length;
}
