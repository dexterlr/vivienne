"use client";

import { useEffect, useId, useRef, useState } from "react";
import { isAccountDisplayName, isSocialAccountStatus, type AccountStatusRow, type SocialAccountStatus } from "./account-status";
import type { SocialMetric, SocialProviderId } from "./provider-types";
import styles from "@/app/social-studio/manage/Manager.module.css";

const endpoint = "/api/codexforge/social-accounts";
const names = { instagram: "Instagram professional", youtube: "YouTube", tiktok: "TikTok" } as const;
const labels = {
  "not-saved": "No account saved",
  saved: "Saved on this PC",
  expired: "Saved access expired",
  unverified: "Status not verified",
} satisfies Record<AccountStatusRow["state"], string>;
const explanations = {
  "not-saved": "No confirmed account is recorded on this PC.",
  saved: "A saved account alone doesn’t verify current access.",
  expired: "The expiry time on the saved permission has passed.",
  unverified: "There’s no readable local status for this platform. That doesn’t mean the account is disconnected.",
} satisfies Record<AccountStatusRow["state"], string>;
type Load = { phase: "checking" } | { phase: "error" } | { phase: "ready"; status: SocialAccountStatus };

const setupHelp = {
  instagram: "Use Business Login for a professional Instagram account.",
  youtube: "Use a Google web application with YouTube Data and Analytics enabled.",
  tiktok: "Use TikTok Desktop with Login Kit and Display API. Use localhost or 127.0.0.1 with an explicit port.",
};
const signIn = {
  instagram: "https://www.instagram.com/oauth/authorize",
  youtube: "https://accounts.google.com/o/oauth2/v2/auth",
  tiktok: "https://www.tiktok.com/v2/auth/authorize/",
};
const readScopes = {
  instagram: ["instagram_business_basic"],
  youtube: ["https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly"],
  tiktok: ["user.info.basic", "video.list"],
};
const metricKeys = {
  instagram: /^(followers_count|follows_count|media_count)$/u,
  youtube: /^(views|likes|comments|shares)$/u,
  tiktok: /^[1-9]\d{0,18}\.(views|likes|comments|shares)$/u,
};
type Setup = { configured: boolean; callbackUrl: string; blocker: string | null };
type Pending = { pendingId: string; displayName: string };
type Figures = { displayName: string; metrics: SocialMetric[]; received: string };
type Props = { returned?: SocialProviderId | null; draftOpen?: boolean; onFinishReturn?: () => void };

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

async function request(provider: SocialProviderId, step: "setup" | "connect" | "confirm" | "stats",
  signal: AbortSignal, body?: {pendingId?: string}): Promise<unknown> {
  const response = await fetch(endpoint + "/" + provider + "/" + step, {
    method: body ? "POST" : "GET", mode: "same-origin", credentials: "same-origin",
    redirect: "error", cache: "no-store", signal,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw Error();
  return response.json();
}

function parseSetup(data: unknown, provider: SocialProviderId): Setup {
  const callback = window.location.origin + endpoint + "/" + provider + "/callback";
  if (!fields(data, ["configured", "callbackUrl", "blocker"]) ||
    typeof data.configured !== "boolean" || data.callbackUrl !== callback ||
    !(data.blocker === null || isAccountDisplayName(data.blocker))) throw Error();
  return { configured: data.configured, callbackUrl: callback, blocker: data.blocker };
}

// Only the exact registered provider page may receive this browser. No URL from the page query is used.
function signInUrl(provider: SocialProviderId, callbackUrl: string, data: unknown) {
  if (!fields(data, ["url"]) || typeof data.url !== "string") throw Error();
  const url = new URL(data.url);
  const query = url.searchParams;
  const allowed = readScopes[provider];
  const scopes = (query.get("scope") ?? "").split(/[ ,]+/u);
  if (url.origin + url.pathname !== signIn[provider] || url.username || url.password || url.hash ||
    query.get("redirect_uri") !== callbackUrl || query.get("response_type") !== "code" ||
    !/^[a-zA-Z0-9_-]{43}$/u.test(query.get("state") ?? "") ||
    query.has("client_secret") || query.has("access_token") || query.has("refresh_token") ||
    [...query.keys()].some(key => query.getAll(key).length !== 1) ||
    scopes.length !== allowed.length || !allowed.every(scope => scopes.includes(scope))) throw Error();
  return url.href;
}

function parseFigures(data: unknown, account: AccountStatusRow): Figures {
  if (!fields(data, ["displayName","metrics"]) || !isAccountDisplayName(data.displayName) ||
    data.displayName !== account.displayName || !Array.isArray(data.metrics) || data.metrics.length > 80) throw Error();
  const seen = new Set<string>();
  const metrics = data.metrics.map((row: unknown) => {
    if (!fields(row, ["key","label","value"]) || !isAccountDisplayName(row.key) || !isAccountDisplayName(row.label) ||
      !metricKeys[account.provider].test(row.key) || seen.has(row.key) ||
      typeof row.value !== "number" || !Number.isSafeInteger(row.value) || row.value < 0) throw Error();
    seen.add(row.key);
    return { key: row.key, label: row.label, value: row.value };
  });
  return { displayName: data.displayName, metrics, received: new Date().toISOString() };
}

function AccountActions({ account, draftOpen, blocked }: { account: AccountStatusRow; draftOpen: boolean; blocked: boolean }) {
  const [setup,setSetup] = useState<Setup>();
  const [figures,setFigures] = useState<Figures>();
  const [busy,setBusy] = useState<"setup" | "connect" | "stats" | null>(null);
  const [error,setError] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const { provider } = account;
  const ready = setup?.configured && setup.blocker === null;
  const eligible = ready && account.state === "saved";
  async function run(step: "setup" | "connect" | "stats") {
    if (blocked || current.current || (step === "connect" && (!ready || draftOpen)) || (step === "stats" && !eligible)) return;
    const controller = new AbortController();
    current.current = controller;
    const timer = window.setTimeout(() => controller.abort(), step === "stats" ? 30_000 : 12_000);
    setBusy(step); setError(""); setFigures(undefined);
    if (step === "setup") setSetup(undefined);
    try {
      const data = await request(provider, step, controller.signal, step === "setup" ? undefined : {});
      controller.signal.throwIfAborted();
      if (step === "setup") setSetup(parseSetup(data, provider));
      if (step === "stats") setFigures(parseFigures(data, account));
      if (step === "connect" && setup) {
        window.location.assign(signInUrl(provider, setup.callbackUrl, data));
        return;
      }
    } catch {
      setError({
        setup: "Couldn’t verify the local setup. Check the configuration on this PC and try again.",
        connect: "Couldn’t open the authorized sign-in page. Check setup and try again.",
        stats: "Couldn’t verify stats for this account. Check local status and permissions, then try again.",
      }[step]);
    } finally { window.clearTimeout(timer); }
    current.current = null; setBusy(null);
  }
  return <div className={styles.group}>
    <div className={styles.actions}>
      <button className={styles.secondary} type="button" disabled={!!busy || blocked} onClick={() => void run("setup")}>
        {busy === "setup" ? "Checking setup…" : setup ? "Recheck setup" : "Check setup"}
      </button>
      {setup && <button type="button" className={styles.secondary} disabled={!!busy} onClick={() => {
        setError(""); setSetup(undefined); setFigures(undefined);
      }}>Close setup</button>}
    </div>
    {setup && <div className={styles.accountSetup}>
      <details open={!ready}><summary className={styles.disclosure}>Local callback address</summary>
        <p>{setupHelp[provider]} Register this exact address. Keep the same host and port throughout sign-in.</p>
        <code>{setup.callbackUrl}</code>
      </details>
      {!ready ? <p className={styles.notice} role="status">{setup.blocker || "Setup needed. Configure this application on the local server before connecting."}</p> :
        <>
          <p>{eligible ? "Read stats contacts " + names[provider] + " for this account only. It won’t change post results." :
            "Connect opens " + names[provider] + " in this tab for read-only access. Check the account name when you return."}</p>
          {draftOpen && <p className={styles.notice}>Save or cancel your open draft in Drafts / Queue before leaving to sign in.</p>}
          <div className={styles.actions}>
            {eligible && <button className={styles.primary} type="button" disabled={!!busy || blocked}
              onClick={() => void run("stats")}>{busy === "stats" ? "Reading stats…" : "Read stats"}</button>}
            <button className={eligible ? styles.secondary : styles.primary} type="button" disabled={!!busy || blocked || draftOpen}
              onClick={() => void run("connect")}>{busy === "connect" ? "Opening sign-in…" : "Connect " + names[provider]}</button>
          </div>
          {eligible && <p className={styles.muted}>Use Connect to sign in again in this tab or change the saved account.</p>}
        </>}
    </div>}
    {error && <p role="alert" className={styles.notice}>{error}</p>}
    {figures && <div className={styles.accountSetup}>
      <h4>{names[provider]} · <bdi>{figures.displayName}</bdi></h4>
      <p role="status" className={styles.muted}>Received <time dateTime={figures.received}>{new Date(figures.received).toLocaleString()}</time>.
        {figures.metrics.length ? " Only returned measurements are shown. Missing figures are unknown, not zero." : " No figures were returned. This doesn’t mean zero."}</p>
      {figures.metrics.length > 0 && <dl className={styles.accountFigures}>{figures.metrics.map(metric =>
        <div key={metric.key}><dt>{metric.label}</dt><dd>{metric.value.toLocaleString()}</dd></div>)}</dl>}
    </div>}
  </div>;
}

function ConfirmAccount({ provider, finish }: { provider: SocialProviderId; finish: (name?: string) => void }) {
  const [pending,setPending] = useState<Pending | null>();
  const [error,setError] = useState("");
  const [retry,setRetry] = useState(0);
  const [saving,setSaving] = useState(false);
  const saveRequest = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    async function lookup() {
      if (!active) return;
      try {
        const data = await request(provider, "confirm", controller.signal);
        if (!active) return;
        if (!fields(data, ["pending"])) throw Error();
        const candidate = data.pending;
        if (candidate === null) { setPending(null); return; }
        if (!fields(candidate, ["displayName","pendingId"]) || !isAccountDisplayName(candidate.displayName) ||
          typeof candidate.pendingId !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(candidate.pendingId)) throw Error();
        setPending({ pendingId: candidate.pendingId, displayName: candidate.displayName });
      } catch {
        if (active) setError("Couldn’t check the account from sign-in. Check again in the same browser.");
      } finally { window.clearTimeout(timer); }
    }
    queueMicrotask(lookup);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); saveRequest.current?.abort(); };
  }, [provider,retry]);
  async function confirm(identity: Pending) {
    if (saveRequest.current) return;
    const controller = new AbortController();
    saveRequest.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    setSaving(true);
    try {
      const result = await request(provider, "confirm", controller.signal, { pendingId: identity.pendingId });
      controller.signal.throwIfAborted();
      if (!fields(result, ["confirmed","displayName"]) || result.confirmed !== true || result.displayName !== identity.displayName) throw Error();
      finish(identity.displayName);
    } catch {
      setPending(undefined);
      setError("Couldn’t verify that confirmation. Check the pending account again and review local status.");
    } finally {
      window.clearTimeout(timer); saveRequest.current = null; setSaving(false);
    }
  }
  return <div className={styles.accountSetup}>
    <h3 tabIndex={-1} ref={title}>Confirm your {names[provider]} account</h3>
    {error ? <p role="alert">{error}</p> : pending === undefined ? <p role="status">Checking the sign-in return…</p> :
      pending === null ? <p role="status">No pending account was found. Sign-in may have expired or been cancelled. Check local status before starting again.</p> :
      <><strong><bdi>{pending.displayName}</bdi></strong>
        <p>Confirm only if this is the account you want to use for read-only analytics. This replaces any saved {names[provider]} account on this PC.</p></>}
    <div className={styles.actions}>
      {pending && <button type="button" disabled={saving} className={styles.primary} onClick={() => void confirm(pending)}>
        {saving ? "Confirming…" : "Confirm " + names[provider] + " account"}</button>}
      {error && <button type="button" className={styles.secondary} onClick={() => {setError(""); setRetry(n => n+1);}}>Check pending account</button>}
      <button type="button" disabled={saving} className={styles.secondary} onClick={() => finish()}>{pending ? "Not my account" : "Dismiss"}</button>
    </div>
  </div>;
}

export function SocialAccountsPanel({ returned, draftOpen = false, onFinishReturn }: Props) {
  const title = useId();
  const [attempt, setAttempt] = useState(0);
  const [notice,setNotice] = useState("");
  const [finished,setFinished] = useState<SocialProviderId>();
  const returning = returned && returned !== finished ? returned : null;
  const [load, setLoad] = useState<Load>({ phase: "checking" });
  function refresh() { setLoad({phase:"checking"}); setAttempt(n => n+1); }
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    let active = true;
    async function read() {
      try {
        const response = await fetch(endpoint, { method: "GET", mode: "same-origin", credentials: "omit",
          redirect: "error", cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const status: unknown = await response.json();
        if (!isSocialAccountStatus(status)) throw new Error();
        if (active) setLoad({ phase: "ready", status });
      } catch {
        if (active) setLoad({ phase: "error" });
      } finally { window.clearTimeout(timer); }
    }
    void read();
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [attempt]);

  return <section className={styles.panel} aria-labelledby={title}>
    <header className={styles.group}><h2 id={title}>Accounts</h2>
      <p>Prepare drafts without signing in. Check setup for a platform to connect or read its stats. This panel never posts for you.</p>
    </header>
    {returning && <ConfirmAccount key={returning} provider={returning} finish={name => {
      setFinished(returning);
      setNotice(name ? names[returning] + " account confirmed: " + name + ". No stats were requested." : "Sign-in review closed without confirming an account.");
      if (name) refresh();
      onFinishReturn?.();
    }}/>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    <div className={styles.actions}>
      <button className={styles.secondary} type="button" disabled={load.phase === "checking"} onClick={refresh}>
        {load.phase === "error" ? "Try again" : "Check local status"}</button>
    </div>
    <div role="status" className={styles.muted}>
      {load.phase === "checking" && "Checking saved accounts…"}
      {load.phase === "ready" && <>Local status check at <time dateTime={load.status.checkedAt}>
        {new Date(load.status.checkedAt).toLocaleString()}</time>. No platform was contacted.</>}
    </div>
    {load.phase === "error" && <p role="alert" className={styles.notice}>
      Couldn’t read local account status. Open Social Media Manager on this PC and try again. No account was changed.
    </p>}
    {load.phase === "ready" && <ul className={styles.list}>{load.status.accounts.map(account =>
      <li key={account.provider} className={styles.item}>
        <h3>{names[account.provider]}</h3><span className={styles.badge}>{labels[account.state]}</span>
        {account.displayName !== null && <bdi dir="auto">{account.displayName}</bdi>}
        <p className={styles.muted}>{explanations[account.state]}</p>
        <AccountActions account={account} draftOpen={draftOpen} blocked={!!returning} />
      </li>)}</ul>}
    <p className={styles.muted}>Account labels on drafts don’t connect a platform. Keep passwords and keys out of the manager.</p>
  </section>;
}
