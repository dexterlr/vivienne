"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { CryptoReplayMark } from "@/lib/codexforge/trading-research/crypto-paper";
import { cryptoArchive, cryptoProducts } from "@/lib/codexforge/trading-research/crypto-archive";
import { CryptoPaperReplay } from "./CryptoPaperReplay";
import { readReplaySelection, replayHref } from "./replay-selection";

type Captures = Record<string, { marks: CryptoReplayMark[]; unavailableCount: number }>;
type CaptureResponse = { requested: string | null; asOf: string | null; captures: Captures | null };

export function CryptoReplayPage() {
  const [response, setResponse] = useState<CaptureResponse | null>(null);
  const params = useSearchParams();
  const { selection, invalid } = readReplaySelection(params, cryptoProducts);
  const { asset } = selection;
  const cutoff = selection.pair?.asOf ?? null;
  const loaded = response !== null && (response.requested === cutoff || (cutoff !== null && response.asOf === cutoff));
  const archive = useMemo(() => cryptoArchive(asset), [asset]);

  useEffect(() => {
    if (loaded) return;
    const controller = new AbortController();
    async function load() {
      try {
        const query = cutoff ? "?" + new URLSearchParams({ asOf: cutoff }) : "";
        const res = await fetch("/api/codexforge/trading-research/crypto-replay" + query, {
          signal: controller.signal, cache: "no-store",
        });
        if (!res.ok) throw new Error("Could not read the saved captures.");
        const asOf = res.headers.get("X-Replay-As-Of");
        if (cutoff && asOf !== cutoff) throw new Error("The saved replay window could not be verified.");
        const result: Captures = await res.json();
        if (!result || Array.isArray(result) || typeof result !== "object" || !Object.values(result).every(entry =>
          Array.isArray(entry?.marks) && Number.isSafeInteger(entry.unavailableCount))) {
          throw new Error("Unreadable market captures.");
        }
        if (!controller.signal.aborted) setResponse({ requested: cutoff, asOf, captures: result });
      } catch {
        if (!controller.signal.aborted) setResponse({ requested: cutoff, asOf: null, captures: null });
      }
    }
    void load();
    return () => controller.abort();
  }, [cutoff, loaded]);

  if (!loaded) return <p role="status">Opening saved crypto prices…</p>;
  const captures = response.captures;
  return <CryptoPaperReplay selection={selection} invalidSelection={invalid} products={cryptoProducts}
    hrefFor={next => replayHref(params, next)} asOf={response.asOf} marks={captures?.[asset]?.marks ?? []}
    unavailableCount={captures?.[asset]?.unavailableCount ?? 0} storageUnavailable={captures === null}
    historicalMarks={archive.marks} historicalSource={archive.source} historicalIssue={archive.issue} />;
}
