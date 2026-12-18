import type { MarketHeadline, MarketQuote, MarketScan } from "./market-scan-types";

export function isNewsBriefId(id: unknown): id is string {
  return typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
}

export function tradingConversationParam(params: Pick<URLSearchParams, "getAll">) {
  const values = params.getAll("conversation");
  return values.length === 1 && /^[a-f0-9]{24}$/.test(values[0]) ? values[0] : null;
}

function tradingPageHref(query: URLSearchParams, conversationId?: string | null) {
  if (conversationId && /^[a-f0-9]{24}$/.test(conversationId)) query.set("conversation", conversationId);
  return "/jarvis-trading" + (query.size ? "?" + query : "");
}

export function tradingWorkspaceHref(conversationId?: string | null) {
  return tradingPageHref(new URLSearchParams(), conversationId);
}

export function newsBriefHref(id: string, conversationId?: string | null) {
  if (!isNewsBriefId(id)) throw new Error("Invalid news brief ID.");
  return tradingPageHref(new URLSearchParams({ brief: id }), conversationId) + "#news-brief";
}

export type BriefHistoryEntry = {
  id: string;
  date: string;
  capturedAt: string;
  scheduled: boolean;
  hasCoverage: boolean;
  missingSources: string[];
};

export type BriefHistory = {
  checkedAt: string;
  today: string;
  yesterday: string;
  beforeScheduledTime: boolean;
  latestToday: BriefHistoryEntry | null;
  latestYesterday: BriefHistoryEntry | null;
  recent: BriefHistoryEntry[];
};

export type DailyBriefQuote = MarketQuote & {
  previous: MarketQuote | null;
  change: number | null;
  changePercent: number | null;
  changeStatus: "changed" | "unchanged" | "same-observation" | "unavailable";
};

export type DailyBrief = {
  id: string;
  date: string;
  capturedAt: string;
  previousDate: string;
  previousBriefId: string | null;
  baselineStatus: "first" | "missing-yesterday" | "compared";
  quotes: DailyBriefQuote[];
  headlines: (MarketHeadline & { comparison: "new" | "seen" | "unknown" })[];
  coverage: {
    source: string;
    current: "available" | "missing";
    previous: "available" | "missing" | "no-brief";
  }[];
  issues: MarketScan["issues"];
};
