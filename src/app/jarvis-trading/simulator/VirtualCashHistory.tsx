import { openingCash, type Fill } from "./simulator-ledger";
import styles from "./simulator.module.css";

const tradeWindow = 12;
const axisCurrency = new Intl.NumberFormat("en-GB", {
  style: "currency", currency: "GBP", notation: "compact", maximumFractionDigits: 1,
});

export function VirtualCashHistory({ fills, money }: { fills: readonly Fill[]; money: (pence: number) => string }) {
  const offset = Math.max(0, fills.length - tradeWindow);
  const first = offset === 0
    ? { label: "Opening cash", cash: openingCash }
    : { label: `Before trade ${offset + 1}`, cash: fills[offset - 1].cashAfter };
  const points = [first, ...fills.slice(offset).map((fill, index) => ({
    label: `Trade ${offset + index + 1} · ${fill.side}`,
    cash: fill.cashAfter,
  }))];
  const latest = points[points.length - 1];
  const peak = Math.max(...points.map(point => point.cash), openingCash);
  const step = 10 ** (Math.floor(Math.log10(peak)) - 1);
  const ceiling = Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(peak / step) * step);

  return (
    <section className={`${styles.card} ${styles.cashCard}`} aria-labelledby="cash-history-title">
      <header className={styles.cashHeader}>
        <h2 id="cash-history-title">Virtual cash history</h2>
        <span className={styles.cashUnit}>GBP</span>
      </header>
      <figure className={styles.cashFigure}>
        <figcaption>Cash after fees for each recorded trade.</figcaption>
        <div className={styles.cashPlot} aria-hidden="true">
          <div className={styles.cashAxis}>
            <span>{axisCurrency.format(ceiling / 100)}</span>
            <span>{axisCurrency.format(ceiling / 200)}</span>
            <span>£0</span>
          </div>
          <div className={styles.cashBars} style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
            {points.map(({ label, cash }) => (
              <span key={label} className={styles.cashBar} style={{ height: `${cash / ceiling * 100}%` }} />
            ))}
          </div>
          <div className={styles.cashLabels}>
            <span>{first.label}</span>
            {fills.length > 0 && <span>Trade {fills.length}</span>}
          </div>
        </div>
      </figure>
      {fills.length === 0 ? <p className={styles.cashNote}>Starting cash is <strong>{money(latest.cash)}</strong>. Your first buy or sale will appear here.</p> : (
        <>
          <p className={styles.cashNote}>Latest balance <strong>{money(latest.cash)}</strong>
            {offset > 0 && ` · Last ${tradeWindow} trades shown`}</p>
          <details className={styles.cashDetails}>
            <summary>Cash values by trade</summary>
            <dl className={styles.cashValues}>
              {points.map(({ label, cash }) => <div key={label}><dt>{label}</dt><dd>{money(cash)}</dd></div>)}
            </dl>
          </details>
        </>
      )}
    </section>
  );
}
