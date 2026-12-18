const storageKey = "jarvis.offline-trading.ledger.v1";
const changedEvent = "jarvis-offline-trading-changed";
const backupFormat = "jarvis-offline-trading";
export const maxBackupBytes = 10 * 1024 * 1024;

export const openingCash = 10_000;
export const fee = 25;
const samplePrices = [1250, 1320, 1190, 1275] as const;
export const priceAt = (step: number) => samplePrices[step % samplePrices.length];
export type Action = { kind: "advance" } | { kind: "buy"; shares: number } | { kind: "sell" };
export type Fill = { side: "Buy" | "Sell"; sample: number; shares: number; price: number; cashChange: number; cashAfter: number };
type Account = { step: number; shares: number; costBasis: number; cash: number; realisedPnl: number; fills: Fill[] };

function apply(account: Account, action: Action) {
  if (action.kind === "advance") {
    account.step++;
    const marked = priceAt(account.step) * account.shares;
    if (!Number.isSafeInteger(account.cash + marked)) throw new Error("The simulated account value is too large.");
    return;
  }
  const buy = action.kind === "buy";
  if (!buy && action.kind !== "sell") throw new Error("Unknown simulator action.");
  const shares = buy ? action.shares : account.shares;
  if (!Number.isSafeInteger(shares) || shares < 1 || (buy && account.shares !== 0)) {
    throw new Error("Choose a positive whole-share position. Close an existing position first.");
  }
  const price = priceAt(account.step);
  const gross = price * shares;
  const cashChange = (buy ? -gross : gross) - fee;
  if (!Number.isSafeInteger(gross) || account.cash + cashChange < 0) throw new Error("The purchase and fee exceed your virtual cash.");
  if (!Number.isSafeInteger(cashChange) || !Number.isSafeInteger(account.cash + cashChange)) throw new Error("The simulated cash amount is too large.");
  if (!buy) account.realisedPnl += cashChange - account.costBasis;
  account.cash += cashChange;
  account.shares = buy ? shares : 0;
  account.costBasis = buy ? -cashChange : 0;
  account.fills.push({ side: buy ? "Buy" : "Sell", sample: account.step + 1, shares, price, cashChange, cashAfter: account.cash });
}

function readActions(value: unknown): Action[] {
  if (!Array.isArray(value)) throw new Error("Invalid offline trading history.");
  return value.map((action) => {
    if (action && typeof action === "object" && !Array.isArray(action)) {
      const keys = Object.keys(action);
      if (keys.length === 1 && (action.kind === "advance" || action.kind === "sell")) return { kind: action.kind };
      if (keys.length === 2 && action.kind === "buy" && Number.isSafeInteger(action.shares) && action.shares > 0) {
        return { kind: "buy", shares: action.shares };
      }
    }
    throw new Error("The ledger contains an invalid simulator action.");
  });
}

const decode = (raw: string | null) => raw === null ? [] : readActions(JSON.parse(raw));

function replay(actions: Action[]): Account {
  const account: Account = { step: 0, shares: 0, costBasis: 0, cash: openingCash, realisedPnl: 0, fills: [] };
  for (const action of actions) apply(account, action);
  return account;
}

export const accountFrom = (raw: string | null) => replay(decode(raw));

export function exportLedger(raw: string | null) {
  const actions = decode(raw);
  replay(actions);
  return JSON.stringify({ format: backupFormat, version: 1, actions });
}

export function readBackup(text: string) {
  let file: unknown;
  try { file = JSON.parse(text); } catch { throw new Error("Choose a valid simulator ledger JSON file."); }
  if (!file || typeof file !== "object" || !("format" in file) || file.format !== backupFormat ||
      !("version" in file) || file.version !== 1 || !("actions" in file) || Object.keys(file).length !== 3) {
    throw new Error("Choose a version 1 Vivienne offline simulator ledger.");
  }
  const actions = readActions(file.actions);
  try { return { actions, account: replay(actions) }; }
  catch { throw new Error("The trades in this file cannot be replayed from the simulator’s starting balance."); }
}

export function restorePlan(raw: string | null, incoming: Action[]) {
  const current = decode(raw);
  for (let i = 0; i < Math.min(current.length, incoming.length); i++) {
    const existing = current[i];
    const next = incoming[i];
    if (existing.kind !== next.kind || (existing.kind === "buy" && next.kind === "buy" && existing.shares !== next.shares)) return "conflict";
  }
  if (incoming.length <= current.length) return "included";
  return current.length ? "extend" : "new";
}

export function snapshot() {
  try { return localStorage.getItem(storageKey); }
  catch { return "Storage unavailable"; }
}

export function subscribe(notify: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) notify();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", notify);
  window.addEventListener("focus", notify);
  window.addEventListener(changedEvent, notify);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", notify);
    window.removeEventListener("focus", notify);
    window.removeEventListener(changedEvent, notify);
  };
}

export function refreshLedger() {
  window.dispatchEvent(new Event(changedEvent));
}

async function updateLedger(expected: string | null, next: (current: string | null) => Action[]) {
  if (!navigator.locks) throw new Error("Open the simulator on localhost in a browser that supports Web Locks to save trades.");
  await navigator.locks.request(storageKey, () => {
    const current = localStorage.getItem(storageKey);
    if (current !== expected) throw new Error("Another tab changed the ledger, so your action was skipped. Review the saved balance and trade history before trying again.");
    localStorage.setItem(storageKey, JSON.stringify(next(current)));
    refreshLedger();
  });
}

export async function recordAction(expected: string | null, action: Action) {
  const [intent] = readActions([action]);
  await updateLedger(expected, (current) => {
    const actions = decode(current);
    apply(replay(actions), intent);
    actions.push(intent);
    return actions;
  });
}

export async function restoreLedger(expected: string | null, incoming: Action[]) {
  const actions = readActions(incoming);
  replay(actions);
  await updateLedger(expected, (current) => {
    const plan = restorePlan(current, actions);
    if (plan !== "new" && plan !== "extend") throw new Error("This file cannot extend the saved ledger.");
    return actions;
  });
}
