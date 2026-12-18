import { accountProviders, type AccountStatusRow } from "../social-accounts/account-status";

export const historyLimit = 500;
export const historyDays = 7;
export type Activity = { state: "missing" | "unavailable" } | {
  state: "read";
  permission: "recorded" | "none" | "unknown";
  completed: number;
  failed: number;
  pending: number;
  uncertain: number;
  blocked: number;
  anomalies: number;
  capped: boolean;
};
export type SecurityReport = {
  checkedAt: string;
  accounts: Record<AccountStatusRow["provider"], AccountStatusRow["state"]>;
  stop: "engaged" | "not-engaged" | "unknown";
  replies: Activity;
  guidance: Activity;
};

export const platformNames = { instagram: "Instagram", youtube: "YouTube", tiktok: "TikTok" };
export const channels = { replies: "ChatGPT replies and comparisons", guidance: "Brain consultations" };
const counters = ["completed", "failed", "pending", "uncertain", "blocked", "anomalies"] as const;
function validActivity(source: Activity) {
  if (source?.state === "missing" || source?.state === "unavailable") return true;
  return source?.state === "read" && typeof source.capped === "boolean" &&
    ["recorded", "none", "unknown"].includes(source.permission) &&
    counters.every(key => Number.isSafeInteger(source[key]) && source[key] >= 0) &&
    counters.reduce((sum, key) => sum + source[key], 0) <= historyLimit;
}

export function isSecurityReport(raw: unknown): raw is SecurityReport {
  const report = raw as SecurityReport;
  return typeof report?.checkedAt === "string" && Number.isFinite(Date.parse(report.checkedAt)) &&
    new Date(report.checkedAt).toISOString() === report.checkedAt &&
    ["engaged", "not-engaged", "unknown"].includes(report.stop) &&
    accountProviders.every(key => ["saved", "expired", "unverified", "not-saved"].includes(report.accounts?.[key])) &&
    validActivity(report.replies) && validActivity(report.guidance);
}

type ReviewItem = {
  title: string;
  reason: string;
  action: string;
  target: "accounts" | "sharing" | "safety";
  href: `#${keyof typeof channels | keyof typeof platformNames | "safety"}`;
  linkLabel: string;
};

// Mission Control uses this array's length. Count a distinct check once per
// affected source, not once per request. Missing evidence is reported separately.
export function reviewItems(report: SecurityReport): ReviewItem[] {
  const items: ReviewItem[] = [];
  for (const key of ["replies", "guidance"] as const) {
    const source = report[key];
    if (source.state !== "read") continue;
    const link = { target: "sharing", href: `#${key}`,
      linkLabel: key === "replies" ? "Review ChatGPT activity" : "Review Brain activity" } as const;
    if (source.anomalies) items.push({
      ...link, title: `${channels[key]}: ${source.anomalies} inconsistent ${source.anomalies === 1 ? "record" : "records"}`,
      reason: "A time or request status didn’t make sense. These records are excluded from the other totals.",
      action: "Compare the check time with your PC clock. Refresh the local checks before relying on these totals.",
    });
    if (source.uncertain) items.push({
      ...link, title: `${channels[key]}: ${source.uncertain} unresolved ${source.uncertain === 1 ? "request" : "requests"}`,
      reason: "A request may have reached the provider without a confirmed result, or has been pending for at least five minutes.",
      action: "Look for a reply in the original chat and refresh these counts before sending the same request again.",
    });
    if (source.failed >= 3) items.push({
      ...link, title: `${channels[key]}: ${source.failed} failed or limited attempts`,
      reason: "At least three attempts did not return a usable reply. This can happen when access expires or a provider limits requests.",
      action: "Compare failed and completed attempts. Check the daily allowance in Chat’s model and account settings before trying again.",
    });
  }
  for (const key of accountProviders) {
    if (report.accounts[key] !== "expired") continue;
    items.push({
      title: `${platformNames[key]} access has expired`,
      reason: "The saved access period has ended. This does not mean the account was removed or compromised.",
      action: "Check the saved status below. If you still need statistics, verify the account name in Social Media Manager’s Accounts tab.",
      target: "accounts", href: `#${key}`, linkLabel: `Check ${platformNames[key]} access`,
    });
  }
  if (report.stop === "engaged") items.push({
    title: "AI kill switch engaged",
    reason: "Protected AI runs are paused. This can be intentional or a precaution when the switch cannot be read safely.",
    action: "Leave the pause in place and check whether it was expected before starting another run.",
    target: "safety", href: "#safety", linkLabel: "Check the local pause status",
  });
  return items;
}

export function securitySummary(report: SecurityReport) {
  const items = reviewItems(report);
  const gaps: string[] = [];
  let pending = 0;
  const unknown = accountProviders.filter(key => report.accounts[key] === "unverified");
  if (unknown.length) gaps.push(`Saved access unavailable: ${unknown.map(key => platformNames[key]).join(", ")}.`);
  if (report.stop === "unknown") gaps.push("The AI kill switch could not be checked. Do not assume runs are allowed.");
  for (const key of ["replies", "guidance"] as const) {
    const source = report[key];
    if (source.state === "missing") gaps.push(`${channels[key]}: no saved history found on this PC.`);
    else if (source.state === "unavailable") gaps.push(`${channels[key]}: could not read local history.`);
    else if (source.state === "read") {
      pending += source.pending;
      if (source.capped) gaps.push(`${channels[key]}: only the latest ${historyLimit} records were checked.`);
      if (source.permission === "unknown") gaps.push(`${channels[key]}: saved consent could not be checked.`);
    }
  }
  const unavailable = unknown.length === accountProviders.length && report.stop === "unknown" &&
    report.replies.state !== "read" && report.guidance.state !== "read";
  const pendingText = pending ? `${pending} ${pending === 1 ? "request" : "requests"} still pending` : "";
  const heading = [
    items.length ? `${items.length} ${items.length === 1 ? "warning" : "warnings"} to review` : "",
    unavailable ? "Checks unavailable" : gaps.length ? "Partial checks" : "",
    pendingText,
  ].filter(Boolean).join(" · ") || "No warnings in the records checked";
  return { heading, items, gaps };
}
