import { isNewsBriefId, newsBriefHref, type DailyBrief } from "../trading-research/daily-brief-types";

export function requestsMarketNewsBrief(message: string): boolean {
  const question = message.trim().replace(/[’‘]/gu, "'").replace(/\s+/gu, " ").toLowerCase();
  return /^what(?:'?s| has)? changed(?: in (?:the )?(?:(?:financial |stock )?markets?|(?:market |financial |stock market )?news|market headlines))? since yesterday[?!.]?$/u.test(question);
}

export function validNewsBriefTurn(
  id: unknown, state: unknown, assistantText: string | undefined, hasRunOrBrainRoute: boolean
): id is string | null {
  if (hasRunOrBrainRoute) return false;
  if (id === null) return state === "binding" && assistantText === undefined;
  return isNewsBriefId(id) && state === "succeeded" && assistantText?.endsWith("\n" + newsBriefHref(id)) === true;
}

export type JarvisNewsBriefSnapshot = Pick<DailyBrief, "id" | "date" | "baselineStatus" | "previousDate" | "quotes" | "headlines" | "coverage">;

const percentage = new Intl.NumberFormat("en-GB", { style: "percent", maximumSignificantDigits: 3, signDisplay: "exceptZero" });

export function describeNewsBrief(brief: JarvisNewsBriefSnapshot, excludeTitle?: (title: string) => boolean): string {
  if (!isNewsBriefId(brief.id)) throw new Error("Invalid saved news brief ID.");
  const fresh = brief.headlines.filter(headline => headline.comparison === "new");
  const seen = brief.headlines.filter(headline => headline.comparison === "seen").length;
  const missingToday = brief.coverage.filter(feed => feed.current === "missing").map(feed => feed.source);
  const missingYesterday = brief.coverage.filter(feed => feed.previous === "missing").map(feed => feed.source);
  const fullCoverage = brief.coverage.length > 0 && brief.coverage.every(feed => feed.current === "available" && feed.previous === "available");
  const lines = [`Market news for ${brief.date} (London).`];
  if (brief.baselineStatus === "first") {
    lines.push("This is the first saved brief. It provides a baseline for future comparisons.");
  } else if (brief.baselineStatus === "missing-yesterday") {
    lines.push(`There is no saved brief for ${brief.previousDate} to compare with.`);
  } else if (fullCoverage || fresh.length || seen) {
    const counts = [];
    if (fullCoverage || fresh.length) counts.push(`${fresh.length} new`);
    if (seen) counts.push(`${seen} previously seen`);
    lines.push(`Among comparable headlines, ${counts.join(", ")} since the ${brief.previousDate} brief.`);
  }
  if (missingToday.length) lines.push(`${missingToday.join(" and ")} ${missingToday.length === 1 ? "was" : "were"} unavailable for this capture.`);
  if (missingYesterday.length) lines.push(`${missingYesterday.join(" and ")} ${missingYesterday.length === 1 ? "was" : "were"} unavailable in yesterday’s capture.`);
  if (!brief.headlines.length) lines.push("No headlines were available in this capture.");
  const highlights = fresh.length ? fresh : brief.headlines;
  for (const headline of highlights.filter(item => !excludeTitle?.(item.title)).slice(0, 2)) {
    const characters = Array.from(headline.title);
    const title = characters.length > 120 ? characters.slice(0, 119).join("") + "…" : headline.title;
    lines.push(`• ${headline.source} reported “${title}”`);
  }
  if (brief.baselineStatus === "compared") {
    const movements = brief.quotes
      .filter(quote => quote.changeStatus === "changed" && quote.changePercent !== null)
      .sort((a, b) => Math.abs(b.changePercent!) - Math.abs(a.changePercent!)).slice(0, 3);
    if (movements.length) {
      lines.push("Quote changes between saved observations: " + movements.map(quote =>
        `${quote.symbol} ${percentage.format(quote.changePercent! / 100)}`
      ).join(", ") + ".");
    } else if (brief.quotes.some(quote => quote.changeStatus === "unchanged")) {
      lines.push("The comparable quotes with newer observations held their previous values.");
    } else {
      lines.push("There were no comparable, newer quote observations.");
    }
  }
  return [...lines, newsBriefHref(brief.id)].join("\n");
}
