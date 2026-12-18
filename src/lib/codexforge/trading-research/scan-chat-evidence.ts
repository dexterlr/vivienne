import { marketQuoteIsStale, type MarketScan } from "./market-scan-types";

export const marketFeedLabels = { stocks: "Stocks", fx: "Currencies", crypto: "Crypto", news: "News" };

// Leave room for the user's question and Trader Builder's research instructions.
const scanEvidenceLimit = 900;
type EvidenceRow = { text: string; staleSymbol?: string };

export function scanChatEvidence(scan: MarketScan, at: number, refreshFailed: boolean) {
  const header = [`Market scan retrieved ${scan.scannedAt}.`];
  if (refreshFailed) header.push("The most recent refresh failed. These observations are from the previous scan.");
  const missingNews = scan.newsCoverage?.filter(feed => feed.status === "missing").map(feed => feed.source) ?? [];
  const missing = new Set(missingNews);
  for (const issue of scan.issues) {
    if (issue.feed !== "news" || !missingNews.length) missing.add(marketFeedLabels[issue.feed]);
  }
  if (missing.size) header.push(`Incomplete coverage: ${[...missing].join(", ")}.`);

  const quotes: EvidenceRow[] = scan.quotes.map(quote => {
    const stale = marketQuoteIsStale(quote, at);
    return {
      text: `${quote.label} (${quote.symbol}): ${quote.value} ${quote.unit} at ${quote.observedAt}${stale ? " [stale]" : ""}. ${quote.source}: ${quote.sourceUrl}`,
      staleSymbol: stale ? quote.symbol : undefined,
    };
  });
  const headlines: EvidenceRow[] = scan.headlines.map(headline => {
    const characters = Array.from(headline.title);
    const title = characters.length > 100 ? characters.slice(0, 99).join("") + "…" : headline.title;
    return { text: `${headline.source} at ${headline.publishedAt}: ${JSON.stringify(title)} ${headline.url}` };
  });
  const items = [...quotes, ...headlines];
  function excerpt(selected: EvidenceRow[]) {
    const lines = [...header];
    const skippedStale = quotes.filter(quote => quote.staleSymbol && !selected.includes(quote));
    if (skippedStale.length) lines.push(`Stale observations omitted: ${skippedStale.map(quote => quote.staleSymbol).join(", ")}.`);
    for (const item of items) if (selected.includes(item)) lines.push(item.text);
    const omitted = items.length - selected.length;
    if (omitted) lines.push(`${omitted} ${omitted === 1 ? "item" : "items"} omitted from this draft. See Markets and news for the full scan.`);
    return lines.join("\n");
  }

  const full = excerpt(items);
  if (full.length <= scanEvidenceLimit) return full;

  // Preserve a quote and a release together when both fit alongside the omission notice.
  const selected: EvidenceRow[] = [];
  for (const quote of quotes) {
    const headline = headlines.find(item => excerpt([quote, item]).length <= scanEvidenceLimit);
    if (headline) {
      selected.push(quote, headline);
      break;
    }
  }
  for (const item of items) {
    if (!selected.includes(item) && excerpt([...selected, item]).length <= scanEvidenceLimit) selected.push(item);
  }
  return excerpt(selected);
}
