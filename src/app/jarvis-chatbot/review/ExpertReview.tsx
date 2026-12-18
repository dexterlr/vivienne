"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { type FormEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import type { ChatGPTAccountProfileStatus, ChatGPTAccountsStatus } from "@/lib/codexforge/chatgpt/accounts.types";
import { chatGPTSignInFailureMessage } from "@/lib/codexforge/chatgpt/accounts.types";
import {
  clearExpertReviewSignInDraft,
  expertReviewHref,
  expertReviewSource,
  jarvisChatReturnHref,
  pendingWorkReviewSource,
  socialReviewSource,
  readSocialDesignRequest,
  storeExpertReviewSignInDraft,
  takeExpertReviewQuestion,
  takeExpertReviewSignInDraft,
} from "@/lib/codexforge/chatgpt/review-handoff";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell";
import {
  type AccountAction,
  type ReviewDraft,
  type ReviewModel,
  type ReviewReceipt,
  type ReviewSubmission,
  loadReviewAccounts,
  loadReviewModels,
  REVIEW_EVIDENCE_LIMIT,
  REVIEW_QUESTION_LIMIT,
  runAccountAction,
  submitReview,
} from "./review-api";
import { VerifiedLessonForm } from "./VerifiedLessonForm";
import styles from "./ExpertReview.module.css";

const ADD_ACCOUNT = ":new";

type ModelList =
  | { state: "idle" | "loading" }
  | { state: "ready"; models: ReviewModel[] }
  | { state: "error"; message: string };

export type SignInOutcome = "connected" | "cancelled" | "failed" | null;

function connectionLabel(profile: ChatGPTAccountProfileStatus) {
  if (profile.reauthorizationRequired) return "Sign-in needed";
  return profile.connected ? "Connected" : "Disconnected";
}

function canReview(status: ChatGPTAccountsStatus | null, profileId: string) {
  return status?.activeProfileId === profileId && status.profiles.some((entry) =>
    entry.profileId === profileId && entry.connected && !entry.reauthorizationRequired && entry.planUsageEnabled
  );
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message && !(error instanceof TypeError) ? error.message : fallback;
}

function sameSubmission(a: ReviewSubmission, b: ReviewSubmission) {
  return a.profileId === b.profileId && a.model === b.model && a.question === b.question && a.evidence === b.evidence;
}

export function ExpertReview({ signInOutcome, signInFailure, workSource, initialQuestion = "" }: {
  signInOutcome: SignInOutcome; signInFailure: string | null; workSource?: string; initialQuestion?: string;
}) {
  const [returnSource, setReturnSource] = useState<string | null>(null);
  const [production, setProduction] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<ChatGPTAccountsStatus | null>(null);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsReload, setAccountsReload] = useState(0);
  const [choice, setChoice] = useState("");
  const [accountAction, setAccountAction] = useState<AccountAction["action"] | null>(null);
  const [accountError, setAccountError] = useState("");
  const [accountNotice, setAccountNotice] = useState(
    signInOutcome === "connected" ? "Sign-in complete. Choose your account to continue."
      : signInOutcome === "cancelled" ? "Sign-in was cancelled."
      : signInOutcome === "failed" ? signInFailure ?? "Sign-in could not be completed. Choose an account to try again." : ""
  );
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [modelList, setModelList] = useState<ModelList>({ state: "idle" });
  const [modelId, setModelId] = useState("");
  const [draft, setDraft] = useState<ReviewDraft>(() => ({
    question: workSource && initialQuestion.length <= REVIEW_QUESTION_LIMIT ? initialQuestion : "", evidence: "",
  }));
  const [preview, setPreview] = useState<ReviewDraft | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [receipt, setReceipt] = useState<ReviewReceipt | null>(null);
  const [copyNotice, setCopyNotice] = useState("");
  const [manualCopy, setManualCopy] = useState("");
  const accountRequest = useRef<AbortController | null>(null);
  const modelsRequest = useRef<AbortController | null>(null);
  const reviewRequest = useRef<AbortController | null>(null);
  const lastAttempt = useRef<{ submission: ReviewSubmission; id: string } | null>(null);
  const previewHeading = useRef<HTMLHeadingElement | null>(null);
  const focusPreview = useRef(false);
  const receiptHeading = useRef<HTMLHeadingElement | null>(null);
  const sendButton = useRef<HTMLButtonElement | null>(null);
  const disconnectButton = useRef<HTMLButtonElement | null>(null);
  const cancelDisconnectButton = useRef<HTMLButtonElement | null>(null);
  const copySequence = useRef(0);
  const profile = accounts?.profiles.find((entry) => entry.profileId === choice);
  const selectedModel = modelList.state === "ready" ? modelList.models.find((entry) => entry.id === modelId) : undefined;
  const readyProfile = canReview(accounts, choice);
  const signingIn = accountAction === "begin";
  const accountBusy = accountAction !== null;
  const slotsAvailable = accounts ? accounts.profiles.length < accounts.maximumProfiles : false;
  const mayConnect = (!choice && accounts?.profiles.length === 0) ||
    (choice === ADD_ACCOUNT && slotsAvailable) ||
    (profile && (!profile.connected || profile.reauthorizationRequired));
  const validDraft = Boolean(draft.question.trim()) &&
    draft.question.length <= REVIEW_QUESTION_LIMIT && draft.evidence.length <= REVIEW_EVIDENCE_LIMIT;

  useEffect(() => {
    if (workSource && !signInOutcome) return;
    if (signInOutcome) {
      const destination = pendingWorkReviewSource();
      if (!workSource && destination) {
        const url = new URL("/work-assistant", window.location.origin);
        if (destination !== "new") url.searchParams.set("conversation", destination);
        url.searchParams.set("chatgpt", signInOutcome);
        const reason = new URLSearchParams(window.location.search).get("reason");
        if (reason && signInOutcome === "failed" && chatGPTSignInFailureMessage(reason)) url.searchParams.set("reason", reason);
        url.hash = "work-chatgpt-review";
        window.location.replace(url);
        return;
      }
      if (workSource && destination !== workSource) return;
    }
    const source = expertReviewSource(window.location.hash);
    const productionId = socialReviewSource(window.location.hash);
    setProduction(productionId);
    setReturnSource(source);
    if (signInOutcome) {
      const saved = takeExpertReviewSignInDraft();
      if (saved) {
        if (saved.production) {
          setProduction(saved.production);
          const url = new URL(window.location.href);
          url.hash = "production=" + saved.production;
          window.history.replaceState(window.history.state, "", url);
        }
        if (saved.source) {
          setReturnSource(saved.source);
          const url = new URL(window.location.href);
          url.hash = new URL(expertReviewHref(saved.source), url).hash;
          window.history.replaceState(window.history.state, "", url);
        }
        const restored = { question: saved.question, evidence: saved.evidence };
        setDraft(restored);
        if (saved.previewed) setPreview(restored);
      }
    } else if (productionId) {
      const design = readSocialDesignRequest(productionId);
      if (design) setDraft(design);
    } else if (window.location.hash.endsWith("&question")) {
      const question = takeExpertReviewQuestion(source);
      if (question) setDraft({ question, evidence: "" });
    }
  }, [signInOutcome, workSource]);

  function jumpWithinReview(event: MouseEvent<HTMLAnchorElement>) {
    if ((!returnSource && !production && !workSource) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = document.getElementById(event.currentTarget.hash.slice(1));
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadReviewAccounts(controller.signal)
      .then((status) => { if (!controller.signal.aborted) setAccounts(status); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setAccountError(errorMessage(error, "The review accounts could not be loaded."));
      })
      .finally(() => { if (!controller.signal.aborted) setAccountsLoading(false); });
    return () => controller.abort();
  }, [accountsReload]);

  useEffect(() => () => {
    accountRequest.current?.abort();
    modelsRequest.current?.abort();
    reviewRequest.current?.abort();
  }, []);

  useEffect(() => {
    if (preview && focusPreview.current) {
      focusPreview.current = false;
      previewHeading.current?.focus();
    }
  }, [preview]);

  useEffect(() => {
    if (receipt && (document.activeElement === sendButton.current || document.activeElement === document.body)) {
      receiptHeading.current?.focus();
    }
  }, [receipt]);

  useEffect(() => {
    if (confirmDisconnect) cancelDisconnectButton.current?.focus();
  }, [confirmDisconnect]);

  function resetReview() {
    reviewRequest.current?.abort();
    reviewRequest.current = null;
    setReviewing(false);
    setReceipt(null);
    setReviewError("");
  }

  function resetModels() {
    modelsRequest.current?.abort();
    modelsRequest.current = null;
    setModelId("");
    setModelList({ state: "idle" });
  }

  async function getModels(profileId: string) {
    modelsRequest.current?.abort();
    const controller = new AbortController();
    modelsRequest.current = controller;
    setModelList({ state: "loading" });
    try {
      const models = await loadReviewModels(profileId, controller.signal);
      if (!controller.signal.aborted) setModelList({ state: "ready", models });
    } catch (error) {
      if (!controller.signal.aborted) {
        setModelList({ state: "error", message: errorMessage(error, "Models could not be loaded for this account.") });
      }
    } finally {
      if (modelsRequest.current === controller) modelsRequest.current = null;
    }
  }

  async function changeAccount(action: AccountAction) {
    if (accountRequest.current) return;
    if (action.action === "begin") {
      const source = workSource ? { workSource } : production ? { production } : returnSource ? { source: returnSource } : {};
      if (draft.question || draft.evidence) {
        if (!storeExpertReviewSignInDraft({ ...draft, previewed: Boolean(preview && validDraft), ...source })) {
          setAccountError("This tab can’t keep your draft during sign-in. Your text is still here. Use Copy for AI Software Control in the preview.");
          if (!preview) setPreview({ ...draft });
          return;
        }
      } else {
        clearExpertReviewSignInDraft();
        if (returnSource || production || workSource) storeExpertReviewSignInDraft({ ...draft, previewed: false, ...source });
      }
    }
    const controller = new AbortController();
    accountRequest.current = controller;
    setAccountAction(action.action);
    setAccountError("");
    setAccountNotice("");
    let leavingForSignIn = false;
    try {
      const result = await runAccountAction(action, controller.signal);
      if (controller.signal.aborted) return;
      if (result.kind === "authorization") {
        window.location.assign(result.url);
        leavingForSignIn = true;
        return;
      }
      setAccounts(result.status);
      if (action.action === "disconnect") {
        if (!result.status.profiles.some((entry) => entry.profileId === action.profileId)) setChoice("");
        setAccountNotice(result.revocationConfirmed === false
          ? "Signed out locally. ChatGPT revocation could not be confirmed."
          : "Account disconnected.");
      } else if (action.action === "select" || action.action === "refresh") {
        if (canReview(result.status, action.profileId)) void getModels(action.profileId);
        if (action.action === "refresh") setAccountNotice("Connection status refreshed.");
      }
    } catch (error) {
      if (!controller.signal.aborted) setAccountError(errorMessage(error, "The account action could not be completed."));
    } finally {
      if (action.action === "begin" && !leavingForSignIn) clearExpertReviewSignInDraft();
      if (accountRequest.current === controller) {
        accountRequest.current = null;
        if (!controller.signal.aborted && !leavingForSignIn) setAccountAction(null);
      }
    }
  }

  function chooseAccount(profileId: string) {
    if (accountRequest.current) return;
    setChoice(profileId);
    setAccountError("");
    setAccountNotice("");
    setConfirmDisconnect(false);
    resetModels();
    resetReview();
    const selected = accounts?.profiles.find((entry) => entry.profileId === profileId);
    if (selected?.connected && !selected.reauthorizationRequired) {
      void changeAccount({ action: "select", profileId });
    }
  }

  function updateDraft(key: keyof ReviewDraft, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setPreview(null);
    setReceipt(null);
    setReviewError("");
    copySequence.current += 1;
    setManualCopy("");
    setCopyNotice("");
  }

  function preparePreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validDraft || signingIn || reviewRequest.current) return;
    focusPreview.current = true;
    setPreview({ ...draft });
  }

  async function copyForControl() {
    if (!preview) return;
    const sequence = ++copySequence.current;
    const text = ["Question", preview.question, "", "Evidence", preview.evidence].join("\n");
    setManualCopy("");
    setCopyNotice("");
    try {
      await navigator.clipboard.writeText(text);
      if (copySequence.current === sequence) setCopyNotice("Copied. Paste it into your existing AI Software Control chat.");
    } catch {
      if (copySequence.current === sequence) setManualCopy(text);
    }
  }

  let sendReason = "";
  if (reviewing) sendReason = "A review is in progress.";
  else if (accountBusy) sendReason = "The account action is in progress.";
  else if (!validDraft) sendReason = "Enter a question before sending.";
  else if (!profile) sendReason = "Choose a review account before sending.";
  else if (!profile.connected || profile.reauthorizationRequired) sendReason = "Sign in to this account before sending.";
  else if (!profile.planUsageEnabled) sendReason = "ChatGPT plan usage is unavailable for this account.";
  else if (!readyProfile) sendReason = "Select this account before sending.";
  else if (modelList.state === "loading") sendReason = "The models for this account are loading.";
  else if (!selectedModel) sendReason = "Choose an available review model before sending.";
  else if (receipt) sendReason = "Edit the question or evidence to prepare another review.";

  async function sendReview() {
    if (sendReason || !preview || !profile || !selectedModel || reviewRequest.current) return;
    const submission = { profileId: profile.profileId, model: selectedModel.id, ...preview };
    const controller = new AbortController();
    reviewRequest.current = controller;
    setReviewing(true);
    setReviewError("");
    try {
      const prior = lastAttempt.current;
      const requestId = prior && sameSubmission(prior.submission, submission) ? prior.id : crypto.randomUUID();
      lastAttempt.current = { submission, id: requestId };
      const result = await submitReview(submission, requestId, controller.signal);
      if (!controller.signal.aborted) setReceipt(result);
    } catch (error) {
      if (!controller.signal.aborted) setReviewError(errorMessage(error, "The review could not be completed. Try again or copy the preview."));
    } finally {
      if (reviewRequest.current === controller) {
        reviewRequest.current = null;
        if (!controller.signal.aborted) setReviewing(false);
      }
    }
  }

  const workspace = (
      <div className={styles.workspace}>
        {!workSource && <header className={styles.hero}>
          <Link className={styles.link} href={production ? "/social-studio?production=" + encodeURIComponent(production) : jarvisChatReturnHref(returnSource)} prefetch={false}>
            {production ? "Back to this production" : "Back to Vivienne Chat"}
          </Link>
          <h1>{production ? "Design with GPT" : "Expert review"}</h1>
          <p>Choose what to share with a connected ChatGPT account. Preview the question and evidence before sending.</p>
          <LocalAnchor className={styles.link} href="#review-question" onClick={jumpWithinReview}>Go to question</LocalAnchor>
        </header>}
        <div className={styles.columns}>
          <section className={styles.card} aria-labelledby="review-accounts-title">
            <h2 id="review-accounts-title" className={styles.focusTarget} tabIndex={-1}>Account and model</h2>
            <div className={styles.field}>
              <label htmlFor="review-account">Review account</label>
              <select id="review-account" value={choice} onChange={(event) => chooseAccount(event.target.value)}
                disabled={accountsLoading || accountBusy || !accounts} aria-describedby="review-account-status">
                <option value="">Choose an account</option>
                {accounts?.profiles.map((entry) => (
                  <option key={entry.profileId} value={entry.profileId}>
                    {entry.displayLabel}{entry.maskedEmail ? " · " + entry.maskedEmail : ""} · {connectionLabel(entry)}
                  </option>
                ))}
                {slotsAvailable && <option value={ADD_ACCOUNT}>Connect another account</option>}
              </select>
            </div>
            <p id="review-account-status" className={styles.status} role="status">
              {accountsLoading ? "Loading account connections…" : accounts?.profiles.length === 0
                ? "Connect a ChatGPT account to send reviews from Vivienne."
                : accounts
                ? accounts.profiles.length + " of " + accounts.maximumProfiles + " account profiles"
                : "Account connections unavailable"}
            </p>
            {profile && (
              <dl className={styles.facts} aria-label="Selected account status">
                <div><dt>Connection</dt><dd>{connectionLabel(profile)}</dd></div>
                <div><dt>Plan usage</dt><dd>{profile.planUsageEnabled ? "Enabled" : "Unavailable"}</dd></div>
              </dl>
            )}
            <div className={styles.row}>
              {mayConnect && <button type="button" className={styles.secondary} disabled={accountBusy}
                onClick={() => void changeAccount(profile ? { action: "begin", profileId: profile.profileId } : { action: "begin" })}>
                Continue with ChatGPT
              </button>}
              {profile?.connected && (
                <>
                  <button type="button" className={styles.secondary} disabled={accountBusy || reviewing} onClick={() => {
                    resetModels();
                    void changeAccount({ action: "refresh", profileId: profile.profileId });
                  }}>Refresh connection</button>
                  <button type="button" className={styles.secondary} ref={disconnectButton} disabled={accountBusy}
                    aria-expanded={confirmDisconnect} onClick={() => setConfirmDisconnect(!confirmDisconnect)}>Disconnect</button>
                </>
              )}
              {profile?.connected && !profile.reauthorizationRequired && !accountBusy &&
                (accounts?.activeProfileId !== choice || (profile.planUsageEnabled && modelList.state === "idle")) &&
                <button type="button" className={styles.secondary} onClick={() => void changeAccount({ action: "select", profileId: profile.profileId })}>
                  Use this account
                </button>}
            </div>
            {confirmDisconnect && profile?.connected && (
              <div className={styles.confirmation} role="group" aria-label="Confirm account disconnect">
                <p className={styles.help}>Disconnect {profile.displayLabel} from Vivienne on this device?</p>
                <div className={styles.row}>
                  <button className={styles.secondary} type="button" ref={cancelDisconnectButton} onClick={() => {
                    setConfirmDisconnect(false);
                    disconnectButton.current?.focus();
                  }}>Cancel</button>
                  <button className={styles.secondary} type="button" onClick={() => {
                    setConfirmDisconnect(false);
                    resetModels();
                    resetReview();
                    void changeAccount({ action: "disconnect", profileId: profile.profileId, confirm: true });
                  }}>Confirm disconnect</button>
                </div>
              </div>
            )}
            {accountBusy && <p className={styles.status} role="status">{signingIn ? "Opening ChatGPT sign-in…" : "Updating the account…"}</p>}
            {accountError && <p className={styles.error} role="alert">{accountError}</p>}
            {accountNotice && <p className={styles.status} role="status">{accountNotice}</p>}
            {!accounts && !accountsLoading && <button type="button" className={styles.secondary} onClick={() => {
              setAccountError("");
              setAccountsLoading(true);
              setAccountsReload((value) => value + 1);
            }}>Reload accounts</button>}
            <LocalAnchor className={styles.link} href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">
              Check usage and limits in ChatGPT
            </LocalAnchor>
            <div className={styles.field}>
              <label htmlFor="review-model">Review model</label>
              <select id="review-model" value={modelId} onChange={(event) => {
                setModelId(event.target.value);
                setReceipt(null);
                setReviewError("");
              }} disabled={accountBusy || reviewing || modelList.state !== "ready" || modelList.models.length === 0}
                aria-describedby="review-model-status">
                <option value="">Choose a model</option>
                {modelList.state === "ready" && modelList.models.map((entry) => (
                  <option value={entry.id} key={entry.id}>{entry.label}</option>
                ))}
              </select>
            </div>
            <p id="review-model-status" className={modelList.state === "error" ? styles.error : styles.help} role="status">
              {modelList.state === "loading" ? "Loading models for this account…"
                : modelList.state === "error" ? modelList.message
                : modelList.state === "ready" ? (modelList.models.length > 0 ? "Models available to this account." : "No review models are available for this account.")
                : "Choose a connected account to see its models."}
            </p>
            {modelList.state === "error" && readyProfile && (
              <button type="button" className={styles.secondary} onClick={() => void getModels(choice)}>Reload models</button>
            )}
          </section>

          <div className={styles.reviewColumn}>
            <form className={styles.card} aria-labelledby="review-question-title" onSubmit={preparePreview}>
              <h2 id="review-question-title">Prepare a review</h2>
              <p className={styles.help}>Enter the question and paste only the evidence the reviewer needs.</p>
              <div className={styles.field}>
                <label htmlFor="review-question">Question</label>
                <textarea id="review-question" rows={3} required maxLength={REVIEW_QUESTION_LIMIT} value={draft.question}
                  disabled={reviewing || signingIn} aria-describedby="review-question-count" onChange={(event) => updateDraft("question", event.target.value)} />
                <p id="review-question-count" className={styles.help}>{draft.question.length} / {REVIEW_QUESTION_LIMIT} characters</p>
              </div>
              <div className={styles.field}>
                <label htmlFor="review-evidence">Evidence</label>
                <textarea id="review-evidence" rows={5} maxLength={REVIEW_EVIDENCE_LIMIT} value={draft.evidence}
                  disabled={reviewing || signingIn} aria-describedby="review-evidence-count" onChange={(event) => updateDraft("evidence", event.target.value)} />
                <p id="review-evidence-count" className={styles.help}>{draft.evidence.length} / {REVIEW_EVIDENCE_LIMIT} characters · Optional</p>
              </div>
              <button type="submit" className={preview ? styles.secondary : styles.primary} disabled={!validDraft || reviewing || signingIn}>Preview review</button>
            </form>

            {preview && (
              <section className={styles.card} aria-labelledby="review-preview-title">
                <h2 id="review-preview-title" className={styles.focusTarget} ref={previewHeading} tabIndex={-1}>Review preview</h2>
                <dl className={styles.preview}>
                  <div><dt>Question</dt><dd><pre className={styles.verbatim}>{preview.question}</pre></dd></div>
                  <div><dt>Evidence</dt><dd><pre className={styles.verbatim}>{preview.evidence}</pre>
                    {!preview.evidence && <p className={styles.help}>No evidence entered.</p>}</dd></div>
                </dl>
                <dl className={styles.facts} aria-label="Destination for this review">
                  <div><dt>Account</dt><dd>{profile?.displayLabel ?? "Choose an account"}</dd></div>
                  <div><dt>Model</dt><dd>{selectedModel?.label ?? "Choose a model"}</dd></div>
                </dl>
                {sendReason && <p id="review-send-reason" className={styles.help}>{sendReason}</p>}
                {validDraft && !receipt && !accountBusy && !reviewing && (!readyProfile || !selectedModel) && (
                  <LocalAnchor className={styles.link} href="#review-accounts-title" onClick={jumpWithinReview}>Go to account and model</LocalAnchor>
                )}
                <div className={styles.row}>
                  <button type="button" ref={sendButton} className={styles.primary} disabled={Boolean(sendReason)}
                    aria-describedby={sendReason ? "review-send-reason" : undefined} onClick={() => void sendReview()}>
                    {reviewing ? "Sending review…" : "Send for review"}
                  </button>
                  <button type="button" className={styles.secondary} onClick={() => void copyForControl()}>Copy for AI Software Control</button>
                </div>
                {reviewError && <p className={styles.error} role="alert">{reviewError}</p>}
                {copyNotice && <p className={styles.status} role="status">{copyNotice}</p>}
                {manualCopy && <div className={styles.field}>
                  <label htmlFor="review-manual-copy">Copy this text into your existing AI Software Control chat</label>
                  <textarea id="review-manual-copy" readOnly value={manualCopy} rows={5} />
                </div>}
              </section>
            )}

            {receipt && profile && (
              <section className={styles.card} aria-labelledby="review-response-title">
                <h2 id="review-response-title" className={styles.focusTarget} ref={receiptHeading} tabIndex={-1}>Review response</h2>
                <p className={styles.help}>Check the review against your evidence before acting on it.</p>
                <div className={styles.verbatim}>{receipt.text}</div>
                <dl className={styles.facts} aria-label="Review details">
                  <div><dt>Model</dt><dd>{receipt.model}</dd></div>
                  {receipt.inputTokens !== null && <div><dt>Input tokens</dt><dd>{receipt.inputTokens}</dd></div>}
                  {receipt.outputTokens !== null && <div><dt>Output tokens</dt><dd>{receipt.outputTokens}</dd></div>}
                </dl>
                <VerifiedLessonForm key={profile.profileId + ":" + receipt.id} profileId={profile.profileId} reviewId={receipt.id} />
              </section>
            )}
          </div>
        </div>
      </div>
  );
  if (workSource) return workspace;
  return (
    <CodexForgeAppShell activePath="/jarvis" workspaceLabel="Expert review"
      workspaceDescription="Preview the text you choose to send to ChatGPT." focusMode showRightRail={false}>
      {workspace}
    </CodexForgeAppShell>
  );
}
