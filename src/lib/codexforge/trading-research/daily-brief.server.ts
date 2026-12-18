import "server-only";

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { readMarketScan } from "./market-scan.server";
import type { MarketHeadline, MarketQuote, MarketScan } from "./market-scan-types";
import { isNewsBriefId, type BriefHistory, type BriefHistoryEntry, type DailyBrief, type DailyBriefQuote } from "./daily-brief-types";

const londonCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
});
export const londonBriefDate = (timestamp: number) => londonCalendar.format(timestamp);
const newsSources = ["Bank of England", "Federal Reserve Board"] as const;
const londonHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" });
type BriefRow = { brief: string; scheduled?: number };

type Database = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...params: string[]): BriefRow | undefined;
    all(...params: string[]): BriefRow[];
    run(...params: (string | null)[]): unknown;
  };
  close(): void;
};

type SaveOptions = {
  directory?: string;
  now?: number;
  requestId?: string;
  scan?: (now: number) => Promise<MarketScan>;
};

function storageDirectory() {
  const configured = process.env.CODEXFORGE_NEWS_BRIEF_DIR;
  if (!configured) return path.join(process.cwd(), ".codexforge", "trading-research", "daily-briefs");
  if (!path.isAbsolute(configured)) throw new Error("The news brief storage directory must use an absolute path.");
  return configured;
}

export { storageDirectory as dailyBriefStorageDirectory };

function withDatabase<T>(directory: string, open: "read" | "write", work: (db: Database) => T): T {
  const sqlite = process.getBuiltinModule?.("node:sqlite") as
    { DatabaseSync: new (file: string, options: { readOnly: boolean }) => Database } | undefined;
  if (!sqlite) throw new Error("Saved daily briefs require the desktop Node runtime with SQLite.");
  if (open === "write") mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new sqlite.DatabaseSync(path.join(directory, "briefs.sqlite"), { readOnly: open === "read" });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    if (open === "write") {
      db.exec("CREATE TABLE IF NOT EXISTS briefs (id TEXT PRIMARY KEY, request_id TEXT UNIQUE, date TEXT NOT NULL, captured_at TEXT NOT NULL, brief TEXT NOT NULL)");
      db.exec("CREATE INDEX IF NOT EXISTS briefs_by_date ON briefs (date, captured_at)");
    }
    return work(db);
  } finally {
    db.close();
  }
}

function saved(row: { brief: string } | undefined): DailyBrief | null {
  return row ? JSON.parse(row.brief) as DailyBrief : null;
}

export function readDailyBriefById(id: string, directory = storageDirectory()): DailyBrief | null {
  if (!isNewsBriefId(id) || !existsSync(path.join(directory, "briefs.sqlite"))) return null;
  return withDatabase(directory, "read", (db) => saved(db.prepare("SELECT brief FROM briefs WHERE id=?").get(id)));
}

function precedingDate(date: string) {
  // Subtract from the civil date, independent of London's 23- and 25-hour days.
  const calendar = new Date(date + "T00:00:00Z");
  calendar.setUTCDate(calendar.getUTCDate() - 1);
  return calendar.toISOString().slice(0, 10);
}

function historyEntry(row: BriefRow): BriefHistoryEntry {
  const brief = JSON.parse(row.brief) as DailyBrief;
  if (!isNewsBriefId(brief.id) || londonBriefDate(Date.parse(brief.capturedAt)) !== brief.date) {
    throw new Error("Saved brief metadata could not be read.");
  }
  const labels = { stocks: "Stocks", fx: "Currencies", crypto: "Crypto", news: "News" };
  const missing = new Set(brief.coverage.filter(item => item.current === "missing").map(item => item.source));
  const hasMissingPublisher = missing.size > 0;
  for (const issue of brief.issues) {
    if (issue.feed !== "news" || !hasMissingPublisher) missing.add(labels[issue.feed]);
  }
  return {
    id: brief.id, date: brief.date, capturedAt: brief.capturedAt, scheduled: row.scheduled === 1,
    hasCoverage: brief.quotes.length > 0 || brief.headlines.length > 0 || brief.coverage.some(item => item.current === "available"),
    missingSources: [...missing],
  };
}

function hasBriefDatabase(directory: string) {
  if (statSync(path.join(directory, "briefs.sqlite"), { throwIfNoEntry: false })) return true;
  // An unavailable volume must not look like an empty history.
  statSync(path.parse(path.resolve(directory)).root);
  return false;
}

const selectBrief = "SELECT brief, request_id = ('scheduled-daily-brief:' || date) AS scheduled FROM briefs";
const newestBriefFirst = "ORDER BY date DESC, captured_at DESC, rowid DESC";
function recentRows(db: Database, today: string, asOf: string) {
  return db.prepare(`${selectBrief} WHERE date <= ? AND captured_at <= ? ${newestBriefFirst} LIMIT 6`).all(today, asOf);
}

export function readRecentDailyBriefs(directory = storageDirectory(), now = Date.now()): DailyBrief[] {
  if (!hasBriefDatabase(directory)) return [];
  return withDatabase(directory, "read", db => recentRows(db, londonBriefDate(now), new Date(now).toISOString())
    .map(row => JSON.parse(row.brief) as DailyBrief));
}

export function readDailyBriefHistory(directory = storageDirectory(), now = Date.now()): BriefHistory {
  const checkedAt = new Date(now).toISOString();
  const today = londonBriefDate(now);
  const yesterday = precedingDate(today);
  const history: BriefHistory = {
    checkedAt, today, yesterday, beforeScheduledTime: Number(londonHour.format(now)) < 8,
    latestToday: null, latestYesterday: null, recent: [],
  };
  if (!hasBriefDatabase(directory)) return history;
  return withDatabase(directory, "read", db => {
    db.exec("BEGIN");
    const recent = recentRows(db, today, checkedAt).map(historyEntry);
    // Yesterday can fall outside the six most recent captures.
    const previous = recent.find(item => item.date === yesterday);
    const olderRow = previous || recent.length < 6 ? undefined :
      db.prepare(`${selectBrief} WHERE date = ? AND captured_at <= ? ${newestBriefFirst} LIMIT 1`).get(yesterday, checkedAt);
    db.exec("COMMIT");
    return { ...history, recent, latestToday: recent.find(item => item.date === today) ?? null,
      latestYesterday: previous ?? (olderRow ? historyEntry(olderRow) : null) };
  });
}

// Copy only the observed quote. Its earlier comparison belongs to a different brief.
function observation({ group, symbol, label, value, unit, observedAt, precision, source, sourceUrl, stale }: MarketQuote): MarketQuote {
  return { group, symbol, label, value, unit, observedAt, precision, source, sourceUrl, stale };
}

function compareQuote(quote: MarketQuote, yesterday: DailyBrief | null): DailyBriefQuote {
  const prior = yesterday?.quotes.find((item) => item.group === quote.group && item.symbol === quote.symbol);
  const result: DailyBriefQuote = {
    ...quote, previous: prior ? observation(prior) : null, change: null, changePercent: null, changeStatus: "unavailable",
  };
  if (!prior || quote.stale || prior.stale || quote.unit !== prior.unit || quote.source !== prior.source ||
      quote.precision !== prior.precision || !Number.isFinite(prior.value) || prior.value <= 0) return result;
  const elapsed = Date.parse(quote.observedAt) - Date.parse(prior.observedAt);
  if (!Number.isFinite(elapsed) || elapsed < 0) return result;
  if (elapsed === 0) {
    if (prior.value === quote.value) result.changeStatus = "same-observation";
    return result;
  }
  const change = quote.value - prior.value;
  const changePercent = change / prior.value * 100;
  if (!Number.isFinite(change) || !Number.isFinite(changePercent)) return result;
  return { ...result, change, changePercent, changeStatus: change === 0 ? "unchanged" : "changed" };
}

function buildBrief(scan: MarketScan, date: string, previousDate: string, yesterday: DailyBrief | null, hasOlder: boolean): DailyBrief {
  const coverage: DailyBrief["coverage"] = newsSources.map((source) => ({
    source,
    current: scan.newsCoverage?.find((item) => item.source === source)?.status ??
      (scan.headlines.some((item) => item.source === source) ? "available" : "missing"),
    previous: yesterday ? yesterday.coverage.find((item) => item.source === source)?.current ?? "missing" : "no-brief",
  }));
  const previousUrls = new Set(yesterday?.headlines.map((item) => item.url));
  const unique = new Map<string, MarketHeadline>();
  for (const item of scan.headlines) {
    const duplicate = unique.get(item.url);
    if (!duplicate || item.publishedAt > duplicate.publishedAt) unique.set(item.url, item);
  }
  const headlines: DailyBrief["headlines"] = [...unique.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).map((item) => {
    const comparable = coverage.some((feed) => feed.source === item.source && feed.previous === "available");
    return { ...item, comparison: previousUrls.has(item.url) ? "seen" : comparable ? "new" : "unknown" };
  });
  return {
    id: randomUUID(), date, capturedAt: scan.scannedAt, previousDate, previousBriefId: yesterday?.id ?? null,
    baselineStatus: yesterday ? "compared" : hasOlder ? "missing-yesterday" : "first",
    quotes: scan.quotes.map((quote) => compareQuote(quote, yesterday)), headlines, coverage, issues: scan.issues,
  };
}

export async function saveDailyBrief(options: SaveOptions = {}): Promise<DailyBrief> {
  const { requestId, directory = storageDirectory(), now = Date.now() } = options;
  if (requestId !== undefined && !/^[a-zA-Z0-9:_-]{1,128}$/.test(requestId)) throw new Error("Invalid daily brief request ID.");
  const byRequest = (db: Database) => requestId ? saved(db.prepare("SELECT brief FROM briefs WHERE request_id=?").get(requestId)) : null;
  if (requestId) {
    const existing = withDatabase(directory, "write", byRequest);
    if (existing) return existing;
  }
  const scan = await (options.scan ? options.scan(now) : readMarketScan(fetch, now));
  const date = londonBriefDate(Date.parse(scan.scannedAt));
  const previousDate = precedingDate(date);
  return withDatabase(directory, "write", (db) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const replay = byRequest(db);
      if (replay) {
        db.exec("COMMIT");
        return replay;
      }
      const yesterday = saved(db.prepare("SELECT brief FROM briefs WHERE date=? ORDER BY captured_at DESC, rowid DESC LIMIT 1").get(previousDate));
      const hasOlder = !yesterday && Boolean(db.prepare("SELECT 1 AS present FROM briefs WHERE captured_at<=? LIMIT 1").get(scan.scannedAt));
      const brief = buildBrief(scan, date, previousDate, yesterday, hasOlder);
      db.prepare("INSERT INTO briefs (id, request_id, date, captured_at, brief) VALUES (?,?,?,?,?)")
        .run(brief.id, requestId ?? null, date, scan.scannedAt, JSON.stringify(brief));
      db.exec("COMMIT");
      return brief;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}

export async function saveScheduledDailyBrief(options: Omit<SaveOptions, "requestId"> = {}): Promise<DailyBrief> {
  const now = options.now ?? Date.now();
  const date = londonBriefDate(now);
  return saveDailyBrief({
    directory: options.directory, now, requestId: "scheduled-daily-brief:" + date,
    scan: async () => {
      const snapshot = await (options.scan ? options.scan(now) : readMarketScan(fetch, now));
      if (londonBriefDate(Date.parse(snapshot.scannedAt)) !== date) {
        throw new Error("The market scan belongs to a different London date.");
      }
      // A reachable publisher with no recent releases still establishes coverage.
      const hasCoverage = snapshot.quotes.length > 0 || snapshot.headlines.length > 0 ||
        snapshot.newsCoverage?.some((feed) => feed.status === "available");
      if (!hasCoverage) throw new Error("All daily brief sources are unavailable. Retry the capture later.");
      return snapshot;
    },
  });
}
