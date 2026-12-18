import type { CryptoReplayMark } from "@/lib/codexforge/trading-research/crypto-paper";

type Basis = CryptoReplayMark["basis"];
export type ReplaySelection = {
  asset: string;
  basis?: Basis;
  pair?: { buy: string; sell: string; asOf?: string };
};

const replayKeys = ["asset", "basis", "buy", "sell", "asOf"] as const;

export function readReplaySelection(params: Pick<URLSearchParams, "get" | "getAll">, products: readonly { code: string }[]) {
  const code = params.get("asset")?.toUpperCase();
  const knownAsset = products.find(product => product.code === code)?.code;
  const asset = knownAsset ?? "XRP";
  const basis = params.get("basis");
  const buy = params.get("buy");
  const sell = params.get("sell");
  const asOf = params.get("asOf");
  const hasPair = buy !== null || sell !== null || asOf !== null;
  const invalid = replayKeys.some(key => params.getAll(key).length > 1)
    || (basis !== null && basis !== "historical-close" && basis !== "saved-brief")
    || (hasPair && (!knownAsset || !basis || !buy || !sell))
    || (asOf !== null && (basis !== "saved-brief" || !Number.isFinite(Date.parse(asOf))
      || new Date(asOf).toISOString() !== asOf));
  const selection: ReplaySelection = { asset };
  if (basis === "historical-close" || basis === "saved-brief") selection.basis = basis;
  if (!invalid && buy && sell) selection.pair = { buy, sell, asOf: asOf ?? undefined };
  return { selection, invalid };
}

export function replayHref(params: Pick<URLSearchParams, "toString">, selection: ReplaySelection) {
  const query = new URLSearchParams(params.toString());
  for (const key of replayKeys) query.delete(key);
  query.set("asset", selection.asset);
  if (selection.basis) query.set("basis", selection.basis);
  if (selection.pair) {
    query.set("buy", selection.pair.buy);
    query.set("sell", selection.pair.sell);
    if (selection.pair.asOf) query.set("asOf", selection.pair.asOf);
  }
  return "/jarvis-trading/crypto?" + query.toString() + "#coin-replay";
}
