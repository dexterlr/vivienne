import { LocalAnchor } from "@/LocalLink";
import { useEffect, useRef, useState } from "react";
import { jobs, type Output } from "@/lib/codexforge/local-jobs/analysis";
import { readResult, removeResult, type Saved } from "@/lib/codexforge/local-jobs/history";
import s from "./jobs.module.css";

export type ResultRow = Saved & { temporary?: Output };

function OutputView({ output }: { output: Output }) {
  const download = useRef<HTMLAnchorElement>(null);
  const preview = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const blob = output.image ?? new Blob([output.text], { type: "text/plain;charset=utf-8" });
    const link = URL.createObjectURL(blob);
    if (download.current) download.current.href = link;
    if (preview.current) preview.current.src = link;
    return () => URL.revokeObjectURL(link);
  }, [output]);

  return <div className={s.output}>
    {output.image && <figure>
      {/* This is a local, temporary blob URL. It must not go through an image server. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={preview} alt="Bar chart in input order. Exact values follow." />
    </figure>}
    <LocalAnchor ref={download} download={output.image ? "local-chart.png" : "local-result.txt"}>
      {output.image ? "Download PNG" : "Download text"}
    </LocalAnchor>
    <pre tabIndex={0} aria-label={output.image ? "Chart values" : "Result text"}>{output.text}</pre>
  </div>;
}

export default function Result({ item, onRemove }: { item: ResultRow; onRemove: () => void }) {
  const [output, setOutput] = useState<Output>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function toggle() {
    setError("");
    setConfirm(false);
    if (output) { setOutput(undefined); return; }
    setBusy(true);
    try {
      const result = item.temporary ?? await readResult(item.id);
      if (result) setOutput(result);
      else setError("Result no longer available. Refresh to update this list.");
    } catch {
      setError("Couldn’t open the local result. Check browser storage and try again.");
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      if (!item.temporary) await removeResult(item.id);
      onRemove();
    } catch {
      setError("Couldn’t remove the result. Try again.");
      setBusy(false);
    }
  }
  return <li>
    <div className={s.row}>
      <div className={s.info}>
        <h3>{item.title}</h3>
        <p>{jobs[item.kind]} · {item.summary}</p>
        <small>{item.temporary ? "Not saved · download before leaving" : "Saved here"} · {new Date(item.finished).toLocaleString()}</small>
      </div>
      <button type="button" disabled={busy} onClick={toggle} aria-expanded={!!output}
        aria-label={(output ? "Close " : "Open ") + item.title}>{output ? "Close" : "Open"}</button>
    </div>
    {item.temporary && !output && <p role="alert">Storage unavailable. This result is only in this tab.</p>}
    {error && <p role="alert">{error}</p>}
    {output && <>
      <OutputView output={output} />
      {confirm ? <div className={s.row}>
        <span>Remove this result from this browser?</span>
        <button type="button" onClick={() => setConfirm(false)} disabled={busy}>Keep</button>
        <button type="button" onClick={remove} disabled={busy}>Confirm removal</button>
      </div> : <button type="button" onClick={() => setConfirm(true)}>Remove result</button>}
    </>}
  </li>;
}
