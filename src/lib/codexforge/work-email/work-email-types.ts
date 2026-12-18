export const workEmailProviders = ["gmail", "hotmail", "aol"] as const;
export type WorkEmailProvider = (typeof workEmailProviders)[number];

export type WorkEmailMailbox = { accountId: string; provider: WorkEmailProvider; label: string };

export type WorkEmailSummary = {
  id: string;
  /** Gmail only. Always scope conversation identity to the connected mailbox. */
  threadId?: string;
  subject: string;
  from: string;
  date: string;
  snippet?: string;
};

export function isGmailThreadId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export type WorkEmailMessage = WorkEmailSummary & {
  body: string;
  truncated: boolean;
  sourceFingerprint?: string;
  mailboxKey?: string;
};

export type GmailMessageSource = Readonly<{ mailboxKey: string; id: string; fingerprint: string }>;

export function isGmailMessageSource(value: unknown): value is GmailMessageSource {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 3) return false;
  return "id" in value && typeof value.id === "string" && /^[A-Za-z0-9+_=/\-]{1,1024}$/.test(value.id) &&
    "mailboxKey" in value && typeof value.mailboxKey === "string" && /^[a-f0-9]{64}$/.test(value.mailboxKey) &&
    "fingerprint" in value && typeof value.fingerprint === "string" && /^[a-f0-9]{64}$/.test(value.fingerprint);
}

export type WorkEmailInboxPage = {
  messages: WorkEmailSummary[];
  nextPageToken?: string;
};

export type GmailInboxSearch = { field: "sender" | "subject"; text: string };
export const gmailSearchTextLimit = 500;

export function gmailSearchPhrase(value: string) {
  if (value.length > gmailSearchTextLimit || /\p{Cc}/u.test(value)) return "";
  // Gmail uses double quotes as phrase boundaries. Keep pasted text inside one field.
  return value.replace(/["\\\s]+/gu, " ").trim();
}

export type WorkEmailStatus = {
  id: WorkEmailProvider;
  configured: boolean;
  connected: boolean;
  legacyAccountId?: string;
};

export function isWorkEmailProvider(value: unknown): value is WorkEmailProvider {
  return workEmailProviders.some(provider => provider === value);
}
