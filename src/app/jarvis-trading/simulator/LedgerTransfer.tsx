"use client";

import { useRef, useState } from "react";
import { exportLedger, fee, maxBackupBytes, priceAt, readBackup, restoreLedger, restorePlan, snapshot } from "./simulator-ledger";
import styles from "./simulator.module.css";

type Preview = ReturnType<typeof readBackup> & { filename: string; destination: string | null };

export function LedgerTransfer({ raw, money }: { raw: string | null; money: (pence: number) => string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const selection = useRef(0);
  const applying = useRef(false);

  function download() {
    setError("");
    try {
      const file = new Blob([exportLedger(snapshot())], { type: "application/json" });
      if (file.size > maxBackupBytes) throw new Error("This ledger exceeds the 10 MB file limit.");
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = "jarvis-offline-ledger.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The ledger could not be exported.");
    }
  }

  async function choose(file: File) {
    const id = ++selection.current;
    setError("");
    setNotice("");
    setPreview(null);
    try {
      if (file.size > maxBackupBytes) throw new Error("Choose a simulator ledger file of 10 MB or less.");
      const backup = readBackup(await file.text());
      if (id === selection.current) setPreview({ ...backup, filename: file.name, destination: raw });
    } catch (cause) {
      if (id === selection.current) setError(cause instanceof Error ? cause.message : "The selected file could not be read.");
    }
  }

  async function confirm() {
    if (!preview || applying.current || preview.destination !== raw) return;
    applying.current = true;
    setSaving(true);
    setError("");
    try {
      await restoreLedger(preview.destination, preview.actions);
      setPreview(null);
      setNotice("Ledger restored in this browser profile.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The restore could not be saved.");
    } finally {
      applying.current = false;
      setSaving(false);
    }
  }

  const stale = preview && preview.destination !== raw;
  const plan = preview && restorePlan(preview.destination, preview.actions);

  return (
    <section className={styles.card} aria-labelledby="transfer-title">
      <h2 id="transfer-title">Transfer ledger</h2>
      <p>Carry your fictional trades and price steps to another browser profile in a local JSON file.</p>
      <button type="button" onClick={download}>Export ledger</button>
      <label className={styles.fileLabel}>Choose a ledger file to preview
        <input type="file" accept=".json,application/json" disabled={saving} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void choose(file);
        }} />
      </label>
      {preview && <section aria-labelledby="restore-title">
        <h3 id="restore-title">Restore preview</h3>
        <p>{preview.filename} contains {preview.account.fills.length} trade entries.
          {" "}At sample {preview.account.step + 1}, SAMPLE is {money(priceAt(preview.account.step))} per share.</p>
        <dl className={styles.figures}>
          <div><dt>Cash in file</dt><dd>{money(preview.account.cash)}</dd></div>
          <div><dt>Shares in file</dt><dd>{preview.account.shares}</dd></div>
          <div><dt>Realised P&amp;L in file</dt><dd>{money(preview.account.realisedPnl)}</dd></div>
        </dl>
        {preview.account.fills.length > 0 && <details>
          <summary>{preview.account.fills.length > 5 ? "Review latest five trade entries" : "Review trade entries"}</summary>
          <ul>{preview.account.fills.slice(-5).map((fill, index) => <li key={index}>
            Sample {fill.sample} · {fill.side} {fill.shares} at {money(fill.price)} each · fee {money(fee)} · cash after {money(fill.cashAfter)}
          </li>)}</ul>
        </details>}
        {stale ? <p>The destination changed since this preview. Review its current history before restoring.</p>
          : plan === "conflict" ? <p>The histories differ. To keep both, restore this file in a fresh browser profile.</p>
          : plan === "included" ? <p>This profile already contains every action in the file.</p>
          : plan === "extend" ? <p>The file continues this profile’s history. Restoring adds the remaining actions.</p>
          : <p>This profile has an empty simulator ledger.</p>}
        <div className={styles.row}>
          {stale ? <button type="button" onClick={() => { setPreview({ ...preview, destination: raw }); setError(""); }}>
            Review updated destination</button>
            : (plan === "new" || plan === "extend") && <button type="button" disabled={saving} onClick={() => void confirm()}>
              Restore ledger</button>}
          <button type="button" disabled={saving} onClick={() => { setPreview(null); setError(""); }}>Cancel preview</button>
        </div>
      </section>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
