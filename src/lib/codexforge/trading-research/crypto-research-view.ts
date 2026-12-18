export type CryptoResearchSource = { name: string; href: string };

export type CryptoClockCheck = {
  status: "verified" | "skewed" | "unavailable";
  message: string;
  offsetSeconds: number | null;
  roundTripSeconds: number | null;
  limitSeconds: number;
  sourceUrl: string;
  requestedAt: string | null;
  receivedAt: string | null;
  exchangeAt: string | null;
};

export type CryptoValuationQuote = {
  product: string;
  baseCurrency: string;
  quoteCurrency: string;
  side: "bid" | "ask";
  bid: string;
  ask: string;
  bidSize: string;
  askSize: string;
  observedAt: string;
  receivedAt: string;
  sourceUrl: string;
};

type CryptoValuationObservation = {
  checkedAt: string;
  clockCheck: CryptoClockCheck | null;
  reason: string;
  cashPence?: number;
  asset?: string;
  quantity?: string;
  quotes: CryptoValuationQuote[];
};

export type CryptoPaperValuation = CryptoValuationObservation & ({
  status: "cash" | "blocked" | "clock";
} | {
  status: "valued";
  asset: string;
  quantity: string;
  cashPence: number;
  expiresAt: string;
  grossPence: number;
  sellFeePence: number;
  netProceedsPence: number;
  totalPence: number;
  pnlPence: number;
  slippageBps: number;
  fillCount: number;
  feePerFillPence: number;
  conversionDust?: string;
  conversionDustCurrency?: string;
  fxMethod?: string;
  breakEvenBid?: string;
  breakEvenQuote?: string;
});

export type CryptoResearchCandidate = {
  code: string;
  name: string;
  pair: string;
  price: number;
  quote: string;
  low: number;
  high: number;
  rangePct: number;
  threeDayPct: number;
  sevenDayPct: number;
  relativeVolume: number;
  turnoverGbp: number;
  spreadPct: number | null;
  reason: string;
  sourceUrl: string;
};

export type CryptoResearchDecision = {
  action: "paper-buy" | "held" | "cash" | "paper-sell";
  reason: string;
  asset?: string;
  quantity?: string;
  priceGbp?: number;
  spentPence?: number;
  feePence?: number;
  cashPence: number;
  asOf?: string;
  researchSources?: CryptoResearchSource[];
  sale?: { asset: string; quantity: string; proceedsPence: number; feePence: number; realisedPnlPence: number };
};

export const hasPaperPosition = (decision: CryptoResearchDecision) => decision.action === "held" || decision.action === "paper-buy";

export type CryptoResearchView = {
  asOf: string;
  universe: number;
  liquid: number;
  analysed: number;
  matches: number;
  rule: string;
  method?: string;
  candidates: CryptoResearchCandidate[];
  decision: CryptoResearchDecision;
  coverageNotes?: string[];
  clockCheck?: CryptoClockCheck;
  finalistsBeforeQuotes?: number;
  unverifiedQuotes?: number;
};
