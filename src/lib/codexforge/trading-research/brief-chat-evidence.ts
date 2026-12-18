import { newsBriefHref, type DailyBrief } from "./daily-brief-types";

// Leave room in the 2,000-character message for the user's question and research instructions.
const EVIDENCE_LIMIT = 1_250;
const headlineStatus = { new: "new to this comparison", seen: "also in the previous brief", unknown: "no comparable earlier coverage" };

export function briefChatEvidence(brief: DailyBrief): string {
  const lines = [
    `Saved brief for ${brief.date}, captured ${brief.capturedAt}: ${newsBriefHref(brief.id)}`,
    brief.baselineStatus === "compared" ? `Compared with the brief for ${brief.previousDate}.` :
      `No brief for ${brief.previousDate} to compare against.`,
  ];
  const gaps = new Set<string>(brief.issues.map(issue => issue.feed));
  for (const feed of brief.coverage) if (feed.current === "missing") gaps.add(feed.source);
  if (gaps.size) lines.push(`Missing or incomplete at capture: ${[...gaps].join(", ")}.`);
  const stale = brief.quotes.filter(quote => quote.stale).map(quote => quote.symbol);
  if (stale.length) lines.push(`Stale at capture: ${stale.join(", ")}.`);

  const quotes = brief.quotes.map(quote => {
    let movement = "no comparable change";
    if (quote.changeStatus === "changed" && quote.changePercent !== null) {
      movement = `${Number(quote.changePercent.toPrecision(4))}% since the compared observation`;
    } else if (quote.changeStatus === "unchanged") movement = "unchanged";
    else if (quote.changeStatus === "same-observation") movement = "same observation";
    return `${quote.symbol}: ${quote.value} ${quote.unit} at ${quote.observedAt} (${movement}). ${quote.source}: ${quote.sourceUrl}`;
  });
  const headlines = brief.headlines.map(item => {
    const letters = Array.from(item.title);
    const title = letters.length > 100 ? letters.slice(0, 99).join("") + "…" : item.title;
    return `${item.source}, ${item.publishedAt} (${headlineStatus[item.comparison]}): ${JSON.stringify(title)} ${item.url}`;
  });

  // Keep each observation with its citation, and give both kinds of evidence room.
  const omitted = "More items are available in the linked brief.";
  let remaining = EVIDENCE_LIMIT - lines.join("\n").length - omitted.length - 1;
  let included = 0;
  for (let index = 0; index < Math.max(quotes.length, headlines.length); index++) {
    for (const item of [quotes[index], headlines[index]]) {
      if (item === undefined || item.length + 1 > remaining) continue;
      lines.push(item);
      remaining -= item.length + 1;
      included++;
    }
  }
  if (included < quotes.length + headlines.length) lines.push(omitted);
  return lines.join("\n");
}
