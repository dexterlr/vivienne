"use client";

import { LocalAnchor } from "@/LocalLink";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { isNewsBriefId, type DailyBrief } from "@/lib/codexforge/trading-research/daily-brief-types";
import { MAX_THESIS_LENGTH, type SavedHypothesis } from "@/lib/codexforge/trading-research/hypothesis-types";
import type { ReplayResult, ReplayRule } from "@/lib/codexforge/trading-research/hypothesis-replay";
import { REPLAY_FIXTURE_VERSION, REPLAY_METHOD_VERSION } from "@/lib/codexforge/trading-research/hypothesis-replay-version";
import chat from "@/lib/codexforge/jarvis-chat/components/JarvisChatPanel.module.css";
import market from "./TradingMarketScan.module.css";
import styles from "./BriefResearch.module.css";

const pounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const signedPounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", signDisplay: "exceptZero" });
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const timestamp = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short", timeZone: "Europe/London",
});
const ruleNames = { momentum: "Momentum", pullback: "Pullback" };
const money = (pence: number) => pounds.format(pence / 100);
const day = (iso: string) => date.format(new Date(iso));
const at = (iso: string) => timestamp.format(new Date(iso));

function Performance({ name, account }: { name: string; account: ReplayResult["strategy"] }) {
  return <section className={styles.score}>
    <h6>{name}</h6>
    <p><strong>{money(account.endingPence)}</strong> closing cash</p>
    <p>Net change {signedPounds.format(account.netPence / 100)} · Fees {money(account.feesPence)}</p>
    <details>
      <summary>Trade details ({account.fills.length})</summary>
      {account.fills.length === 0 ? <p>Stayed in cash throughout evaluation.</p> :
        <ol>{account.fills.map(fill => <li key={fill.date + fill.side}>
          <time dateTime={fill.date}>{day(fill.date)}</time> · {fill.side === "buy" ? "Bought" : "Sold"} {fill.quantity} shares at {money(fill.pricePence)}.
          {" "}Fee {money(fill.feePence)}. Cash after trade {money(fill.cashAfterPence)}.
          {fill.signalDate && <> Signal from {day(fill.signalDate)}.</>}
        </li>)}</ol>}
    </details>
  </section>;
}

function ReplayReport({ result }: { result: ReplayResult }) {
  const gaps = result.observations.filter(row => row.status !== "fresh");
  return <section className={styles.group} aria-label="Replay result">
    <h5 className={chat.sectionTitle}>Held-out replay</h5>
    <p>Fictional prices for {result.instrument}. Both rules started with {money(result.startingPence)} and paid {money(result.feePence)} per trade.</p>
    <p>Training ran from {day(result.training.start)} to {day(result.training.end)}. Its typical price move set the entry threshold at {money(result.thresholdPence)}.
      {" "}Evaluation ran from {day(result.evaluation.start)} to {day(result.evaluation.end)}.</p>
    <div className={styles.scores}>
      <Performance name={ruleNames[result.rule]} account={result.strategy} />
      <Performance name="Buy and hold" account={result.baseline} />
    </div>
    <p><strong>{result.excessPence === 0 ? "Matched buy and hold" :
      `${money(Math.abs(result.excessPence))} ${result.excessPence > 0 ? "ahead of" : "behind"} buy and hold`}</strong> after fees on this fixture.</p>
    <p>{gaps.length ? `The replay skipped ${gaps.map(row => day(row.date) + " (" + row.status + ")").join(", ")}.` : "Every fixture quote was fresh."}</p>
    <p>Every brief and revision reuses these fictional prices. An edit after seeing this result tests the idea again on data you have already seen.</p>
    <details>
      <summary>Fixture prices and method</summary>
      <p>Price series {result.fixtureVersion} · Method {result.methodVersion}. Dates are illustrative calendar days relative to the brief.
        {" "}Training uses the median absolute change between adjacent fresh quotes. The entry needs a fresh signal and a fresh quote at the following close.
        {" "}Each rule buys as many whole shares as its cash covers after fees. Buy and hold enters at the first evaluation close. Both sell any shares at the final close.</p>
      <table className={styles.prices}>
        <caption>Fictional daily closes in GBP</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Period</th><th scope="col">Price</th><th scope="col">Status</th></tr></thead>
        <tbody>{result.observations.map(row => <tr key={row.date}>
          <th scope="row"><time dateTime={row.date}>{day(row.date)}</time></th><td>{row.period}</td>
          <td>{row.pricePence === null ? "—" : money(row.pricePence)}</td><td>{row.status}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </section>;
}

type Draft = { thesis: string | null; sourceUrl: string | null; rule: ReplayRule; parentId: string | null };

function emptyDraft(brief: DailyBrief): Draft {
  return { thesis: null, sourceUrl: brief.headlines[0]?.url ?? null, rule: "momentum", parentId: null };
}

function researchHashId() {
  const fragment = window.location.hash.slice(1);
  const id = fragment.startsWith("research-") ? fragment.slice("research-".length) : null;
  return isNewsBriefId(id) ? id : null;
}

function ResearchWorkspace({ brief, initialId }: { brief: DailyBrief; initialId: string | null }) {
  const endpoint = `/api/codexforge/trading-research/briefs/${brief.id}/hypotheses`;
  const conversations = useSearchParams().getAll("conversation");
  const permalinkQuery = new URLSearchParams({ brief: brief.id });
  if (conversations.length === 1 && /^[a-f0-9]{24}$/.test(conversations[0])) permalinkQuery.set("conversation", conversations[0]);
  const [items, setItems] = useState<SavedHypothesis[] | null>(null);
  const [activeId, setActiveId] = useState(initialId);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(brief));
  const [pending, setPending] = useState<"save" | "replay" | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const pendingRequest = useRef(false);
  const saveAttempt = useRef<{ body: string; id: string } | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const detail = useRef<HTMLHeadingElement>(null);
  const selected = items?.find(item => item.id === activeId);
  const canReplay = selected?.fixtureVersion === REPLAY_FIXTURE_VERSION && selected.methodVersion === REPLAY_METHOD_VERSION;
  const headline = brief.headlines.find(item => item.url === draft.sourceUrl);
  const premise = headline ? `The ${headline.source} release on ${day(headline.publishedAt)}` : `The ${day(brief.date)} brief`;
  const suggested = `${premise} prompted me to test whether buying after a ${draft.rule === "momentum" ? "rise" : "fall"} beats buying and holding after fees.`;
  const thesis = draft.thesis ?? suggested;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.items)) throw new Error(data.error ?? "Could not load saved hypotheses.");
        if (!controller.signal.aborted) {
          setItems(data.items);
          setError("");
        }
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Could not load saved hypotheses.");
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, retry]);

  useEffect(() => {
    if (initialId && selected?.id === initialId) detail.current?.focus();
  }, [initialId, selected?.id]);

  function selectItem(id: string) {
    setActiveId(id);
    setError("");
    requestAnimationFrame(() => detail.current?.focus());
  }

  function edit(item?: SavedHypothesis) {
    setDraft(item ? { thesis: item.thesis, sourceUrl: item.sourceUrl, rule: item.rule, parentId: item.id } : emptyDraft(brief));
    setActiveId(null);
    setError("");
    requestAnimationFrame(() => editor.current?.focus());
  }

  async function commit(action: "save" | "replay") {
    if (pendingRequest.current) return;
    const fields = { thesis: thesis.trim(), sourceUrl: draft.sourceUrl, rule: draft.rule, parentId: draft.parentId };
    if ((action === "replay" && !selected) || (action === "save" && !fields.thesis)) return;
    pendingRequest.current = true;
    setPending(action);
    setError("");
    try {
      let body;
      if (action === "save") {
        const identity = JSON.stringify(fields);
        if (saveAttempt.current?.body !== identity) saveAttempt.current = { body: identity, id: crypto.randomUUID() };
        body = { action, id: saveAttempt.current.id, ...fields };
      } else {
        body = { action, id: activeId };
      }
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The research request failed. Try again.");
      const saved: SavedHypothesis = data.item;
      if (saved?.id !== body.id || saved.briefId !== brief.id) throw new Error("The saved version did not match this request.");
      setItems(old => action === "save" ? [saved, ...(old ?? []).filter(item => item.id !== saved.id)] :
        (old ?? []).map(item => item.id === saved.id ? saved : item));
      saveAttempt.current = null;
      selectItem(saved.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the research. Try again.");
    } finally {
      pendingRequest.current = false;
      setPending(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void commit("save");
  }

  return <section className={styles.workspace} aria-label="Brief research">
    <h4 className={chat.sectionTitle}>Brief research</h4>
    {error && <p role="alert" className={chat.errorNotice}>{error}</p>}
    {!items ? error ? <button className={chat.secondaryButton} onClick={() => setRetry(n => n + 1)}>Retry loading hypotheses</button>
      : <p role="status">Opening saved hypotheses…</p> : <>
      {items.length > 0 && <section className={styles.group}>
        <h5 className={chat.sectionTitle}>Saved versions</h5>
        <ul className={styles.history}>{items.map(item => <li key={item.id}>
          <button type="button" className={styles.version} disabled={!!pending} aria-current={item.id === activeId || undefined}
            onClick={() => selectItem(item.id)}>{item.thesis}</button>
          <span>{at(item.savedAt)} · {ruleNames[item.rule]}{item.result && " · Replay saved"}</span>
        </li>)}</ul>
      </section>}
      {activeId && !selected && <p role="alert">That version could not be found for this brief.</p>}
      {selected ? <article id={`research-${selected.id}`} className={styles.group}>
        <h5 ref={detail} tabIndex={-1} className={chat.sectionTitle}>Saved hypothesis</h5>
        <p className={styles.thesis}>{selected.thesis}</p>
        <p>{ruleNames[selected.rule]} · Saved <time dateTime={selected.savedAt}>{at(selected.savedAt)}</time>
          {selected.parentId && " · Edited version"}</p>
        {selected.sourceUrl ? <p>Brief source · <LocalAnchor className={market.source} target="_blank" rel="noreferrer"
          href={selected.sourceUrl}>{selected.sourceTitle}</LocalAnchor></p> : <p>This brief had no headline to cite.</p>}
        <dl className={styles.versions}>
          <dt>Fixture version</dt><dd>{selected.fixtureVersion ?? "Unrecorded"}</dd>
          <dt>Method version</dt><dd>{selected.methodVersion ?? "Unrecorded"}</dd>
        </dl>
        {!selected.result && (canReplay ? <p>Only the earlier prices set the entry threshold. Later prices are reserved for evaluation.
          {" "}Every brief and revision repeats this fictional scenario.</p> :
          <p>This saved version requires an unavailable fixture or method. Choose <strong>Edit as new version</strong> to test the idea with the current versions.</p>)}
        <div className={chat.buttonRow}>
          {!selected.result && canReplay && <button type="button" disabled={!!pending} className={chat.primaryButton} onClick={() => void commit("replay")}>
            {pending === "replay" ? "Running replay…" : "Run held-out replay"}</button>}
          <button type="button" disabled={!!pending} className={chat.secondaryButton} onClick={() => edit(selected)}>Edit as new version</button>
          <button type="button" disabled={!!pending} className={chat.secondaryButton} onClick={() => edit()}>New hypothesis</button>
        </div>
        {selected.result && <ReplayReport result={selected.result} />}
        <LocalAnchor className={market.source} href={`/jarvis-trading?${permalinkQuery}#research-${selected.id}`}>Link to this version</LocalAnchor>
      </article> : <form className={styles.group} onSubmit={submit}>
        <h5 className={chat.sectionTitle}>{draft.parentId ? "Edit a new version" : "Draft hypothesis"}</h5>
        <div className={styles.field}>
          <label htmlFor="research-source">Brief source</label>
          <select id="research-source" className={chat.select} value={draft.sourceUrl ?? ""} disabled={!!pending || !brief.headlines.length}
            onChange={e => setDraft({ ...draft, sourceUrl: e.target.value || null })}>
            {brief.headlines.map(item => <option key={item.url} value={item.url}>{item.source} · {item.title}</option>)}
            {!brief.headlines.length && <option value="">No headline in this brief</option>}
          </select>
        </div>
        {headline && <LocalAnchor className={market.source} href={headline.url} target="_blank" rel="noreferrer">{headline.title}</LocalAnchor>}
        <div className={styles.field}>
          <label htmlFor="research-rule">Replay rule</label>
          <select id="research-rule" className={chat.select} value={draft.rule} disabled={!!pending}
            onChange={e => setDraft({ ...draft, rule: e.target.value as ReplayRule })}>
            <option value="momentum">Momentum · enter after a rise</option><option value="pullback">Pullback · enter after a fall</option>
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="research-thesis">Hypothesis</label>
          <textarea id="research-thesis" ref={editor} className={chat.textarea} value={thesis} maxLength={MAX_THESIS_LENGTH} required disabled={!!pending}
            onChange={e => setDraft({ ...draft, thesis: e.target.value })} />
        </div>
        <p>Your hypothesis records why you chose this test. The replay executes the selected rule on one fictional share.
          {" "}Earlier prices set a typical daily move. During evaluation, the rule waits for a {draft.rule === "momentum" ? "rise" : "fall"} of at least that size,
          buys at the next fresh scheduled close if available, and holds until the final close.
          {" "}Buy and hold enters at the first evaluation close. Both start with £100 and pay 25p per trade.</p>
        <p>All briefs and versions reuse the same fictional prices. Once you’ve seen an outcome, editing the rule tests it on familiar data.</p>
        <div className={chat.buttonRow}>
          <button type="submit" disabled={!!pending || !thesis.trim()} className={chat.primaryButton}>
            {pending === "save" ? "Saving hypothesis…" : "Save hypothesis"}</button>
          {draft.parentId && <button type="button" disabled={!!pending} className={chat.secondaryButton}
            onClick={() => draft.parentId && selectItem(draft.parentId)}>Cancel edit</button>}
        </div>
      </form>}
    </>}
  </section>;
}

export function BriefResearch({ brief }: { brief: DailyBrief }) {
  const [opened, setOpened] = useState(false);
  const [linkedId, setLinkedId] = useState<string | null>(null);
  useEffect(() => {
    function followLink() {
      const id = researchHashId();
      if (id) {
        setLinkedId(id);
        setOpened(true);
      }
    }
    followLink();
    window.addEventListener("hashchange", followLink);
    return () => window.removeEventListener("hashchange", followLink);
  }, []);
  return opened ? <ResearchWorkspace key={linkedId ?? brief.id} brief={brief} initialId={linkedId} /> :
    <div><button type="button" className={chat.secondaryButton} onClick={() => setOpened(true)}>Research this brief</button></div>;
}
