"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "@/LocalLink";
import { accountProviders } from "@/lib/codexforge/social-accounts/account-status";
import {
  channels, historyDays, historyLimit, isSecurityReport, platformNames, reviewItems, securitySummary,
  type Activity, type SecurityReport,
} from "@/lib/codexforge/security-centre/report";
import s from "./security.module.css";

const accountLabels = { saved: "Saved locally", expired: "Expired", "not-saved": "Not saved", unverified: "Check unavailable" };
const permissions = {
  instagram: "Profile and audience counts",
  youtube: "Channel and read-only analytics",
  tiktok: "Profile and public video statistics",
};
const destinations = {
  accounts: { href: "/social-studio/manage", label: "Open Social Media Manager" },
  sharing: { href: "/jarvis", label: "Review model and account settings in Chat" },
  safety: { href: "/jarvis-safety", label: "Review safety controls" },
};
function Remedy({ target }: { target: keyof typeof destinations }) {
  const { href, label } = destinations[target];
  return <Link prefetch={false} href={href}>{label}</Link>;
}

function BackToWarnings() {
  return <LocalAnchor className={s.back} href="#warnings">Back to warnings</LocalAnchor>;
}

function ActivityRow({ source, channel, hasWarning }: {
  source: Activity; channel: keyof typeof channels; hasWarning: boolean;
}) {
  return <article className={s.row} id={channel} tabIndex={-1}>
    <div className={s.line}>
      <h3 className={s.activityTitle}>{channels[channel]}</h3>
      {hasWarning && <BackToWarnings />}
    </div>
    <p>{channel === "replies"
      ? "For replies, ChatGPT can receive your question and selected recent chat context. Comparisons use test prompts."
      : "Brain can send a short task description to ChatGPT or Claude. These records don’t identify which provider received it."}</p>
    {source.state === "read" ? <>
      <dl className={s.numbers}>
        <div><dt>Completed</dt><dd>{source.completed}</dd></div>
        <div><dt>Failed or limited</dt><dd>{source.failed}</dd></div>
        <div><dt>Unresolved</dt><dd>{source.uncertain}</dd></div>
        <div><dt>Pending</dt><dd>{source.pending}</dd></div>
        {channel === "replies" && <div><dt>Blocked</dt><dd>{source.blocked}</dd></div>}
        {source.anomalies > 0 && <div><dt>Inconsistent</dt><dd>{source.anomalies}</dd></div>}
      </dl>
      <p className={s.note}>{source.permission === "recorded" ? "An opt-in is on file. It may belong to a previous account."
        : source.permission === "none" ? "No enabled opt-in found in these settings." : "Saved consent could not be checked."}</p>
      {source.capped && <p className={s.caution}>Only the latest {historyLimit} records were checked. Totals may be incomplete.</p>}
    </> : <p className={s.note}>{source.state === "missing" ? "No local history or saved consent record found."
      : "History unavailable. Refresh after any active requests have finished."}</p>}
  </article>;
}

function Warnings({ report }: { report: SecurityReport | "error" | null }) {
  const summary = report && report !== "error" ? securitySummary(report) : null;
  // Multiple warnings can open the same check. Keep the actual link, not the check ID.
  const opener = useRef<{ link: HTMLAnchorElement; scrollY: number } | null>(null);
  useEffect(() => {
    function restoreWarning(event: HashChangeEvent) {
      const origin = opener.current;
      if (!origin || event.newURL === origin.link.href) return;
      opener.current = null;
      const { link, scrollY } = origin;
      if (event.oldURL !== link.href || window.location.hash !== "#warnings" || !link.isConnected) return;
      link.focus({ preventScroll: true });
      window.scrollTo({ top: scrollY, behavior: "instant" });
      // A resize or a partly visible row may still require a small adjustment.
      link.closest("li")?.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
    window.addEventListener("hashchange", restoreWarning);
    return () => {
      opener.current = null;
      window.removeEventListener("hashchange", restoreWarning);
    };
  }, [report]);

  return <section className={s.summary} id="warnings" tabIndex={-1} aria-labelledby="review-heading">
    <div role="status" aria-atomic="true">
      <h2 id="review-heading">{summary?.heading ?? (report === "error" ? "Checks unavailable" : "Checking local records…")}</h2>
      {report === "error" ? <p>Couldn’t check local records. Open Vivienne on this PC and try again.</p>
        : report && <p>Checked <time dateTime={report.checkedAt}>{new Date(report.checkedAt).toLocaleString()}</time> · This PC only</p>}
    </div>
    {summary && <>
      {summary.items.length > 0 && <ul className={s.alerts} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        if (event.target instanceof HTMLAnchorElement) opener.current = { link: event.target, scrollY: window.scrollY };
      }}>{summary.items.map(item =>
        <li key={item.title}>
          <div>
            <h3>{item.title}</h3>
            <p>{item.reason}</p>
            <p><strong>Next check:</strong> {item.action}</p>
          </div>
          <LocalAnchor href={item.href}>{item.linkLabel}</LocalAnchor>
        </li>)}</ul>}
      {summary.gaps.length > 0 && <div className={s.gaps}>
        <h3>What couldn’t be verified</h3>
        <ul>{summary.gaps.map(gap => <li key={gap}>{gap}</li>)}</ul>
        <p>These are gaps, not clear checks or additional warnings. Refresh after any active requests finish.</p>
      </div>}
      <details><summary>How warnings are counted</summary>
        <p>Each expired platform and the engaged kill switch count once. Each activity list can add one warning for inconsistent records,
          one for unresolved requests and one for three or more failed or limited attempts in {historyDays} days.
          A pending request becomes unresolved after five minutes. A warning does not prove misuse.</p>
      </details>
    </>}
  </section>;
}

function Snapshot({ report }: { report: SecurityReport }) {
  const targets = new Set(reviewItems(report).map(item => item.href));
  return <>
    <div className={s.columns}>
      <section className={s.card} aria-labelledby="sharing-heading">
        <h2 id="sharing-heading" tabIndex={-1}>External AI activity</h2>
        <p>Last {historyDays} days across local profiles. Completed requests have a recorded reply.
          Blocked requests stopped locally. Other outcomes don’t prove what reached a provider.</p>
        <ActivityRow source={report.replies} channel="replies" hasWarning={targets.has("#replies")} />
        <ActivityRow source={report.guidance} channel="guidance" hasWarning={targets.has("#guidance")} />
        <Remedy target="sharing" />
      </section>
      <section className={s.card} aria-labelledby="accounts-heading">
        <h2 id="accounts-heading" tabIndex={-1}>Accounts and permissions</h2>
        <p>Social connections request read-only access for statistics. Saved status does not verify current access or exact permissions.
          Choose the Accounts tab in Social Media Manager to review a connection.</p>
        <ul className={s.accounts}>{accountProviders.map(key =>
          <li className={s.row} id={key} tabIndex={-1} key={key}>
            <div className={s.line}>
              <h3>{platformNames[key]}</h3>
              <span className={s.badge}>{accountLabels[report.accounts[key]]}</span>
              {targets.has(`#${key}`) && <BackToWarnings />}
            </div>
            <p>{permissions[key]}</p>
          </li>)}</ul>
        <Remedy target="accounts" />
        <div className={s.row}><h3>AI and email sign-ins</h3>
          <p>AI consent records aren’t proof of a live sign-in. This page doesn’t inspect credentials or mailbox sessions.</p>
          <Link href="/jarvis-chatbot/review" prefetch={false}>Review ChatGPT accounts</Link>
          <p>To review or disconnect read-only mail access, use Email accounts in Work Assistant.
            Opening that workspace can load connected inboxes.</p>
        </div>
      </section>
    </div>
    <section id="safety" className={s.card} tabIndex={-1} aria-labelledby="safety-heading">
      <div className={s.line}>
        <h2 id="safety-heading">AI kill switch</h2>
        <span className={s.badge}>{report.stop === "not-engaged" ? "Not engaged" : report.stop === "engaged" ? "Engaged" : "Check unavailable"}</span>
        {targets.has("#safety") && <BackToWarnings />}
      </div>
      <p>{report.stop === "engaged" ? "Protected runs are paused. If the pause is unexpected, check with the person managing this PC. No change is needed here."
        : report.stop === "unknown" ? "Refresh checks before relying on this status. If it stays unavailable, leave protected runs on hold."
          : "The switch isn’t blocking protected runs. This does not grant permission to start a run."}</p>
      <div className={s.line}><Remedy target="safety" /></div>
    </section>
    <footer><p>This is a local snapshot, not a network monitor. It excludes manual reviews, mail, social requests and other apps’ traffic.</p></footer>
  </>;
}

export function SecurityCentre() {
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState<SecurityReport | "error" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/api/codexforge/security-centre", { signal, mode: "same-origin", credentials: "omit", cache: "no-store", redirect: "error" })
      .then(async response => {
        if (!response.ok) throw Error();
        const data: unknown = await response.json();
        if (!isSecurityReport(data)) throw Error();
        if (!signal.aborted) setReport(data);
      }).catch(() => { if (!signal.aborted) setReport("error"); });
    return () => controller.abort();
  }, [refresh]);

  useLayoutEffect(() => {
    // The initial fragment jump can happen while the loading page is too short to scroll.
    if (!report || report === "error" || refresh !== 0 || window.location.hash !== "#warnings") return;
    if (window.matchMedia("(max-width: 859px)").matches) {
      document.getElementById("warnings")?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [report, refresh]);

  return <div className={s.page}>
    <header className={s.line}>
      <div><p className={s.eyebrow}>Vivienne · Read only</p>
        <h1>Security Centre</h1>
        <p>Check saved access and external AI activity without contacting any provider.</p>
      </div>
      <button type="button" disabled={report === null} onClick={() => {
        setReport(null); setRefresh(value => value + 1);
      }}>{report === null ? "Checking…" : report === "error" ? "Try again" : "Refresh checks"}</button>
    </header>
    <Warnings report={report} />
    {report && report !== "error" && <Snapshot report={report} />}
  </div>;
}
