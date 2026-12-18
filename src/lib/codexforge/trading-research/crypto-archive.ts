type ArchivedAsset = {
  code: string; name: string; decimals: number; quote: string; tickerUrl: string;
  usdCloses: (number | null)[]; coverageStatus: string; missing: string | null;
  productId: string; candleUrl: string; conversionSourceUrls: string[];
};
const snapshot = {
  assets: [] as ArchivedAsset[], days: [] as string[],
  ecb: { rows: [] as { day: string; usd: number; gbp: number }[], sourceUrl: "" },
};
import { historicalCryptoMark, makeCryptoProduct } from "./crypto-paper";

const byCode = new Map(snapshot.assets.map(row => [row.code, row]));
export const cryptoProducts = snapshot.assets.map(row => ({
  ...makeCryptoProduct(row.code, row.name, row.decimals),
  symbol: row.code + "/" + row.quote, unit: row.quote + " per " + row.code, sourceUrl: row.tickerUrl,
}));
export function cryptoArchive(code: string) {
  const row = byCode.get(code);
  if (!row) throw new Error("Coin is outside the saved catalogue.");
  const marks = snapshot.ecb.rows.flatMap((fx, index) => {
    const close = row.usdCloses[index];
    if (close === null || fx.day !== snapshot.days[index]) return [];
    const closeAt = new Date(Date.parse(fx.day) + 86_400_000).toISOString();
    return [historicalCryptoMark(row, closeAt, close, fx.day, fx.usd / fx.gbp)];
  });
  const missingDays = snapshot.days.filter((_, i) => row.usdCloses[i] === null);
  const issue = row.coverageStatus === "partial"
    ? `${marks.length} of ${snapshot.days.length} daily closes available. Missing ${missingDays.join(", ")} UTC.`
    : row.missing ?? undefined;
  return { marks, issue, source: {
    name: "Coinbase " + row.productId.replace("-", "/") + " daily candles", href: row.candleUrl,
    fxName: "ECB sterling and US dollar reference rates", fxHref: snapshot.ecb.sourceUrl,
    conversionSources: row.conversionSourceUrls.filter(href => href !== snapshot.ecb.sourceUrl)
      .map(href => ({ name: "Coinbase USDC/GBP conversion candles", href })),
  } };
}
