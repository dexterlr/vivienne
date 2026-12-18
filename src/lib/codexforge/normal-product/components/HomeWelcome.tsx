"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useState, type ReactNode } from "react";
import type { LocalStatus, OnlineStatus } from "../../home-ai-status/types";
import styles from "./HomeWelcome.module.css";

const localStates = ["running", "connected", "installed", "offline", "unknown"] as const;
const onlineStates = ["connected", "configured", "disconnected", "unknown"] as const;
type Provider = LocalStatus | OnlineStatus;
type ProviderStatus = Provider["status"];
type Snapshot = { local: Provider[] | null; online: Provider[] | null; checkedAt: string };
type ReadState = { phase: "loading" | "ready" | "error"; snapshot?: Snapshot };
const labels: Record<ProviderStatus, string> = {
  running: "Running", installed: "Installed", connected: "Connected", configured: "Configured",
  offline: "Offline", disconnected: "Disconnected", unknown: "Unknown",
};
const timestamp = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

function providers(rows: unknown, states: readonly ProviderStatus[]): Provider[] | null {
  if (!Array.isArray(rows)) return null;
  const result: Provider[] = [];
  for (const row of rows) {
    if (!row || typeof row.name !== "string" || !row.name.trim()) return null;
    result.push({
      name: row.name.trim(), status: states.includes(row.status) ? row.status : "unknown",
      detail: typeof row.detail === "string" ? row.detail.trim() : "",
    });
  }
  return result.sort((left, right) => states.indexOf(left.status) - states.indexOf(right.status));
}

export async function readHomeConnections(signal: AbortSignal, request: typeof fetch = fetch): Promise<Snapshot> {
  const response = await request("/api/codexforge/home-ai-status", {
    method: "GET", signal, credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store",
  });
  if (!response.ok) throw new Error("AI status unavailable");
  const data = await response.json();
  if (data?.ok !== true || typeof data.checkedAt !== "string" || !Number.isFinite(Date.parse(data.checkedAt))) {
    throw new Error("Invalid AI status");
  }
  const local = providers(data.local, localStates), online = providers(data.online, onlineStates);
  if (!local && !online) throw new Error("Missing AI status");
  return { local, online, checkedAt: data.checkedAt };
}

function ProviderGroup({ title, rows, loading }: { title: string; rows?: Provider[] | null; loading: boolean }) {
  return <div className={styles.group}>
    <dt>{title}</dt>
    <dd>{rows?.length ? <>
      {rows.slice(0, 2).map((row, index) => <span className={styles.provider} key={row.name + index}>
        <strong>{row.name}</strong> <span className={styles.state} data-active={row.status === "connected" || row.status === "running"}>{labels[row.status]}</span>
      </span>)}
      {rows.length > 2 && <small>+{rows.length - 2} more</small>}
    </> : rows ? "None reported" : loading ? "Checking…" : "Unknown"}</dd>
  </div>;
}

export function ConnectionSummary({ state, refresh }: { state: ReadState; refresh: () => void }) {
  const { phase, snapshot } = state;
  const loading = phase === "loading";
  const partial = snapshot && (!snapshot.local || !snapshot.online);
  return <section className={styles.connections} aria-labelledby="home-ai-connections">
    <div className={styles.statusHeading}>
      <h2 id="home-ai-connections">AI connections</h2>
      <LocalAnchor href="/updates">Update Vivienne</LocalAnchor>
    </div>
    <dl className={styles.groups}>
      <ProviderGroup title="On this PC" rows={snapshot?.local} loading={loading} />
      <ProviderGroup title="Online" rows={snapshot?.online} loading={loading} />
    </dl>
    <div role="status" className={styles.feedback}>
      {phase === "error" && (snapshot ? "Refresh failed. Showing the last result." : "Connection status is unavailable.")}
      {phase === "ready" && partial && "Some connection details are unavailable."}
      {loading && snapshot && "Refreshing connections…"}
      {phase === "ready" && !partial && <span className={styles.announcement}>AI connection status checked.</span>}
    </div>
    <div className={styles.statusActions}>
      {snapshot && <details className={styles.details}>
        <summary>Connection details</summary>
        {([["On this PC", snapshot.local], ["Online", snapshot.online]] as const).map(([title, rows]) =>
          rows && rows.length > 0 && <div key={title}><h3>{title}</h3>
            <ul>{rows.map((row, index) => <li key={row.name + index}>
              <strong>{row.name}</strong> · {labels[row.status]}{row.detail && <p>{row.detail}</p>}
            </li>)}</ul></div>)}
        <p>Checked <time dateTime={snapshot.checkedAt}>{timestamp.format(new Date(snapshot.checkedAt))} London time</time></p>
      </details>}
      <button type="button" className={styles.refresh} aria-disabled={loading} onClick={() => { if (!loading) return refresh(); }}>
        {phase === "error" || partial ? "Retry status check" : "Refresh status"}
      </button>
    </div>
  </section>;
}

function HomeConnections() {
  const [state, setState] = useState<ReadState>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    // Defer until after hydration. A discarded mount never starts a status read.
    const start = window.setTimeout(() => {
      readHomeConnections(controller.signal).then(snapshot => {
        if (active) setState({ phase: "ready", snapshot });
      }).catch(() => {
        if (active) setState(previous => ({ ...previous, phase: "error" }));
      }).finally(() => window.clearTimeout(timeout));
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(start);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);
  function refresh() {
    setState(previous => ({ ...previous, phase: "loading" }));
    setAttempt(n => n + 1);
  }
  return <ConnectionSummary state={state} refresh={refresh} />;
}

export function HomeWelcome({ children }: { children: ReactNode }) {
  return <header className={styles.welcome} data-codexforge-normal-product-hero="true">
    <div className={styles.start}>
      <h1 id="normal-product-home-title">Welcome to <span>Vivienne</span></h1>
      {children}
    </div>
    <HomeConnections />
  </header>;
}
