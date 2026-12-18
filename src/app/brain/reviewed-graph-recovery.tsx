"use client";

import { useMemo, useRef, useState } from "react";
import type { CodexForgeBrainGraph } from "@/lib/codexforge/brain/graph/types";
import { exportReviewedGraphs, previewReviewedGraph, readReviewedGraphFile, recoverReviewedGraph, recoveryBlocker } from "@/lib/codexforge/brain/graph/reviewed-graph-copy";
import styles from "./brain.module.css";

type SavePicker = (options: {
  id: string; suggestedName: string; types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable(): Promise<FileSystemWritableFileStream> }>;
type PreviewFile = { name: string; records: ReturnType<typeof readReviewedGraphFile> };

function message(error: unknown) {
  return error instanceof Error ? error.message : "The browser could not complete this action.";
}

export function ReviewedGraphRecovery({ onRecovered }: { onRecovered: (graph: CodexForgeBrainGraph) => void }) {
  const [file, setFile] = useState<PreviewFile | null>(null);
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const record = file?.records[index];
  const preview = useMemo(() => {
    if (!record) return null;
    try { return { graph: previewReviewedGraph(record) }; }
    catch (error) { return { error: message(error) }; }
  }, [record]);
  const graph = preview?.graph;
  const blocked = graph ? recoveryBlocker() : null;

  async function saveCopy() {
    setStatus("");
    setBusy(true);
    try {
      const blob = exportReviewedGraphs();
      const filename = "reviewed-graph-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
      const browser = window as Window & { showSaveFilePicker?: SavePicker };
      if (browser.showSaveFilePicker) {
        const handle = await browser.showSaveFilePicker({ id: "reviewed-graph-copy", suggestedName: filename,
          types: [{ description: "Reviewed graph JSON", accept: { "application/json": [".json"] } }] });
        const stream = await handle.createWritable();
        try { await stream.write(blob); await stream.close(); }
        catch (error) { await stream.abort().catch(() => undefined); throw error; }
        setStatus("Graph copy saved.");
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        setStatus("Download started. Keep the JSON file in your private backup folder.");
      }
    } catch (error) {
      setStatus(error instanceof DOMException && error.name === "AbortError" ? "Save cancelled." : message(error));
    } finally { setBusy(false); }
  }

  async function openCopy(chosen: File) {
    const current = ++request.current;
    setFile(null);
    setIndex(0);
    setStatus("Reading copy…");
    try {
      if (chosen.size > 64 * 1024 * 1024) throw new Error("Choose a reviewed graph JSON file under 64 MB.");
      const records = readReviewedGraphFile(await chosen.text());
      if (current === request.current) { setFile({ name: chosen.name, records }); setStatus(""); }
    } catch (error) { if (current === request.current) setStatus(message(error)); }
  }

  async function approve() {
    if (!record || !graph || blocked || busy) return;
    setBusy(true);
    try {
      onRecovered(await recoverReviewedGraph(record, true));
      setFile(null);
      setStatus("Graph recovered in this browser profile.");
    } catch (error) { setStatus(message(error)); }
    finally { setBusy(false); }
  }

  return <section className={styles.notice} aria-label="Reviewed graph backup">
    <strong>Private graph copy</strong>
    <div className={styles.sourcePicker}>
      <button type="button" disabled={busy} onClick={saveCopy}>Save graph copy</button>
      <label className={styles.fileButton}>Preview a copy
        <input type="file" accept=".json,application/json" disabled={busy}
          onChange={event => {
            const chosen = event.target.files?.[0];
            event.target.value = "";
            if (chosen) void openCopy(chosen);
          }} />
      </label>
    </div>
    {file && <div className={styles.preview}>
      <strong>Preview · {file.name}</strong>
      {file.records.length > 1 && <label>Graph in this file <select value={index} disabled={busy}
        onChange={event => { setIndex(Number(event.target.value)); setStatus(""); }}>
        {file.records.map((item, i) => <option key={item.key} value={i}>{i === 0 ? "Current graph" : "Legacy graph"}</option>)}
      </select></label>}
      {preview?.error && <p role="alert">{preview.error}</p>}
      {graph && <>
        <p>{graph.nodes.length} {graph.nodes.length === 1 ? "node" : "nodes"} · {graph.edges.length} {graph.edges.length === 1 ? "relationship" : "relationships"}</p>
        <details><summary>Inspect nodes and relationships</summary>
          <ul>{graph.nodes.slice(0, 30).map(node => <li key={node.id}>{node.data.label} · <code>{node.id}</code></li>)}</ul>
          <ul>{graph.edges.slice(0, 30).map(edge => <li key={edge.id}><code>{edge.id}</code> · {edge.from} → {edge.to} · {edge.kind}</li>)}</ul>
          {(graph.nodes.length > 30 || graph.edges.length > 30) && <p>Showing up to 30 of each.</p>}
        </details>
        <p>{blocked ?? "Approval saves this graph in this browser profile."}</p>
      </>}
      <div className={styles.sourcePicker}>
        {graph && <button type="button" disabled={!!blocked || busy} onClick={approve}>Approve recovery</button>}
        <button type="button" disabled={busy} onClick={() => { setFile(null); setStatus(""); }}>Close preview</button>
      </div>
    </div>}
    {status && <p role="status">{status}</p>}
  </section>;
}
