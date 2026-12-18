import type { Metadata } from "next";
import { Suspense } from "react";
import { CryptoReplayPage } from "./CryptoReplayPage";
import { WholeMarketResearch } from "./WholeMarketResearch";

export const metadata: Metadata = {
  title: "Crypto paper research | Trader Builder",
  description: "See which Coinbase markets qualified for the £100 paper account and replay a coin using dated market prices.",
};

export default function CryptoPage() {
  return <main><WholeMarketResearch /><Suspense fallback={<p role="status">Opening crypto prices…</p>}>
    <CryptoReplayPage /></Suspense></main>;
}
