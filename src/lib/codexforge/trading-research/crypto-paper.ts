import { isNewsBriefId, type DailyBrief } from "./daily-brief-types";
import { marketQuoteIsStale } from "./market-scan-types";

function validCode(code: string) {
  return typeof code === "string" && /^[A-Z0-9](?:[A-Z0-9]|[._-](?=[A-Z0-9])){0,39}$/.test(code);
}

function validDecimals(decimals: number) {
  return Number.isInteger(decimals) && decimals >= 0 && decimals <= 18;
}

export function makeCryptoProduct(code: string, name: string, decimals: number) {
  if (!validCode(code) || typeof name !== "string" || !name.trim() || name.length > 160 || !validDecimals(decimals)) {
    throw new Error("Invalid crypto product code, name or quantity precision.");
  }
  return { code, name: name.trim(), decimals, scale: 10 ** decimals, symbol: code + "/USD", unit: "USD per " + code,
    sourceUrl: "https://api.exchange.coinbase.com/products/" + code + "-USD/ticker" };
}

export const CRYPTO_ASSETS = {
  BTC: makeCryptoProduct("BTC", "Bitcoin", 8),
  ETH: makeCryptoProduct("ETH", "Ethereum", 8),
  XRP: makeCryptoProduct("XRP", "XRP", 6),
  SOL: makeCryptoProduct("SOL", "Solana", 9),
} as const;
export type CryptoAsset = keyof typeof CRYPTO_ASSETS;
export type CryptoProduct = ReturnType<typeof makeCryptoProduct>;
type ReplayProduct = CryptoAsset | Pick<CryptoProduct, "code" | "name" | "decimals">;

function productSpec(asset: ReplayProduct) {
  if (asset && typeof asset === "object") return makeCryptoProduct(asset.code, asset.name, asset.decimals);
  if (!Object.hasOwn(CRYPTO_ASSETS, asset)) throw new Error("Choose a supported crypto product from the catalogue.");
  return CRYPTO_ASSETS[asset];
}

export type CryptoReplayMark = {
  asset: string;
  decimals: number;
  basis: "saved-brief" | "historical-close";
  briefId: string;
  capturedAt: string;
  spotAt: string;
  fxDate: string;
  spotUsd: number;
  usdPerGbp: number;
  gbpPerUnit: number;
};

const londonDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
});
const rateScale = 100_000_000;
const feePence = 25;
const basis = 10_000;
const adverseBps = 25;
const scanTimeoutMs = 8_000; // A scan is timestamped before its concurrent 8-second feed requests.

function instant(value: string) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

// Pin USD per GBP to eight decimals; spot prices may be much smaller than 1e-8 USD.
function fxUnits(value: number) {
  const units = Math.round(value * rateScale);
  return typeof value === "number" && Number.isSafeInteger(units) && units > 0 ? units : 0;
}

type Brief = Pick<DailyBrief, "id" | "date" | "capturedAt" | "quotes">;

function sterlingReference(spot: number, fx: number) {
  const sterling = spot / (fxUnits(fx) / rateScale);
  return typeof spot === "number" && Number.isFinite(sterling) && sterling > 0 ? sterling : 0;
}

function pairedMark(brief: Brief, nowMs: number, product: CryptoProduct): CryptoReplayMark | null {
  if (!brief || !isNewsBriefId(brief.id) || !Array.isArray(brief.quotes)) return null;
  const capture = instant(brief.capturedAt);
  if (!Number.isFinite(capture) || capture > nowMs || londonDay.format(capture) !== brief.date) return null;
  const spotQuotes = brief.quotes.filter(q => q?.symbol === product.symbol);
  const fxQuotes = brief.quotes.filter(q => q?.symbol === "GBP/USD");
  if (spotQuotes.length !== 1 || fxQuotes.length !== 1) return null;
  const [spot] = spotQuotes;
  const [fx] = fxQuotes;
  if (spot.group !== "crypto" || spot.unit !== product.unit || spot.precision !== "time"
      || spot.source !== "Coinbase Exchange" || spot.sourceUrl !== product.sourceUrl
      || fx.group !== "fx" || fx.unit !== "USD per GBP" || fx.precision !== "day"
      || fx.source !== "European Central Bank · EUR cross rate" || fx.sourceUrl !== "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml") return null;
  const trade = instant(spot.observedAt);
  const fxDay = instant(fx.observedAt + "T00:00:00.000Z");
  if (!Number.isFinite(trade) || trade > Math.min(nowMs, capture + scanTimeoutMs)
      || !Number.isFinite(fxDay) || fxDay > capture
      || spot.stale !== false || fx.stale !== false || marketQuoteIsStale(spot, capture) || marketQuoteIsStale(fx, capture)) return null;
  const gbpPerUnit = sterlingReference(spot.value, fx.value);
  if (!gbpPerUnit) return null;
  return {
    asset: product.code, decimals: product.decimals, basis: "saved-brief", briefId: brief.id,
    capturedAt: brief.capturedAt, spotAt: spot.observedAt, fxDate: fx.observedAt,
    spotUsd: spot.value, usdPerGbp: fx.value, gbpPerUnit,
  };
}

export function cryptoReplayCaptures(briefs: readonly Brief[], nowMs: number, asset: ReplayProduct) {
  const product = productSpec(asset);
  if (!Number.isFinite(nowMs)) throw new Error("The time of this replay could not be verified.");
  const candidates: CryptoReplayMark[] = [];
  const prices = new Map<string, number>();
  const conflicts = new Set<string>();
  const dailyFx = new Map<string, number>();
  const conflictingFxDates = new Set<string>();
  for (const brief of briefs) {
    const mark = pairedMark(brief, nowMs, product);
    if (!mark) continue;
    const previous = prices.get(mark.spotAt);
    if (previous !== undefined && previous !== mark.spotUsd) conflicts.add(mark.spotAt);
    prices.set(mark.spotAt, mark.spotUsd);
    const previousFx = dailyFx.get(mark.fxDate);
    if (previousFx !== undefined && previousFx !== mark.usdPerGbp) conflictingFxDates.add(mark.fxDate);
    dailyFx.set(mark.fxDate, mark.usdPerGbp);
    candidates.push(mark);
  }
  candidates.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt) || a.briefId.localeCompare(b.briefId));
  const marks: CryptoReplayMark[] = [];
  const ids = new Set<string>();
  for (const mark of candidates) {
    if (conflicts.has(mark.spotAt) || conflictingFxDates.has(mark.fxDate) || ids.has(mark.briefId)) continue;
    const last = marks.at(-1);
    if (last && (mark.capturedAt <= last.capturedAt || mark.spotAt <= last.spotAt || mark.fxDate < last.fxDate)) continue;
    marks.push(mark);
    ids.add(mark.briefId);
  }
  return { marks, unavailableCount: briefs.length - marks.length };
}

const frankfurtHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" });

// The caller supplies the documented end of a public bar, independently of the saved-brief clock.
export function historicalCryptoMark(asset: ReplayProduct, closeAt: string, spotUsd: number, fxDate: string, usdPerGbp: number): CryptoReplayMark {
  const product = productSpec(asset);
  const closeStamp = closeAt.replace(/(T\d\d:\d\d:\d\d)Z$/, "$1.000Z");
  const close = instant(closeStamp);
  const day = instant(fxDate + "T00:00:00.000Z");
  const gbpPerUnit = sterlingReference(spotUsd, usdPerGbp);
  if (!Number.isFinite(close) || close > Date.now() || !gbpPerUnit
      || !Number.isFinite(day) || day > close || close - day > 5 * 86_400_000
      || (fxDate === closeAt.slice(0, 10) && Number(frankfurtHour.format(close)) < 16)) {
    throw new Error("The historical close needs a dated positive price and an available currency reference.");
  }
  return { asset: product.code, decimals: product.decimals, basis: "historical-close", briefId: "",
    capturedAt: closeStamp, spotAt: closeStamp, fxDate, spotUsd, usdPerGbp, gbpPerUnit };
}

function safeNumber(value: bigint) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error("These quotes exceed the supported replay range.");
  return number;
}

export class ReplayAffordabilityError extends Error {
  constructor(readonly stage: "buy" | "sell", message: string) { super(message); }
}

function pennyPricePerUnit(mark: CryptoReplayMark, side: "buy" | "sell") {
  const fx = fxUnits(mark.usdPerGbp);
  if (!sterlingReference(mark.spotUsd, mark.usdPerGbp)) throw new Error("The replay needs positive crypto and currency rates.");
  // Convert the source number's decimal representation (including scientific notation) to an exact fraction.
  const [coefficient, exponent = "0"] = String(mark.spotUsd).split("e");
  const [whole, fractional = ""] = coefficient.split(".");
  const power = Number(exponent) - fractional.length;
  const digits = BigInt(whole + fractional);
  const ten = BigInt(10);
  const spotNumerator = digits * ten ** BigInt(Math.max(0, power));
  const spotDenominator = ten ** BigInt(Math.max(0, -power));
  const factor = side === "buy" ? basis + adverseBps : basis - adverseBps;
  return { numerator: spotNumerator * BigInt(rateScale) * BigInt(factor) * BigInt(100),
    denominator: spotDenominator * BigInt(fx) * ten ** BigInt(mark.decimals) * BigInt(basis) };
}

function roundedNotional(quantity: bigint, price: ReturnType<typeof pennyPricePerUnit>) {
  return safeNumber((BigInt(2) * quantity * price.numerator + price.denominator) / (BigInt(2) * price.denominator));
}

export function replayCrypto(buy: CryptoReplayMark, sell: CryptoReplayMark, startingPence = 10_000) {
  if (!Number.isSafeInteger(startingPence) || startingPence < 1) throw new Error("Use a positive budget in whole pence.");
  if (!validCode(buy.asset) || !validDecimals(buy.decimals) || buy.asset !== sell.asset || buy.decimals !== sell.decimals
      || buy.basis !== sell.basis || (buy.basis !== "saved-brief" && buy.basis !== "historical-close")) {
    throw new Error("Choose two observations from the same asset and price series.");
  }
  if ((buy.basis === "saved-brief" && buy.briefId === sell.briefId) || !(instant(sell.capturedAt) > instant(buy.capturedAt))
      || !(instant(sell.spotAt) > instant(buy.spotAt))) throw new Error("Choose a later capture with a new price observation.");
  const ask = pennyPricePerUnit(buy, "buy");
  const bid = pennyPricePerUnit(sell, "sell");
  if (startingPence <= feePence) throw new ReplayAffordabilityError("buy", "The paper budget must cover the buying fee and the asset.");
  const spendable = BigInt(startingPence - feePence);
  const quantity = spendable * ask.denominator / ask.numerator;
  if (!quantity) throw new ReplayAffordabilityError("buy", "The paper budget cannot buy the smallest supported fraction at this price.");
  const baseUnits = quantity <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(quantity) : String(quantity);
  const digits = String(quantity).padStart(buy.decimals + 1, "0");
  const quantityText = buy.decimals ? digits.slice(0, -buy.decimals) + "." + digits.slice(-buy.decimals) : digits;
  const buyPence = roundedNotional(quantity, ask);
  const sellPence = roundedNotional(quantity, bid);
  const remainingPence = startingPence - buyPence - feePence;
  const endingPence = safeNumber(BigInt(sellPence) + BigInt(remainingPence - feePence));
  if (endingPence < 0) throw new ReplayAffordabilityError("sell", "The sale and remaining sterling cannot cover the selling fee.");
  return { asset: buy.asset, baseUnits, quantityText, scale: 10 ** buy.decimals, startingPence, buyPence, sellPence, buyFeePence: feePence, sellFeePence: feePence,
    remainingPence, endingPence, pnlPence: endingPence - startingPence, cashBenchmarkPence: startingPence };
}
