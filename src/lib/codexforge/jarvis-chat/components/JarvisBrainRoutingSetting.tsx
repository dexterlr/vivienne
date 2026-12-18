"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useId, useState } from "react";
import { MAX_TEACHER_DAILY_LIMIT, MIN_TEACHER_DAILY_LIMIT, type BrainTeacherProvider } from "../../chatgpt/brain-teacher-policy";
import { EXPERT_REVIEW_PATH } from "../../chatgpt/review-handoff";
import type { useJarvisBrainRouting } from "./useJarvisBrainRouting";
import styles from "./JarvisBrainRoutingSetting.module.css";

export type JarvisBrainRoutingMode = "loading" | "unavailable" | "local-only" | "automatic";

type JarvisBrainRoutingSettingProps = Readonly<{
  reviewHref?: string;
  onOpenReview?: () => void;
  provider?: BrainTeacherProvider;
  registrationId?: string | null;
  claudeModel?: string | null;
  onSelectProvider?: (value: BrainTeacherProvider) => void;
  accountLabel: string | null;
  accountDetailsUnavailable?: boolean;
  mode: JarvisBrainRoutingMode;
  available?: boolean;
  allowance?: string | null;
  dailyLimit?: number;
  saving: boolean;
  error: string | null;
  onChange: (allow: boolean) => void;
  onDailyLimitChange?: (limit: number) => void;
  onRetry?: () => void;
}>;

const MODE_LABELS: Readonly<Record<JarvisBrainRoutingMode, string>> = {
  loading: "Loading setting…",
  unavailable: "Setting unavailable",
  "local-only": "Local only",
  automatic: "Automatic routing on",
};

const DAILY_LIMITS = Array.from(
  { length: MAX_TEACHER_DAILY_LIMIT - MIN_TEACHER_DAILY_LIMIT + 1 },
  (_, offset) => MIN_TEACHER_DAILY_LIMIT + offset,
);

export function PlanReplySetting({ enabled, available, loading, saving, allowance, dailyLimit, error, onChange, onReload }: {
  enabled: boolean; available: boolean; loading: boolean; saving: boolean; allowance: string | null;
  dailyLimit?: number; error: string | null; onChange: (enabled: boolean, dailyLimit?: number) => void; onReload: () => void;
}) {
  const description = useId();
  return <section className={styles.setting} aria-label="ChatGPT replies">
    <label className={styles.toggle}>
      <input type="checkbox" checked={enabled} aria-describedby={description}
        disabled={saving || loading || (!available && !enabled)} onChange={event => onChange(event.currentTarget.checked)} />
      Use ChatGPT for replies
    </label>
    <p className={styles.note} id={description}>Vivienne checks project memory first. When it needs GPT,
      it sends your question and relevant chat context to your selected account. Sol handles everyday questions.
      Astra handles harder reasoning. Start with “New topic:” to leave older messages out of the GPT request.
      Choose “Keep this message local” for a private turn.</p>
    {enabled && allowance && <p className={styles.note}>{allowance}</p>}
    {enabled && <Link className={styles.link} prefetch={false} href="/model-checks#routing-preview">Preview model choice without sending a message</Link>}
    {available && enabled && dailyLimit !== undefined && <DailyAllowance currentLimit={dailyLimit} disabled={saving || loading}
      label="Daily ChatGPT reply limit" onSave={limit => onChange(true, limit)} />}
    {!available && !loading && !error && <Link className={styles.link} prefetch={false} href={EXPERT_REVIEW_PATH}>Connect a ChatGPT account</Link>}
    {error && <div><p role="alert" className={styles.error}>{error}</p>
      <button type="button" className={styles.retry} disabled={saving || loading} onClick={onReload}>Reload ChatGPT settings</button></div>}
  </section>;
}

function DailyAllowance({
  currentLimit, disabled, label, onSave,
}: { currentLimit: number; disabled: boolean; label: string; onSave: (limit: number) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<{ baseline: number; limit: number } | null>(null);
  const limit = draft?.baseline === currentLimit ? draft.limit : currentLimit;
  const saveDisabled = disabled || currentLimit === limit;

  return (
    <div className={styles.allowance}>
      <div className={styles.limitField}>
        <label htmlFor={id}>{label}</label>
        <select id={id} value={limit} disabled={disabled}
          onChange={(event) => setDraft({ baseline: currentLimit, limit: Number(event.target.value) })}>
          {DAILY_LIMITS.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <button
        className={styles.retry}
        type="button"
        aria-disabled={saveDisabled || undefined}
        onClick={() => { if (!saveDisabled) onSave(limit); }}
      >
        Save daily allowance
      </button>
    </div>
  );
}

export function JarvisBrainRoutingSetting({
  reviewHref = EXPERT_REVIEW_PATH, onOpenReview,
  provider = "chatgpt", registrationId, claudeModel, onSelectProvider,
  accountLabel, accountDetailsUnavailable = false, mode, available = true, allowance, dailyLimit, saving, error, onChange, onDailyLimitChange, onRetry,
}: JarvisBrainRoutingSettingProps) {
  const id = useId();
  const stateId = `${id}-state`;
  const scopeId = `${id}-scope`;
  const accountId = `${id}-account`;
  const allowanceId = `${id}-allowance`;
  const isClaude = provider === "anthropic";
  const teacher = isClaude ? "Claude" : "ChatGPT";
  const connected = isClaude ? available : Boolean(accountLabel);
  const disconnected = mode === "local-only" && !connected && !accountDetailsUnavailable;
  const needsAccountAccess = connected && !available && (mode === "local-only" || mode === "automatic");
  const visibleMode = needsAccountAccess ? "local-only" : mode;
  const disabled = !connected || !available || mode === "loading" || mode === "unavailable";
  const checked = available && mode === "automatic";
  const canRetry = !saving && (isClaude || mode === "unavailable" || error !== null) && onRetry !== undefined;
  const showAccountLink = !isClaude && (disconnected || needsAccountAccess);
  const description = [stateId, scopeId, isClaude || connected || disconnected || accountDetailsUnavailable ? accountId : null, allowance ? allowanceId : null]
    .filter(Boolean).join(" ");

  return (
    <section className={styles.setting} aria-label="Brain routing">
      {onSelectProvider && <div className={styles.provider}>
        <div className={styles.limitField}>
          <label htmlFor={`${id}-provider`}>Teacher provider</label>
          <select id={`${id}-provider`} value={provider} disabled={saving || mode === "loading" || mode === "unavailable"}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "chatgpt" || value === "anthropic") onSelectProvider(value);
            }}>
            <option value="chatgpt">ChatGPT plan</option>
            <option value="anthropic">Claude API</option>
          </select>
        </div>
        <p className={styles.note}>Changing providers turns off teacher calls until you enable them below.</p>
      </div>}
      <div className={styles.header}>
        <label className={styles.toggle}>
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            aria-disabled={saving || undefined}
            aria-describedby={description}
            onChange={(event) => {
              if (!saving) onChange(event.currentTarget.checked);
            }}
          />
          <span>Allow Brain to ask {teacher}</span>
        </label>
        <p className={styles.state} id={stateId} role="status" data-mode={visibleMode}>
          {saving ? "Saving setting…" : MODE_LABELS[visibleMode]}
        </p>
      </div>
      {isClaude ? (
        <div className={styles.claudeSetup} id={accountId}>
          <p className={styles.note}>{available
            ? <>Server API key detected. {claudeModel && <>Selected model · <strong>{claudeModel}</strong>. </>}Anthropic bills API calls separately from Claude chat.</>
            : <>Claude needs a developer API key. Set <code>ANTHROPIC_API_KEY</code> in the Vivienne server’s environment and restart Vivienne with that setting. Claude API usage is billed separately from Claude chat.</>}</p>
          <LocalAnchor className={styles.link} href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">Open Claude Console API keys</LocalAnchor>
        </div>
      ) : accountLabel || accountDetailsUnavailable ? (
        <p className={styles.note} id={accountId}>Active ChatGPT account · <strong>{accountLabel ?? "Details unavailable"}</strong></p>
      ) : disconnected ? (
        <p className={styles.note} id={accountId}>Connect a ChatGPT account, then choose whether Brain can ask it for help.</p>
      ) : null}
      {needsAccountAccess ? <p className={styles.note}>Check this account’s connection and plan access to use automatic routing.</p> : null}
      {allowance ? <p className={styles.note} id={allowanceId}>{onSelectProvider ? "Shared teacher allowance" : "ChatGPT allowance"} · <strong>{allowance}</strong></p> : null}
      {dailyLimit !== undefined && onDailyLimitChange && connected && available && mode !== "unavailable" ? (
        <DailyAllowance key={registrationId ?? accountLabel} currentLimit={dailyLimit} disabled={disabled || saving}
          label={onSelectProvider ? "Daily teacher limit" : "Daily ChatGPT limit"} onSave={onDailyLimitChange} />
      ) : null}
      <p className={styles.note} id={scopeId}>
        Teacher assistance sends {teacher} a short description of a task. Your question text, chat history and files
        stay local during a teacher consultation.
      </p>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {showAccountLink || canRetry ? (
        <div className={styles.actions}>
          {showAccountLink ? <Link href={reviewHref} onNavigate={onOpenReview} className={styles.link} prefetch={false}>Manage ChatGPT accounts</Link> : null}
          {canRetry ? (
            <button className={styles.retry} type="button" onClick={onRetry}>Reload routing setting</button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

type RoutingState = ReturnType<typeof useJarvisBrainRouting>;

export function ChatRoutingSettings({ routing, reviewHref, openReviewAccounts }: {
  routing: RoutingState; reviewHref?: string; openReviewAccounts?: () => void;
}) {
  const brainPolicy = routing.policy;
  return <>
    <PlanReplySetting
      key={routing.plan?.profileId ?? "no-plan-account"}
      enabled={Boolean(routing.plan?.enabled)} available={Boolean(routing.plan?.available)} loading={routing.loading} saving={routing.saving}
      error={routing.planError} onReload={routing.reload} onChange={(allow, limit) => void routing.updatePlan(allow, limit)}
      dailyLimit={routing.plan?.dailyLimit}
      allowance={routing.plan ? `${routing.plan.remainingToday} of ${routing.plan.dailyLimit} plan requests left today. Resets at midnight UTC.` : null}
    />
    <JarvisBrainRoutingSetting
      reviewHref={reviewHref}
      onOpenReview={openReviewAccounts}
      registrationId={brainPolicy?.profileId}
      provider={brainPolicy?.teacherProvider}
      claudeModel={brainPolicy?.providers.anthropic.model}
      onSelectProvider={brainPolicy?.canSelectProvider
        ? (provider) => void routing.update(false, undefined, provider) : undefined}
      accountLabel={routing.accountLabel}
      accountDetailsUnavailable={Boolean(brainPolicy?.teacherProvider === "chatgpt" && brainPolicy.profileId && !routing.accountLabel)}
      available={brainPolicy?.available ?? false}
      mode={routing.loading ? "loading" : !brainPolicy ? "unavailable" :
        brainPolicy.available && brainPolicy.enabled ? "automatic" : "local-only"}
      allowance={brainPolicy?.available
        ? `${brainPolicy.remainingToday} of ${brainPolicy.dailyLimit} consultations left today. ${
          brainPolicy.enabled && brainPolicy.remainingToday === 0 ? "Replies stay local until the midnight UTC reset." : "Resets at midnight UTC."
        }`
        : null}
      dailyLimit={brainPolicy?.available ? brainPolicy.dailyLimit : undefined}
      saving={routing.saving}
      error={routing.error}
      onChange={(allow) => void routing.update(allow)}
      onDailyLimitChange={brainPolicy ? (limit) => void routing.update(brainPolicy.enabled, limit) : undefined}
      onRetry={routing.reload}
    />
  </>;
}
