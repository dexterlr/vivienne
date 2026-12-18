"use client";

import { LocalAnchor } from "@/LocalLink";
import { useCallback, useEffect, useRef, useState } from "react";
import chat from "@/lib/codexforge/jarvis-chat/components/JarvisChatPanel.module.css";
import styles from "./TradingPracticePanel.module.css";
import text from "./TradingText.module.css";

const endpoint = "/api/codexforge/trading-research/live-account";
const verificationMessages = {
  "verified-gbp": "GBP account verified",
  "verified-non-gbp": "Connected. The account’s primary currency is not GBP.",
  "authentication-failed": "Check the key and secret. Trading 212 could not authenticate this pair.",
  "permission-denied": "Account access needed. Check the live key’s account-data permission and IP restrictions.",
  "rate-limited": "Trading 212 has requested a pause. Wait a moment before verifying again.",
  unavailable: "The live connection could not be checked. Try again.",
} as const;
const messages = {
  loading: "Checking local setup…",
  "setup-unavailable": "Could not check local setup. Try the local check again.",
  unconfigured: "Live credentials needed",
  unverified: "Ready to verify",
  verifying: "Verifying with Trading 212…",
  ...verificationMessages,
} as const;
type Status = keyof typeof messages;

export function TradingLiveConnection() {
  const [status, setStatus] = useState<Status>("loading");
  const pending = useRef<AbortController | null>(null);
  const setup = useRef<HTMLDetailsElement>(null);
  const busy = status === "loading" || status === "verifying";
  const configured = status === "unverified" || status === "verifying" || Object.hasOwn(verificationMessages, status);

  const check = useCallback(async (action: "setup" | "verify") => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const local = action === "setup";
    const failure = local ? "setup-unavailable" : "unavailable";
    setStatus(local ? "loading" : "verifying");
    try {
      const options: RequestInit = { cache: "no-store", signal: controller.signal };
      const res = await fetch(endpoint, local ? options : {
        ...options, method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "verify" }),
      });
      if (!res.ok) throw new Error();
      const outcome: unknown = (await res.json())?.status;
      if (controller.signal.aborted) return;
      if (outcome === "unconfigured" || (local && outcome === "unverified")) {
        setStatus(outcome);
      } else if (!local && typeof outcome === "string" && Object.hasOwn(verificationMessages, outcome)) {
        setStatus(outcome as keyof typeof verificationMessages);
      } else {
        setStatus(failure);
      }
    } catch {
      if (!controller.signal.aborted) setStatus(failure);
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, []);

  useEffect(() => {
    void check("setup");
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [check]);

  useEffect(() => {
    if (setup.current && (status === "unconfigured" || status === "setup-unavailable")) setup.current.open = true;
  }, [status]);

  return (
    <section id="live-account" className={`${chat.panel} ${text.reading}`} aria-labelledby="live-account-title">
      <header className={chat.panelHeader}>
        <div>
          <h2 id="live-account-title" className={chat.panelTitle}>Trading 212 live connection</h2>
          <p className={chat.panelSummary}>Set up read-only access on this PC, then verify your live account currency with Trading 212.</p>
        </div>
      </header>
      <p className={chat.fieldHelp} role="status">{messages[status]}</p>
      <details className={chat.boundaryStrip} ref={setup}>
        <summary className={chat.boundarySummary}>Set up a read-only live key</summary>
        <ol className={styles.setup}>
          <li>In your real Trading 212 Invest or Stocks ISA account, open <strong>Menu → Settings → API (Beta) → Generate API key</strong>. Enable only the permission to read account data. <LocalAnchor href="https://helpcentre.trading212.com/hc/en-us/articles/14584770928157-Trading-212-API-key" target="_blank" rel="noreferrer">Trading 212 key guide</LocalAnchor></li>
          <li>On the PC running Vivienne, open PowerShell in the Vivienne frontend folder and run <code>.\scripts\setup-trading212-live.ps1</code>. Enter the API key and secret at the two masked prompts. Windows protects them for your user account.</li>
          <li>Select <strong>Recheck local setup</strong>. Once Vivienne detects the saved credentials, select <strong>Verify live account</strong>.</li>
        </ol>
        <button className={chat.secondaryButton} type="button" disabled={busy} onClick={event => { if (event.detail < 2) void check("setup"); }}>
          Recheck local setup
        </button>
      </details>
      {configured && <div>
        <button className={chat.secondaryButton} type="button" disabled={busy} onClick={event => { if (event.detail < 2) void check("verify"); }}>
          Verify live account
        </button>
      </div>}
    </section>
  );
}
