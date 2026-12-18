import "server-only";
import type { ChatGPTAccountsStatus } from "../chatgpt/accounts.types";
import { readOllamaStatus } from "./ollama.server";
import type { HomeAiStatus, OnlineStatus } from "./types";

type Readers = {
  fetcher: typeof fetch;
  account: () => Promise<OnlineStatus>;
  claude: () => boolean;
  groq: () => boolean;
  now: () => number;
};
const ttlMs = 12_000;
const accountUnknown: OnlineStatus = { name: "ChatGPT", status: "unknown", detail: "The local sign-in record could not be confirmed." };

export function chatGptStatus(accounts: ChatGPTAccountsStatus, now: number): OnlineStatus {
  const profile = accounts.profiles.find(p => p.profileId === accounts.activeProfileId && p.active);
  const name = "ChatGPT";
  if (!profile?.connected) return { name, status: "disconnected", detail: "No connected account is selected in Vivienne." };
  if (profile.reauthorizationRequired) return { name, status: "disconnected", detail: "The selected account needs a new sign-in." };
  const expires = profile.accessTokenExpiresAt && Date.parse(profile.accessTokenExpiresAt);
  if (!expires || !Number.isFinite(expires)) return accountUnknown;
  if (expires <= now) return { name, status: "configured", detail: "The selected account is saved. Its access needs refreshing." };
  return { name, status: "connected", detail: profile.planUsageEnabled ? "Selected plan connection confirmed by the local sign-in record."
    : "Signed in locally. Plan access has not been granted." };
}

function configuration(name: string, read: () => boolean): OnlineStatus {
  try {
    return read() ? { name, status: "configured", detail: "API credentials configured locally. Service availability is unverified." }
      : { name, status: "disconnected", detail: "No usable API configuration found in Vivienne." };
  } catch { return { name, status: "unknown", detail: "Couldn’t check the local configuration." }; }
}

export function createHomeAiStatusReader(readers: Readers, accountBudgetMs = 1000) {
  let last: HomeAiStatus | undefined;
  let pending: Promise<HomeAiStatus> | undefined;
  let accountRead: Promise<OnlineStatus> | undefined;
  let accountSample: { row: OnlineStatus; at: number } | undefined;

  function accountWithinBudget(): Promise<OnlineStatus> {
    if (accountSample && readers.now() - accountSample.at < ttlMs * 2) return Promise.resolve(accountSample.row);
    // A slow local credential store can finish after Home has responded. Reuse its
    // result on the next poll and never queue another read behind an existing lock.
    accountRead ??= Promise.resolve().then(readers.account).catch(() => accountUnknown).then(row => {
      accountSample = { row, at: readers.now() };
      accountRead = undefined;
      return row;
    });
    const read = accountRead;
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(accountUnknown), accountBudgetMs);
      void read.then(row => { clearTimeout(timer); resolve(row); });
    });
  }

  return function read(): Promise<HomeAiStatus> {
    if (last && readers.now() - Date.parse(last.checkedAt) < ttlMs) return Promise.resolve(last);
    pending ??= Promise.all([readOllamaStatus(readers.fetcher), accountWithinBudget()]).then(([local, chat]) => {
      const online: OnlineStatus[] = [chat, { name: "Codex", status: "disconnected", detail: "Desktop chat capture is off." },
        configuration("Claude", readers.claude), configuration("Groq", readers.groq)];
      last = { ok: true, local, online, checkedAt: new Date(readers.now()).toISOString() };
      return last;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
