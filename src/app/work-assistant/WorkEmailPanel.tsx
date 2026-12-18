"use client";

import { LocalAnchor } from "@/LocalLink";
import { useCallback, useEffect, useId, useRef, useState, type Ref } from "react";
import {
  gmailSearchPhrase, gmailSearchTextLimit, type GmailInboxSearch, type GmailMessageSource, type WorkEmailInboxPage,
  type WorkEmailMailbox, type WorkEmailMessage, type WorkEmailProvider, type WorkEmailStatus, type WorkEmailSummary,
} from "@/lib/codexforge/work-email/work-email-types";
import { EMAIL_QUESTION_MAX_CHARACTERS, prepareEmailDraft, type EmailText } from "./work-email-draft";
import styles from "./WorkEmailPanel.module.css";

export type WorkEmailView = "open" | "connected" | "failed" | "cancelled";
type Composer = { hasDraft: boolean; unavailable: boolean; onPrepare: (text: string, source?: GmailMessageSource) => void };
type AccountList = { providers: WorkEmailStatus[]; mailboxes?: WorkEmailMailbox[]; callbackUrl: string };
const api = "/api/codexforge/work-email";
const providerNames = { gmail: "Gmail", hotmail: "Hotmail / Outlook", aol: "AOL Mail" } as const;
const providers: WorkEmailProvider[] = ["gmail", "hotmail", "aol"];
const settings = {
  gmail: {
    vars: ["CODEXFORGE_GMAIL_CLIENT_ID", "CODEXFORGE_GMAIL_CLIENT_SECRET"],
    access: "In Google Cloud, enable the Gmail API and create a Web application OAuth client. Add the callback URL below and request gmail.readonly and openid. In testing mode, add your Gmail address under Audience → Test users.",
    link: "https://developers.google.com/workspace/gmail/api/auth/web-server", linkText: "Google’s Gmail setup guide",
  },
  hotmail: {
    vars: ["CODEXFORGE_HOTMAIL_CLIENT_ID"],
    access: "In Microsoft Entra, register an app that supports personal Microsoft accounts. Choose Mobile and desktop applications and add delegated Mail.Read, openid and email permissions. Register the callback URL below. For a Web registration, also set CODEXFORGE_HOTMAIL_CLIENT_SECRET.",
    link: "https://learn.microsoft.com/en-us/graph/auth-register-app-v2", linkText: "Microsoft’s app registration guide",
  },
  aol: {
    vars: ["CODEXFORGE_AOL_CLIENT_ID", "CODEXFORGE_AOL_CLIENT_SECRET"],
    access: "Use Yahoo’s developer access form to request read-only AOL Mail access. Once approved, register the callback URL below for your app.",
    link: "https://senders.yahooinc.com/developer/developer-access/", linkText: "Request AOL Mail developer access",
  },
};
const returnMessages = {
  connected: "Sign-in complete. You can close this tab and return to your original chat.",
  failed: "Sign-in couldn’t be completed. Return to your original tab to try again.",
  cancelled: "Sign-in was cancelled. You can return to your original chat.",
};

async function mailRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  if (!response.ok) {
    const reply = await response.json().catch(() => null);
    throw new Error(typeof reply?.error === "string" ? reply.error : "Email couldn’t load. Try again.");
  }
  return response.json();
}

function mailAction<T>(payload: Record<string, string | null>): Promise<T> {
  return mailRequest<T>(api, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function useMailResource<T>(path: string, retainWhileRefreshing = false) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ path: string; revision: number; data?: T; error?: string }>();
  useEffect(() => {
    const request = new AbortController();
    queueMicrotask(() => {
      if (request.signal.aborted) return;
      mailRequest<T>(path, { signal: request.signal }).then((data) => {
        if (!request.signal.aborted) setResult({ path, revision, data });
      }).catch((error: Error) => {
        if (!request.signal.aborted) setResult({ path, revision, error: error.message });
      });
    });
    return () => request.abort();
  }, [path, revision]);
  const current = result?.path === path && (result.revision === revision || retainWhileRefreshing) ? result : undefined;
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  return { data: current?.data, error: current?.error, refresh };
}

function MailLoading({ error, retry }: { error?: string; retry: () => void }) {
  return error
    ? <div className={styles.notice} role="alert">{error} <button type="button" className={styles.link} onClick={retry}>Try again</button></div>
    : <p className={styles.note} role="status">Loading…</p>;
}

function EmailQuestion({ email, disabled, hintId, onPrepare }: {
  email: EmailText; disabled: boolean; hintId: string; onPrepare: Composer["onPrepare"];
}) {
  const [question, setQuestion] = useState("");
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const hasQuestion = /[^\s\p{C}]/u.test(question);

  function addQuestion() {
    const draft = prepareEmailDraft(email, "question", question);
    if (draft.text) onPrepare(draft.text);
  }

  return (
    <details className={styles.question} onToggle={event => {
      if (event.currentTarget.open) questionInput.current?.focus();
    }}>
      <summary>Ask about this email</summary>
      <label className={styles.field} htmlFor={hintId + "-question"}>Your question
        <textarea ref={questionInput} id={hintId + "-question"} value={question} rows={2}
          maxLength={EMAIL_QUESTION_MAX_CHARACTERS} aria-describedby={hintId}
          placeholder="What do I need to do, and by when?"
          onChange={event => setQuestion(event.target.value)} />
      </label>
      <button type="button" className={styles.accent} disabled={disabled || !hasQuestion}
        aria-describedby={hintId} onClick={addQuestion}>
        Add question to chat
      </button>
    </details>
  );
}

function DraftActions({ email, hasDraft, unavailable, onPrepare, source }: Composer & { email: EmailText; source?: GmailMessageSource }) {
  const summary = prepareEmailDraft(email, "summary");
  const reply = prepareEmailDraft(email, "reply");
  const disabled = hasDraft || unavailable || !/[^\s\p{C}]/u.test(email.body);
  const hintId = useId();
  return (
    <div className={styles.drafting}>
      <p id={hintId} className={styles.note}>
        {hasDraft ? "Your message box already has a draft. Send or clear it before adding an email."
          : unavailable ? "You can add this email when the chat is ready for a message."
          : source ? "Review the text in your message box. Send saves it with a link to the original email in your local chat."
          : "Review the text in your message box. Choosing Send saves it in your Vivienne chat."}
        {(summary.shortened || reply.shortened) && " Long emails use an excerpt to fit the message limit."}
      </p>
      <div className={styles.buttons}>
        <button className={styles.accent} type="button" aria-describedby={hintId} disabled={disabled} onClick={() => onPrepare(summary.text, source)}>Summarize in chat</button>
        <button className={styles.secondary} type="button" aria-describedby={hintId} disabled={disabled} onClick={() => onPrepare(reply.text, source)}>Draft a reply in chat</button>
      </div>
      <EmailQuestion email={email} disabled={disabled} hintId={hintId} onPrepare={text => onPrepare(text, source)} />
    </div>
  );
}

function PasteEmail(composer: Composer) {
  const id = useId();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  return (
    <div className={styles.reader}>
      <h3>Paste an email</h3>
      <p className={styles.note}>Use an email from any inbox. You can remove private details before adding it to chat.</p>
      <label className={styles.field} htmlFor={id + "-subject"}>Subject (optional)
        <input id={id + "-subject"} type="text" maxLength={500} value={subject} onChange={(event) => setSubject(event.target.value)} />
      </label>
      <label className={styles.field} htmlFor={id + "-body"}>Email text
        <textarea id={id + "-body"} rows={5} value={body} onChange={(event) => setBody(event.target.value)} placeholder="Paste the message here…" />
      </label>
      <DraftActions email={{ subject, body }} {...composer} />
    </div>
  );
}

function displayDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function MessageContents({ message }: { message: WorkEmailMessage }) {
  return <>
    <h3>{message.subject || "(No subject)"}</h3>
    <p className={styles.note}>{[message.from, displayDate(message.date)].filter(Boolean).join(" · ")}</p>
    <div className={styles.messageText} dir="auto">{message.body || "No readable message text."}</div>
    {message.truncated && <p className={styles.note}>Showing the available excerpt.</p>}
  </>;
}

export function OriginalGmailMessage({ source }: { source: GmailMessageSource }) {
  const params = new URLSearchParams({ provider: "gmail", ...source });
  const { data, error, refresh } = useMailResource<{ message: WorkEmailMessage }>(api + "/inbox?" + params);
  return <section className={styles.reader} aria-label="Original inbox message">
    {data ? <MessageContents message={data.message} /> : <MailLoading error={error} retry={refresh} />}
  </section>;
}

export function ReadMessage({ path, onBack, ...composer }: Composer & { path: string; onBack: () => void }) {
  const { data, error, refresh } = useMailResource<{ message: WorkEmailMessage }>(path);
  const message = data?.message;
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { backButton.current?.focus(); }, []);
  return (
    <div className={styles.reader}>
      <button ref={backButton} className={styles.link} type="button" onClick={onBack}>← Back to messages</button>
      {message ? <>
        <MessageContents message={message} />
        <DraftActions email={message} {...composer} source={message.mailboxKey && message.sourceFingerprint
          ? { mailboxKey: message.mailboxKey, id: message.id, fingerprint: message.sourceFingerprint } : undefined} />
      </> : <MailLoading error={error} retry={refresh} />}
    </div>
  );
}

function Inbox({ provider, accountId, ...composer }: Composer & { provider: WorkEmailProvider; accountId?: string }) {
  const path = api + "/inbox?" + new URLSearchParams({ provider, ...(accountId && { accountId }) });
  const [field, setField] = useState<GmailInboxSearch["field"]>("sender");
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState<GmailInboxSearch | null>(null);
  const [previousMessages, setPreviousMessages] = useState<WorkEmailSummary[]>([]);
  const [pageToken, setPageToken] = useState("");
  const listParams = new URLSearchParams();
  if (search) listParams.set(search.field, search.text);
  if (pageToken) listParams.set("pageToken", pageToken);
  const { data, error, refresh } = useMailResource<WorkEmailInboxPage>(listParams.size ? path + "&" + listParams : path);
  const messages = Array.from(new Map(
    [...previousMessages, ...(data?.messages ?? [])].map(message => [message.id, message]),
  ).values());
  const nextPage = data?.nextPageToken;
  const [selected, setSelected] = useState<string | null>(null);
  const returningTo = useRef<string | null>(null);
  function refreshInbox() {
    setPreviousMessages([]);
    setPageToken("");
    refresh();
  }
  if (selected) return <ReadMessage path={path + "&id=" + encodeURIComponent(selected)} onBack={() => {
    returningTo.current = selected;
    setSelected(null);
  }} {...composer} />;
  return (
    <div className={styles.reader}>
      {provider === "gmail" && <form className={styles.search} role="search" aria-label="Search Gmail inbox"
        onSubmit={event => {
          event.preventDefault();
          const text = gmailSearchPhrase(term);
          if (!text) return;
          setSearch({ field, text });
          refreshInbox();
        }}>
        <label className={styles.field}>Search by
          <select value={field} onChange={event => setField(event.target.value === "subject" ? "subject" : "sender")}>
            <option value="sender">Sender</option>
            <option value="subject">Subject</option>
          </select>
        </label>
        <label className={styles.field}>{field === "sender" ? "Sender name or email" : "Subject contains"}
          <input type="search" value={term} maxLength={gmailSearchTextLimit} onChange={event => setTerm(event.target.value)} />
        </label>
        <button className={styles.secondary} type="submit" disabled={!gmailSearchPhrase(term)}>Search</button>
      </form>}
      <div className={styles.row}>
        <h3>{search ? (search.field === "sender" ? "Messages from “" : "Subject matches for “") + search.text + "”" : "Recent messages"}</h3>
        <div className={styles.buttons}>
          {search && <button className={styles.link} type="button" onClick={() => {
            setSearch(null);
            setTerm("");
            refreshInbox();
          }}>Clear search</button>}
          <button className={styles.link} type="button" onClick={refreshInbox} disabled={!data && !error && !pageToken}>
            {search ? "Refresh results" : "Refresh inbox"}
          </button>
        </div>
      </div>
      {messages.length > 0 && (
        <ul className={styles.messages}>
          {messages.map((message) => <li key={message.id}>
            <button type="button" onClick={() => setSelected(message.id)} ref={(button) => {
              if (button && returningTo.current === message.id) {
                button.focus();
                returningTo.current = null;
              }
            }}>
              <strong>{message.subject || "(No subject)"}</strong>
              <span>{message.from || "Unknown sender"}</span>
              <small>{displayDate(message.date)}</small>
            </button>
          </li>)}
        </ul>
      )}
      {!data && <MailLoading error={error} retry={refresh} />}
      {data && !nextPage && !messages.length && <p className={styles.note} role="status">
        {search ? "No matching emails. Try another sender or subject." : "Your inbox has no recent messages."}
      </p>}
      {nextPage && nextPage !== pageToken && <button className={styles.secondary} type="button" onClick={() => {
        setPreviousMessages(messages);
        setPageToken(nextPage);
      }}>{search ? "Load more results" : "Load older messages"}</button>}
    </div>
  );
}

function Setup({ provider, callbackUrl }: { provider: WorkEmailProvider; callbackUrl: string }) {
  return (
    <div className={styles.reader}>
      <h3>Set up {providerNames[provider]}</h3>
      <p className={styles.note}>{settings[provider].access}</p>
      <LocalAnchor className={styles.link} href={settings[provider].link} target="_blank" rel="noopener noreferrer">{settings[provider].linkText} ↗</LocalAnchor>
      {provider === "hotmail" && callbackUrl.startsWith("http://127.0.0.1") &&
        <p className={styles.note}>For this loopback address, use the app manifest to register the HTTP callback. <LocalAnchor className={styles.link} href="https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#localhost-exceptions" target="_blank" rel="noopener noreferrer">Microsoft’s loopback guidance ↗</LocalAnchor></p>}
      <dl className={styles.settings}>
        <dt>Callback URL</dt><dd><code>{callbackUrl}</code></dd>
        <dt>Local server settings</dt><dd>{settings[provider].vars.map((name) => <code key={name}>{name}</code>)}</dd>
      </dl>
      <p className={styles.note}>Save the settings in <code>.env.local</code> in the Work Assistant frontend folder and restart the local server. Then choose this account to sign in.</p>
    </div>
  );
}

function EmailAccounts({ conversationId, ...composer }: Composer & { conversationId: string | null }) {
  const { data, error, refresh } = useMailResource<AccountList>(api, true);
  const [choice, setChoice] = useState<WorkEmailProvider | "paste" | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState("");
  const [fallback, setFallback] = useState("");
  const pending = useRef(false);
  const awaitingSignIn = useRef(false);
  const selected = data?.providers.find((account) => account.id === choice);
  const mailboxes = data?.mailboxes?.filter(mailbox => mailbox.provider === choice) ?? [];
  if (selected?.legacyAccountId) mailboxes.push({ provider: selected.id, accountId: selected.legacyAccountId, label: "Earlier sign-in" });
  const selectedMailbox = selectedId ? mailboxes.find(mailbox => mailbox.accountId === selectedId) : mailboxes.length === 1 ? mailboxes[0] : undefined;
  const refreshAccounts = useCallback(() => {
    refresh();
    signalMailboxChange();
  }, [refresh]);

  useEffect(() => {
    function onFocus() {
      if (awaitingSignIn.current) {
        awaitingSignIn.current = false;
        refreshAccounts();
      }
    }
    window.addEventListener("focus", onFocus);
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("work-email-accounts") : null;
    if (channel) channel.onmessage = event => { if (event.data === "changed") refresh(); };
    return () => { window.removeEventListener("focus", onFocus); channel?.close(); };
  }, [refresh, refreshAccounts]);

  async function changeConnection(provider: WorkEmailProvider, action: "connect" | "disconnect", accountId?: string) {
    if (pending.current) return;
    pending.current = true;
    setWorking(true);
    setActionError("");
    setFallback("");
    const popup = action === "connect" ? window.open("about:blank", "_blank") : null;
    if (popup) {
      popup.opener = null;
      popup.document.title = "Email sign-in";
      popup.document.body.textContent = "Opening your provider’s sign-in page…";
    }
    try {
      if (action === "disconnect") {
        await mailAction<{ ok: true }>({ action, provider, ...(accountId && { accountId }) });
        setChoice(null);
        refreshAccounts();
      } else {
        const { url } = await mailAction<{ url: string }>({ action, provider, conversationId });
        awaitingSignIn.current = true;
        if (popup && !popup.closed) popup.location.replace(url);
        else setFallback(url);
      }
    } catch (caught) {
      popup?.close();
      setActionError(caught instanceof Error ? caught.message : "The account connection couldn’t be updated.");
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }

  function choose(value: typeof choice) {
    setChoice(value);
    const ids = data?.mailboxes?.filter(item => item.provider === value).map(item => item.accountId) ?? [];
    const previous = data?.providers.find(item => item.id === value)?.legacyAccountId;
    if (previous) ids.push(previous);
    setSelectedId(ids.length === 1 ? ids[0] : "");
    setActionError("");
    setFallback("");
  }

  return (
    <div className={styles.accounts}>
      <div className={styles.row}>
        <p className={styles.note}>Choose an inbox to read a message with Vivienne.</p>
        <button className={styles.link} type="button" onClick={() => choose("paste")} disabled={working}>Paste an email</button>
      </div>
      {data ? <div className={styles.providers}>
        {providers.map((provider) => {
          const status = data.providers.find((account) => account.id === provider);
          if (!status) return null;
          return <button key={provider} type="button" className={styles.provider} aria-pressed={choice === provider}
            onClick={() => choose(provider)} disabled={working}>
            <strong>{providerNames[provider]}</strong>
            <span>{status.connected ? "Open inbox" : status.configured ? "Connect account" : "Setup needed"}</span>
          </button>;
        })}
      </div> : <MailLoading error={error} retry={refresh} />}
      {choice === "paste" && <PasteEmail {...composer} />}
      {selected && (
        selected.connected ? <>
          {(mailboxes.length > 1 || (selectedId && !selectedMailbox)) && <label className={styles.field}>Mailbox
            <select value={selectedMailbox?.accountId ?? ""} onChange={event => setSelectedId(event.target.value)}>
              <option value="">Choose an address</option>
              {mailboxes.map(mailbox => <option key={mailbox.accountId} value={mailbox.accountId}>{mailbox.label}</option>)}
            </select>
          </label>}
          <div className={styles.row}>
            <p className={styles.accountLabel}>{selectedMailbox?.label ?? providerNames[selected.id]} · Connected</p>
            {selected.configured && <button className={styles.link} type="button" disabled={working}
              onClick={() => void changeConnection(selected.id, "connect")}>Add another address</button>}
            {(selectedMailbox || !data?.mailboxes) && <button className={styles.link} type="button" disabled={working}
              onClick={() => void changeConnection(selected.id, "disconnect", selectedMailbox?.accountId)}>Disconnect</button>}
          </div>
          {fallback && <LocalAnchor className={styles.link} href={fallback} target="_blank" rel="noopener noreferrer">Continue to provider sign-in ↗</LocalAnchor>}
          <button type="button" className={styles.link} onClick={refreshAccounts} disabled={working}>Check connection</button>
          {(selectedMailbox || !data?.mailboxes) && <Inbox key={selectedMailbox?.accountId ?? selected.id}
            provider={selected.id} accountId={selectedMailbox?.accountId} {...composer} />}
          {selectedMailbox?.accountId === selected.legacyAccountId && selected.legacyAccountId && <p className={styles.note}>
            Sign in again with this address to include it in your work planner.</p>}
        </> : selected.configured ? <div className={styles.reader}>
          <h3>Connect {providerNames[selected.id]}</h3>
          <p className={styles.note}>Sign in with your provider in a new tab and allow Work Assistant to read your mail. The connection lasts until the access token expires, up to four hours.</p>
          {selected.id === "gmail" && <p className={styles.note}>If Google blocks sign-in in the embedded browser, open this Work Assistant page in Chrome or Edge and start Gmail sign-in there.</p>}
          {fallback ? <LocalAnchor className={styles.link} href={fallback} target="_blank" rel="noopener noreferrer">Continue to provider sign-in ↗</LocalAnchor>
            : <button className={styles.accent} type="button" onClick={() => void changeConnection(selected.id, "connect")} disabled={working}>
                Sign in with {providerNames[selected.id]}
              </button>}
          <button type="button" className={styles.link} onClick={refreshAccounts} disabled={working}>Check connection</button>
        </div> : data && <Setup provider={selected.id} callbackUrl={data.callbackUrl} />
      )}
      {actionError && <p className={styles.notice} role="alert">{actionError}</p>}
    </div>
  );
}

function signalMailboxChange() {
  window.dispatchEvent(new Event("work-email-accounts-changed"));
  if (typeof BroadcastChannel === "function") {
    const channel = new BroadcastChannel("work-email-accounts");
    channel.postMessage("changed");
    channel.close();
  }
}

export function WorkEmailPanel({ conversationId, initialView, onPrepare, toggleRef, ...composer }: Composer & {
  conversationId: string | null; initialView?: WorkEmailView; toggleRef?: Ref<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(initialView !== undefined);
  useEffect(() => { if (initialView === "connected") signalMailboxChange(); }, [initialView]);
  const id = useId();
  return (
    <section className={styles.panel} aria-label="Email">
      <h2 className={styles.heading}>
        <button ref={toggleRef} className={styles.toggle} type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <span className={styles.icon} aria-hidden="true">✉</span>
          <span>{conversationId ? "Email" : "Email accounts"}</span><small>Read-only</small><span className={styles.chevron} aria-hidden="true">{open ? "−" : "+"}</span>
        </button>
      </h2>
      <div id={id} hidden={!open}>
        {open && <>
          {initialView && initialView !== "open" && <p className={styles.result} role="status">{returnMessages[initialView]}</p>}
          <EmailAccounts conversationId={conversationId} {...composer} onPrepare={(text, source) => { setOpen(false); onPrepare(text, source); }} />
        </>}
      </div>
    </section>
  );
}
