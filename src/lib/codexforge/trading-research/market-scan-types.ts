export type MarketGroup = "stocks" | "fx" | "crypto";

export type MarketQuote = {
  group: MarketGroup;
  symbol: string;
  label: string;
  value: number;
  unit: string;
  observedAt: string;
  precision: "day" | "time";
  source: string;
  sourceUrl: string;
  stale: boolean;
};

export type MarketHeadline = {
  title: string;
  titleTruncated?: boolean;
  url: string;
  publishedAt: string;
  source: string;
};

export type MarketScan = {
  scannedAt: string;
  quotes: MarketQuote[];
  headlines: MarketHeadline[];
  newsCoverage?: { source: string; status: "available" | "missing" }[];
  issues: { feed: MarketGroup | "news"; message: string }[];
};

// A daily close/reference rate can span non-trading days. The spot feed reports individual trades.
export function marketQuoteFreshUntil(precision: MarketQuote["precision"], observedAt: string): number {
  return Date.parse(observedAt) + (precision === "day" ? 5 * 86_400_000 : 15 * 60_000);
}

export function marketQuoteIsStale(quote: MarketQuote, at: number): boolean {
  return quote.stale || !(at <= marketQuoteFreshUntil(quote.precision, quote.observedAt));
}
