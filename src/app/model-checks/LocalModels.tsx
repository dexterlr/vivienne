"use client";

import { useState } from "react";
import Link from "@/LocalLink";
import s from "./model-checks.module.css";

type Result = {
  state: "cloud" | "local" | "unavailable";
  models: { name: string; state: "ready" | "missing" | "unverified" }[];
};
const outcomes = {
  ready: "Verified on this PC",
  missing: "Not installed",
  unverified: "Could not verify this copy",
};

export function LocalModels() {
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<Result | null>(null);
  async function check() {
    setChecking(true);
    setReport(null);
    try {
      const res = await fetch("/api/codexforge/model-availability", {
        method: "POST", headers: { "X-Vivienne-Check": "models", "Content-Type": "application/json" },
        body: "{}", mode: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) throw new Error();
      const next: Result = await res.json();
      if (!["local","cloud","unavailable"].includes(next.state) || !Array.isArray(next.models)) throw new Error();
      setReport(next);
    } catch {
      setReport({ state: "unavailable", models: [] });
    } finally {
      setChecking(false);
    }
  }
  return <section className={s.panel} aria-labelledby="local-models">
    <div className={s.line}>
      <h2 id="local-models">Ollama on this PC</h2>
      <div className={s.examples}>
        <button type="button" disabled={checking} onClick={check}>
          {checking ? "Checking…" : "Check my models"}
        </button>
      </div>
    </div>
    <div role="status" aria-live="polite" aria-atomic="true">
      {checking && <p>Checking local settings…</p>}
      {!report && !checking && <p>Check whether the models for chat and website projects are ready. This sends no question and downloads nothing.</p>}
      {report?.state === "unavailable" && <p>Couldn’t reach or verify Ollama. Open Ollama on this PC, turn off cloud features and restart Ollama. Then check again.</p>}
      {report?.state === "cloud" && <p>Local-only mode isn’t confirmed. Turn off cloud features in Ollama, restart it and check again. AI replies are blocked until then.</p>}
      {report?.state === "local" && <>
        <p>Cloud features are off.</p>
        <dl>{report.models.map(model => <div key={model.name}>
          <dt>{model.name === "gpt-oss:120b" ? "Chat" : "Website projects"} · {model.name}</dt>
          <dd>{outcomes[model.state]}</dd>
        </div>)}</dl>
        {report.models.some(m => m.state !== "ready") &&
          <p>For missing models, use model setup in the installer. A changed or remote model stays blocked. Check the version before reinstalling.</p>}
        {report.models.some(m => m.state === "ready" && m.name === "gpt-oss:120b") &&
          <p><Link href="/jarvis">Open Vivienne Chat →</Link></p>}
      </>}
    </div>
  </section>;
}
