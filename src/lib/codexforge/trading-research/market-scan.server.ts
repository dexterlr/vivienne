import "server-only";

import { CRYPTO_ASSETS } from "./crypto-paper";
import { marketQuoteFreshUntil, type MarketHeadline, type MarketQuote, type MarketScan } from "./market-scan-types";

const DAY = 86_400_000;
const MAX_FEED_BYTES = 256 * 1024;
const ECB_FEED = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const cryptoProducts = Object.values(CRYPTO_ASSETS);
const NEWS_FEEDS = [
  {
    source: "Bank of England",
    url: "https://www.bankofengland.co.uk/rss/news",
    articleUrl: /^https:\/\/www\.bankofengland\.co\.uk\/[a-z\d-]+\/\d{4}\/[a-z\d/-]+$/,
  },
  {
    source: "Federal Reserve Board",
    url: "https://www.federalreserve.gov/feeds/press_all.xml",
    articleUrl: /^https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases\/[a-z\d-]+\.htm$/,
  },
];

type Fetcher = typeof fetch;

class FeedError extends Error {}

async function readFeed(url: string | URL, fetcher: Fetcher): Promise<string> {
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new FeedError("Provider unavailable (HTTP " + response.status + ").");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_FEED_BYTES) throw new FeedError("Provider response exceeded the scan limit.");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

function positiveValue(raw: unknown): number {
  const value = typeof raw === "number" || (typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw))
    ? Number(raw) : NaN;
  if (!Number.isFinite(value) || value <= 0) throw new FeedError("Provider returned an invalid price.");
  return value;
}

function calendarDay(raw: unknown, now: number): string {
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const time = Date.parse(raw);
    if (Number.isFinite(time) && time <= now && new Date(time).toISOString().startsWith(raw)) return raw;
  }
  throw new FeedError("Provider returned an invalid observation date.");
}

function latestDailyValue<Row>(rows: Row[], now: number, date: (row: Row) => unknown, price: (row: Row) => number) {
  if (!rows.length) throw new FeedError("No dated observation was available.");
  const dated = rows.map(row => ({ row, day: calendarDay(date(row), now) }));
  const observedAt = dated.reduce((latest, item) => item.day > latest ? item.day : latest, dated[0].day);
  const newest = dated.filter(item => item.day === observedAt);
  const value = price(newest[0].row);
  if (newest.slice(1).some(item => price(item.row) !== value)) throw new FeedError("The provider reported conflicting values for the latest date.");
  return { value, observedAt };
}

async function stockQuote(fetcher: Fetcher, now: number): Promise<MarketQuote> {
  const url = new URL("https://eodhd.com/api/eod/VTI.US");
  // The provider publishes this demonstration symbol without a customer account.
  url.search = new URLSearchParams({
    api_token: "demo", fmt: "json", period: "d", order: "d",
    from: new Date(now - 30 * DAY).toISOString().slice(0, 10),
    to: new Date(now).toISOString().slice(0, 10),
  }).toString();
  const rows: unknown = JSON.parse(await readFeed(url, fetcher));
  if (!Array.isArray(rows) || !rows.length) throw new FeedError("No recent daily close was available.");
  const { observedAt, value } = latestDailyValue(rows, now, row => row?.date, row => positiveValue(row?.close));
  return {
    group: "stocks", symbol: "VTI", label: "Vanguard Total Stock Market ETF daily close",
    value, unit: "USD per share", observedAt, precision: "day",
    source: "EODHD public demo", sourceUrl: "https://eodhd.com/financial-apis/api-for-historical-data-and-volumes",
    stale: now > marketQuoteFreshUntil("day", observedAt),
  };
}

async function forexQuote(fetcher: Fetcher, now: number): Promise<MarketQuote> {
  const xml = await readFeed(ECB_FEED, fetcher);
  const cubes = Array.from(xml.matchAll(/<Cube\s+time=['"]([^'"]+)['"]\s*>([\s\S]*?)<\/Cube>/g));
  const { observedAt, value } = latestDailyValue(cubes, now, cube => cube[1], cube => {
    const rates = new Map<string, number>();
    for (const match of cube[2].matchAll(/<Cube\s+currency=['"](USD|GBP)['"]\s+rate=['"]([\d.]+)['"]\s*\/>/g)) {
      const rate = positiveValue(match[2]);
      if (rates.has(match[1]) && rates.get(match[1]) !== rate) throw new FeedError("The provider reported conflicting currency rates.");
      rates.set(match[1], rate);
    }
    return positiveValue(positiveValue(rates.get("USD")) / positiveValue(rates.get("GBP")));
  });
  return {
    group: "fx", symbol: "GBP/USD", label: "Sterling to US dollar reference rate",
    value, unit: "USD per GBP", observedAt, precision: "day",
    source: "European Central Bank · EUR cross rate", sourceUrl: ECB_FEED,
    stale: now > marketQuoteFreshUntil("day", observedAt),
  };
}

function parseUtcTime(raw: unknown): number {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(raw)) return NaN;
  const time = Date.parse(raw);
  // Date.parse normalizes impossible calendar days and 24:00 into the following day.
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === raw.slice(0, 19) ? time : NaN;
}

async function cryptoQuote(product: (typeof cryptoProducts)[number], fetcher: Fetcher, now: number): Promise<MarketQuote> {
  const ticker = JSON.parse(await readFeed(product.sourceUrl, fetcher));
  const tradedAt = parseUtcTime(ticker?.time);
  if (!Number.isFinite(tradedAt) || tradedAt > now + 60_000) throw new FeedError("The trade timestamp was invalid.");
  const observedAt = new Date(tradedAt).toISOString();
  return {
    group: "crypto", symbol: product.symbol, label: product.name + " spot last trade",
    value: positiveValue(ticker.price), unit: product.unit, observedAt, precision: "time",
    source: "Coinbase Exchange", sourceUrl: product.sourceUrl, stale: now > marketQuoteFreshUntil("time", observedAt),
  };
}

const xmlEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function rssValue(item: string, field: RegExp): string {
  const value = field.exec(item)?.[1]?.trim() ?? "";
  if (value.startsWith("<![CDATA[") && value.endsWith("]]>")) return value.slice(9, -3).trim();
  return value.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi, (entity: string, key: string) => {
    if (key[0] !== "#") return xmlEntities[key] ?? entity;
    const code = key[1] === "x" ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

const RSS_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function rssPublicationTime(date: string): number {
  const parts = /^(?:(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat),\s+)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}:\d{2})(:\d{2})?\s+(GMT|UTC|UT|Z|[+-]\d{4})$/.exec(date);
  if (!parts) return NaN;
  const [, day, month, year, hoursMinutes, seconds, zone] = parts;
  const monthNumber = RSS_MONTHS.indexOf(month) + 1;
  if (!monthNumber) return NaN;
  const wallTime = parseUtcTime(year + "-" + String(monthNumber).padStart(2, "0") + "-" + day.padStart(2, "0") +
    "T" + hoursMinutes + (seconds ?? ":00") + "Z");
  if (!/^[+-]/.test(zone)) return wallTime;
  const offsetHours = Number(zone.slice(1, 3)), offsetMinutes = Number(zone.slice(3));
  if (offsetHours > 23 || offsetMinutes > 59) return NaN;
  const offset = (offsetHours * 60 + offsetMinutes) * (zone[0] === "+" ? 1 : -1);
  return wallTime - offset * 60_000;
}

async function readHeadlines(feed: (typeof NEWS_FEEDS)[number], fetcher: Fetcher, now: number): Promise<MarketHeadline[]> {
  const rss = await readFeed(feed.url, fetcher);
  if (!/<rss(?:\s|>)/.test(rss) || !/<\/rss\s*>/.test(rss)) throw new FeedError("The source did not return an RSS feed.");
  const items: MarketHeadline[] = [];
  let validItems = 0;
  for (const match of rss.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const item = match[1];
    const url = rssValue(item, /<link>([\s\S]*?)<\/link>/);
    // Return only direct publication links from this source. Never fetch the articles.
    if (!feed.articleUrl.test(url)) continue;
    const title = rssValue(item, /<title>([\s\S]*?)<\/title>/).replace(/\s+/g, " ").trim();
    const date = rssValue(item, /<pubDate>([\s\S]*?)<\/pubDate>/);
    const time = rssPublicationTime(date);
    if (!title || !Number.isFinite(time) || time > now) continue;
    validItems++;
    if (now - time > 30 * DAY) continue;
    const characters = Array.from(title);
    items.push({
      title: characters.length > 512 ? characters.slice(0, 511).join("") + "…" : title,
      ...(characters.length > 512 && { titleTruncated: true }),
      url, publishedAt: new Date(time).toISOString(), source: feed.source,
    });
  }
  if (!validItems && (/<item\b/.test(rss) || !/<channel(?:\s|>)/.test(rss))) {
    throw new FeedError("The source did not return readable dated releases.");
  }
  // Revised titles may share a publication link. Retain the most recent dated entry.
  items.sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));
  const unique = new Map<string, MarketHeadline>();
  for (const item of items) if (!unique.has(item.url)) unique.set(item.url, item);
  return Array.from(unique.values()).slice(0, 3);
}

function issueMessage(error: unknown): string {
  return error instanceof FeedError ? error.message : "The source could not be reached or its response could not be read.";
}

export async function readMarketScan(fetcher: Fetcher = fetch, now = Date.now()): Promise<MarketScan> {
  const [[stocks, fx], crypto, news] = await Promise.all([
    Promise.allSettled([stockQuote(fetcher, now), forexQuote(fetcher, now)]),
    Promise.allSettled(cryptoProducts.map(product => cryptoQuote(product, fetcher, now))),
    Promise.allSettled(NEWS_FEEDS.map((feed) => readHeadlines(feed, fetcher, now))),
  ]);
  const scan: MarketScan = { scannedAt: new Date(now).toISOString(), quotes: [], headlines: [], issues: [] };
  for (const [feed, result] of [["stocks", stocks], ["fx", fx]] as const) {
    if (result.status === "fulfilled") scan.quotes.push(result.value);
    else scan.issues.push({ feed, message: issueMessage(result.reason) });
  }
  const cryptoIssues: string[] = [];
  crypto.forEach((result, index) => {
    if (result.status === "fulfilled") scan.quotes.push(result.value);
    else cryptoIssues.push(cryptoProducts[index].symbol + ". " + issueMessage(result.reason));
  });
  if (cryptoIssues.length) scan.issues.push({ feed: "crypto", message: cryptoIssues.join(" ") });
  const newsIssues: string[] = [];
  news.forEach((result, index) => {
    if (result.status === "fulfilled") scan.headlines.push(...result.value);
    else newsIssues.push(NEWS_FEEDS[index].source + ". " + issueMessage(result.reason));
  });
  scan.headlines.sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));
  scan.newsCoverage = news.map((result, index) => ({
    source: NEWS_FEEDS[index].source,
    status: result.status === "fulfilled" ? "available" : "missing",
  }));
  if (newsIssues.length) scan.issues.push({ feed: "news", message: newsIssues.join(" ") });
  return scan;
}
