"use client";

import Link from "@/LocalLink";
import dynamic from "next/dynamic";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  accountFrom, fee, openingCash, priceAt, recordAction, refreshLedger, snapshot, subscribe, type Action, type Fill,
} from "./simulator-ledger";
import styles from "./simulator.module.css";
import { LedgerTransfer } from "./LedgerTransfer";
import { VirtualCashHistory } from "./VirtualCashHistory";

const wholePounds = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
function money(pence: number) {
  // Keep the final two digits as integer pence even at large simulated balances.
  const absolute = Math.abs(pence);
  const pennies = absolute % 100;
  const pounds = (absolute - pennies) / 100;
  return (pence < 0 ? "-£" : "£") + wholePounds.format(pounds) + "." + String(pennies).padStart(2, "0");
}
const serverSnapshot = () => undefined;
const fillColumns = ["Sample", "Trade", "Shares", "Price", "Fee", "Cash change", "Cash after", "Trader Builder"];
const fillsPerPage = 25;
const TraderBuilderChat = dynamic(() => import("../TraderBuilderChat").then((module) => module.TraderBuilderChat));

const sizeDraftKey = "jarvis.offline-trading.order-size.v1";
const initialSize = { useBudget: false, quantity: "1", budget: "" };
function readSizeDraft(): typeof initialSize {
  if (typeof window === "undefined") return initialSize;
  try {
    const saved = JSON.parse(sessionStorage.getItem(sizeDraftKey) ?? "null");
    if (saved && typeof saved.useBudget === "boolean" && typeof saved.quantity === "string" && typeof saved.budget === "string") {
      return { useBudget: saved.useBudget, quantity: saved.quantity, budget: saved.budget };
    }
  } catch { /* The form remains usable when browser session storage is unavailable. */ }
  return initialSize;
}

function sizeForBudget(input: string, price: number, cash: number) {
  const pounds = input.trim().replace(/^£\s*/, "");
  const [whole, fraction = ""] = pounds.split(".");
  // Convert the decimal digits directly so an exact penny boundary stays exact.
  const pence = Number(whole + fraction.padEnd(2, "0"));
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(pounds) || !Number.isSafeInteger(pence) || pence <= 0) {
    return { shares: 0, message: "Enter a positive amount in pounds with up to two decimal places." };
  }
  if (pence > cash) return { shares: 0, message: `Enter a budget within your ${money(cash)} of virtual cash.` };
  if (pence < price + fee) return { shares: 0, message: `One share costs ${money(price + fee)} including the fee.` };
  const shares = Math.floor((pence - fee) / price);
  return { shares, message: `${money(pence - fee - shares * price)} of your budget would stay unspent.` };
}

function reviewQuestion(buy: Fill, sell: Fill) {
  const change = buy.cashChange + sell.cashChange;
  return [
    "Why did this closed position change my virtual balance after fees? Show the calculation.",
    `Offline simulator. I bought ${buy.shares} fictional SAMPLE ${buy.shares === 1 ? "share" : "shares"} at ${money(buy.price)} each in sample ${buy.sample} and sold at ${money(sell.price)} each in sample ${sell.sample}.`,
    `The buy fee was ${money(fee)} and the sell fee was ${money(fee)}. The net change in virtual cash was ${money(change)}.`,
  ].join("\n\n");
}

export function OfflineSimulator() {
  const raw = useSyncExternalStore<string | null | undefined>(subscribe, snapshot, serverSnapshot);
  const account = useMemo(() => {
    if (raw === undefined) return null;
    try { return accountFrom(raw); } catch { return null; }
  }, [raw]);
  const [size, setSize] = useState(readSizeDraft);
  const { quantity, useBudget, budget } = size;
  const [sizeChanged, setSizeChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const tradeButton = useRef<HTMLButtonElement>(null);
  const touchedTrade = useRef<HTMLButtonElement | null>(null);
  const summary = useRef<HTMLElement>(null);
  const [review, setReview] = useState<{ question: string; fillIndex: number } | null>(null);
  // Null follows the newest fills. An explicit page stays put when another tab trades.
  const [historyPage, setHistoryPage] = useState<number | null>(null);

  function changeSize(patch: Partial<typeof initialSize>) {
    const next = { ...size, ...patch };
    setSize(next);
    setSizeChanged(false);
    // Save at input time so a remount or immediate reload keeps the last entered size in this tab.
    try { sessionStorage.setItem(sizeDraftKey, JSON.stringify(next)); } catch { /* Keep the current draft in memory. */ }
  }

  async function submit(action: Action) {
    if (pending.current || !account || raw === undefined) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await recordAction(raw, action);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The virtual trade could not be saved.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const price = account ? priceAt(account.step) : 0;
  const positionValue = (account?.shares ?? 0) * price;
  const holding = Boolean(account?.shares);
  const budgetQuote = useBudget && account && !holding ? sizeForBudget(budget, price, account.cash) : null;
  const shares = account?.shares || (budgetQuote?.shares ?? Number(quantity));
  const validSize = Number.isSafeInteger(shares) && shares > 0 && Number.isSafeInteger(shares * price + fee);
  const gross = shares * price;
  const net = holding ? gross - fee : gross + fee;
  const affordable = account !== null && (holding || net <= account.cash);
  const fillCount = account?.fills.length ?? 0;
  const lastPage = Math.max(0, Math.ceil(fillCount / fillsPerPage) - 1);
  const shownPage = Math.min(historyPage ?? lastPage, lastPage);
  const start = shownPage * fillsPerPage;

  return (
    <main className={styles.page}
      onPointerDownCapture={(event) => {
        if (event.pointerType === "touch" && event.isPrimary) {
          touchedTrade.current = event.target === tradeButton.current ? tradeButton.current : null;
        }
      }}
      onClickCapture={(event) => {
        // Chrome may deliver the tap's click to a different element after a ledger update.
        const click = event.nativeEvent;
        if (!("pointerType" in click) || click.pointerType !== "touch" || event.detail === 0) return;
        const start = touchedTrade.current;
        touchedTrade.current = null;
        if ((start || event.target === tradeButton.current) && start !== event.target) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}>
      <header className={styles.hero}>
        <nav aria-label="Trading simulator navigation" className={styles.heroLinks}>
          <Link href="/jarvis-trading" prefetch={false}>← Trading</Link>
          <Link href="/jarvis-trading/crypto" prefetch={false}>Try a £100 crypto paper trade</Link>
        </nav>
        <h1>Offline trading simulator</h1>
        <p>Start with {money(openingCash)} in virtual cash. SAMPLE is a fictional share with four repeating prices.
          Each buy or sale costs {money(fee)}. This browser saves your trades locally.</p>
      </header>
      {raw === undefined ? <p role="status">Opening your ledger…</p> : !account ? (
        <p role="alert">Your offline ledger could not be read. Check browser storage access and reload the page.</p>
      ) : (
        <>
          <section className={styles.card} aria-label="Virtual account" ref={summary} tabIndex={-1}>
            <dl className={styles.figures}>
              <div><dt>Virtual cash</dt><dd>{money(account.cash)}</dd></div>
              <div><dt>Open position</dt><dd>{account.shares} {account.shares === 1 ? "share" : "shares"}</dd></div>
              <div><dt>Account value</dt><dd>{money(account.cash + positionValue)}</dd></div>
              <div><dt>Open P&amp;L</dt><dd>{money(positionValue - account.costBasis)}</dd></div>
              <div><dt>Realised P&amp;L</dt><dd>{money(account.realisedPnl)}</dd></div>
            </dl>
            <p>Open P&amp;L shows profit or loss at the current sample price and includes the buy fee.
              Realised P&amp;L totals the profit or loss on closed trades after both fees.</p>
          </section>
          <section className={`${styles.card} ${styles.orderCard}`} aria-labelledby="quote-title">
            <h2 id="quote-title">SAMPLE · {money(price)} per share</h2>
            <div className={styles.row}>
              <span>Price sample {account.step + 1}</span>
              <button type="button" disabled={busy} onClick={() => void submit({ kind: "advance" })}>Next sample price</button>
            </div>
            <form onSubmit={(event) => {
              event.preventDefault();
              if (pending.current) return;
              if (!holding) {
                const form = new FormData(event.currentTarget);
                const visibleBudget = form.get("buy-size") === "budget";
                const entered = form.get(visibleBudget ? "budget" : "quantity");
                if (visibleBudget !== useBudget || entered !== (useBudget ? budget : quantity)) {
                  // Browser form restoration can change the input without firing onChange.
                  const patch = typeof entered === "string" ? (visibleBudget ? { budget: entered } : { quantity: entered }) : {};
                  changeSize({ ...patch, useBudget: visibleBudget });
                  setSizeChanged(true);
                  return;
                }
              }
              setSizeChanged(false);
              if (validSize && affordable) void submit(holding ? { kind: "sell" } : { kind: "buy", shares });
            }}>
              {holding ? <p>The position cost {money(account.costBasis)} including the entry fee.</p> : <>
                <fieldset className={styles.sizeMode} disabled={busy}>
                  <legend>Size your buy</legend>
                  <label><input type="radio" name="buy-size" value="shares" checked={!useBudget} onChange={() => changeSize({ useBudget: false })} />Shares</label>
                  <label><input type="radio" name="buy-size" value="budget" checked={useBudget} onChange={() => changeSize({ useBudget: true })} />Cash budget</label>
                </fieldset>
                {useBudget ? <label>Buy budget in pounds
                  <input type="text" name="budget" inputMode="decimal" placeholder="e.g. 50.00" value={budget} disabled={busy}
                    aria-describedby="budget-preview" onChange={(event) => changeSize({ budget: event.target.value })} />
                </label> : <label>Number of shares
                  <input type="number" name="quantity" min="1" step="1" disabled={busy} value={quantity}
                    onChange={(event) => changeSize({ quantity: event.target.value })} />
                </label>}
              </>}
              {validSize ? (
                <p>{shares} × {money(price)} = {money(gross)}. {holding ? "Less" : "Plus"} {money(fee)} fee.
                  {" "}<strong>{holding ? "Net proceeds" : "Total cost"} {money(net)}</strong>.
                  {holding && (net === account.costBasis ? " Closing now would break even after both fees." :
                    <> Closing now would give a {net > account.costBasis ? "profit" : "loss"} of {money(Math.abs(net - account.costBasis))} after both fees.</>)}
                </p>
              ) : !budgetQuote && <p>Enter a positive whole number of shares.</p>}
              {budgetQuote && <p id="budget-preview" aria-live="polite">{budgetQuote.message}</p>}
              {sizeChanged && <p role="alert">Your order size changed. Review the updated total before opening the position.</p>}
              {validSize && !affordable && <p>The purchase including its fee exceeds your virtual cash.</p>}
              {/* A press begun on one quote or position must end on that same control. */}
              <button ref={tradeButton} key={`${account.step}:${account.fills.length}`} className={styles.primary} type="submit"
                onClick={event => { if (event.detail > 1) event.preventDefault(); }} disabled={busy || !validSize || !affordable}>
                {holding ? "Close virtual position" : "Open virtual position"}
              </button>
            </form>
            {error && <>
              <p role="alert">{error}</p>
              <button type="button" onClick={() => {
                refreshLedger();
                setError("");
                summary.current?.focus();
              }}>Refresh saved ledger</button>
            </>}
          </section>
          <VirtualCashHistory fills={account.fills} money={money} />
          <section className={styles.card} aria-labelledby="history-title">
            <h2 id="history-title">Trade history</h2>
            {fillCount > fillsPerPage && <nav aria-label="Trade history pages" className={styles.historyNav}>
              <p aria-live="polite">Trades {start + 1}–{Math.min(start + fillsPerPage, fillCount)} of {fillCount}</p>
              <div className={styles.row}>
                <button type="button" disabled={shownPage === 0} onClick={() => setHistoryPage(0)}>First trades</button>
                <button type="button" disabled={shownPage === 0} onClick={() => setHistoryPage(shownPage - 1)}>Older trades</button>
                <button type="button" disabled={shownPage === lastPage} onClick={() => setHistoryPage(shownPage + 1 === lastPage ? null : shownPage + 1)}>Newer trades</button>
                <button type="button" disabled={shownPage === lastPage} onClick={() => setHistoryPage(null)}>Latest trades</button>
              </div>
            </nav>}
            {account.fills.length === 0 ? <p>Your first trade will appear here.</p> : (
              <div className={styles.scroll}><table aria-label="Trade history" role="table">
                <thead role="rowgroup"><tr role="row">{fillColumns.map((label) => <th key={label} scope="col" role="columnheader">{label}</th>)}</tr></thead>
                <tbody role="rowgroup">{account.fills.slice(start, start + fillsPerPage).map((fill, offset) => (
                  <tr key={start + offset} role="row">
                    {[fill.sample, fill.side, fill.shares, money(fill.price), money(fee), money(fill.cashChange), money(fill.cashAfter)].map((value, column) => (
                      <td key={fillColumns[column]} role="cell" data-label={fillColumns[column]}>{value}</td>
                    ))}
                    <td role="cell">{fill.side === "Sell" && (
                      <button type="button" id={"review-offline-fill-" + (start + offset)} disabled={review !== null} onClick={() => {
                        const fillIndex = start + offset;
                        setReview({ question: reviewQuestion(account.fills[fillIndex - 1], fill), fillIndex });
                      }}>Draft question</button>
                    )}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
          {review !== null && <TraderBuilderChat conversationId={null} simulatorReview={{
            initialDraft: review.question, onClose: () => {
              const returnPage = Math.floor(review.fillIndex / fillsPerPage);
              setHistoryPage(returnPage === lastPage ? null : returnPage);
              setReview(null);
              requestAnimationFrame(() => document.getElementById("review-offline-fill-" + review.fillIndex)?.focus());
            },
          }} />}
          {raw !== undefined && <LedgerTransfer raw={raw} money={money} />}
        </>
      )}
    </main>
  );
}
