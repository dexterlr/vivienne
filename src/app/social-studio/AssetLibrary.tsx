"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useRef, useState, type FormEvent } from "react";
import type { BankVersionInput, LibraryKind, LibraryVersion } from "@/lib/codexforge/social-library/types";
import type { ProductionView, SocialStudioCollection } from "@/lib/codexforge/social-studio/production-types";
import { libraryHref, productionHref, studioEndpoint, studioRequest, useStudioRead } from "./studio-client";
import styles from "./SocialStudio.module.css";
import { LookShelf } from "./lookbook/LookShelf";

const libraryEndpoint = "/api/codexforge/social-library";
const titles = { character: "Character library", scene: "Scene library" };
const labels: Record<string, string> = { name: "Character name", appearance: "Appearance", wardrobe: "Wardrobe", action: "Action",
  setting: "Setting", description: "Scene description", timeOfDay: "Time of day", lighting: "Lighting" };

function LibraryReadState({error, reload}: {error: string; reload: ()=>void}) {
  return error ? <div className={styles.stack}><p role="alert">{error}</p>
    <div><button type="button" className={styles.secondary} onClick={reload}>Try again</button></div></div>
    : <p role="status">Reading the library…</p>;
}

function Preview({ entry, small = false }: { entry: LibraryVersion; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  const preview = entry.preview;
  if (!preview || failed) return small ? null : <p className={styles.note}>{failed ? "The saved preview couldn’t be opened." : "No preview was saved with this version."}</p>;
  const href = "/api/codexforge/social-previews/" + encodeURIComponent(entry.source.productionId) + "/" + entry.kind + "/" + encodeURIComponent(preview.id);
  if (preview.kind === "video") return small ? <span className={styles.meta}>Video preview</span> :
    <video className={styles.player} src={href} controls preload="metadata" aria-label={entry.name + " design preview"} onError={() => setFailed(true)} />;
  return (
    // Registered private media is displayed directly by the loopback-only preview route.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={href} alt={small ? "" : entry.name + " design preview"} className={small ? styles.thumb : styles.imagePreview} loading="lazy" onError={() => setFailed(true)} />
  );
}

function titleOf(entry: LibraryVersion) { return entry.name + " · v" + entry.version; }
function approvalLabel(entry: LibraryVersion) { return entry.approval === "approved" ? "Approved at source" : "Draft design"; }

export function AssetLibrary({ kind, asset, version, productions, reloadProductions }: {
  kind: LibraryKind; asset?: string; version?: number; productions?: SocialStudioCollection["productions"]; reloadProductions: () => void;
}) {
  const detail = asset !== undefined;
  const path = detail ? libraryEndpoint + "/" + encodeURIComponent(asset) + "/" + version : libraryEndpoint;
  const read = useStudioRead<{ versions?: LibraryVersion[]; version?: LibraryVersion }>(path);
  const entry = detail ? read.data?.version : undefined;
  return <section className={styles.panel} aria-label={titles[kind]}>
    <div className={styles.row}>
      <h1>{detail && entry?.kind === kind ? titleOf(entry) : titles[kind]}</h1>
      {detail && <Link className={styles.textLink} href={libraryHref(kind)}>Back to {titles[kind].toLowerCase()}</Link>}
    </div>
    {read.error || !read.data ? <LibraryReadState error={read.error} reload={read.reload} /> : detail ?
      entry?.kind === kind ? <div className={styles.stack}>
        <p>{approvalLabel(entry)} · Saved <time dateTime={entry.savedAt}>{new Date(entry.savedAt).toLocaleString()}</time></p>
        <Preview entry={entry} />
        <dl className={styles.stack}>{Object.entries(entry.settings).filter(([,value]) => value && value !== "unspecified").map(([key, value]) =>
          <div key={key}><dt className={styles.meta}>{labels[key] ?? key}</dt><dd className={styles.copy}>{value}</dd></div>)}</dl>
        <div><Link href={productionHref(entry.source.productionId)} className={styles.textLink}>Source production</Link>
          <p className={styles.meta}>Brief revision {entry.source.productionRevision} · Design revision {entry.source.designRevision}</p></div>
        {entry.sourceBundleHref === libraryEndpoint + "/" + entry.assetId + "/" + entry.version + "/source" && <div>
          <LocalAnchor className={styles.secondary} href={entry.sourceBundleHref} download>Download editable Unreal source</LocalAnchor>
        </div>}
        {productions ? <UseVersion entry={entry} productions={productions} reloadProductions={reloadProductions} /> :
          <p className={styles.note}>The list of destination briefs must be available to apply this version.</p>}
      </div> : <p role="alert">This version belongs to a different library.</p>
      : <LibraryList kind={kind} entries={read.data.versions ?? []} />}
    {!detail && <LookShelf key={kind} kind={kind} />}
    {detail && entry?.kind === kind && entry.assetId === asset && entry.version === version &&
      <LookShelf key={entry.assetId + ":" + entry.version} kind={kind} entry={entry} />}
  </section>;
}

function LibraryList({ kind, entries }: { kind: LibraryKind; entries: LibraryVersion[] }) {
  const selected = entries.filter(e => e.kind === kind);
  if (!selected.length) return <p className={styles.note}>Open a saved brief and choose <strong>Save to library</strong> to bank your first {kind}.</p>;
  return <ul className={styles.list}>{selected.map(e => <li key={e.assetId + ":" + e.version}>
    <Link className={styles.libraryLink} href={libraryHref(kind, e)}><Preview entry={e} small />
      <span><strong>{titleOf(e)}</strong><br/><span className={styles.meta}>{approvalLabel(e)}</span></span>
    </Link>
  </li>)}</ul>;
}

function UseVersion({ entry, productions, reloadProductions }: {
  entry: LibraryVersion; productions: SocialStudioCollection["productions"]; reloadProductions: () => void;
}) {
  const [id, choose] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ProductionView>();
  const guard = useRef(false);
  const selected = productions.find(p => p.id === id);
  const choices = productions.filter(p => p.status === "planned" && p.id !== entry.source.productionId);
  async function apply(event: FormEvent) {
    event.preventDefault();
    if (guard.current || !selected) return;
    guard.current = true; setBusy(true); setError("");
    try {
      const reply = await studioRequest<{ production: ProductionView }>(studioEndpoint + "/" + selected.id, "POST", {
        action: "use_library_asset", expectedRevision: selected.revision, stage: entry.kind, assetId: entry.assetId, version: entry.version,
      });
      setResult(reply.production); reloadProductions();
    } catch(e) { setError(e instanceof Error ? e.message : "The design couldn’t be applied."); reloadProductions(); }
    finally { guard.current = false; setBusy(false); }
  }
  return <form className={styles.panel} onSubmit={apply}>
    <h2>Reuse this {entry.kind}</h2>
    {choices.length > 0 ? <>
      <label className={styles.field}>Use in production
        <select required value={id} disabled={busy} onChange={e => { choose(e.target.value); setResult(undefined); setError(""); }}>
          <option value="">Choose a destination brief</option>
          {choices.map(p => <option key={p.id} value={p.id}>{p.title || "Untitled brief"} · {p.id.slice(0,8)}</option>)}
        </select></label>
      {selected && <p className={styles.note}>Replace the {entry.kind} settings in <strong>{selected.title}</strong> with version {entry.version}. Review them in that production before its final handoff.</p>}
      <div><button type="submit" className={styles.primary} disabled={busy || !selected || Boolean(result)}>{busy ? "Applying…" : "Apply this version"}</button></div>
    </> : <p><Link className={styles.textLink} href="/social-studio?new=post">Start another draft</Link> to reuse this version.</p>}
    {error && <p role="alert">{error}</p>}
    {result && <div role="status">Applied to <Link className={styles.textLink} href={productionHref(result.id)}>{result.brief.title || "Untitled brief"}</Link>.</div>}
  </form>;
}

export function BankDesign({ production }: { production: ProductionView }) {
  const [opened, setOpened] = useState(false);
  return <details className={styles.panel} onToggle={e => setOpened(e.currentTarget.open)}>
    <summary className={styles.summary}>Save to library</summary>
    {opened && <BankForm production={production} />}
  </details>;
}

function BankForm({ production }: { production: ProductionView }) {
  const read = useStudioRead<{ versions: LibraryVersion[] }>(libraryEndpoint);
  const [kind, setKind] = useState<LibraryKind>("character");
  const [assetId, setAsset] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<LibraryVersion>();
  const guard = useRef(false);
  const attempt = useRef({ payload: "", key: "" });
  const latest = new Map<string, LibraryVersion>();
  for (const item of read.data?.versions ?? []) {
    if (item.kind === kind && item.version > (latest.get(item.assetId)?.version ?? 0)) latest.set(item.assetId, item);
  }
  async function bank(event: FormEvent) {
    event.preventDefault();
    if (guard.current || !name.trim()) return;
    const target = latest.get(assetId);
    if (assetId && !target) return;
    const data = { productionId: production.id, expectedRevision: production.revision, kind, name: name.trim() };
    const payload = JSON.stringify([data, target?.assetId, target?.version]);
    if (attempt.current.payload !== payload) attempt.current = {payload, key:crypto.randomUUID().replaceAll("-","")};
    const base = {...data, requestKey: attempt.current.key};
    const body: BankVersionInput = target ? {...base, assetId: target.assetId, expectedLatestVersion: target.version} : base;
    guard.current = true; setBusy(true); setError(""); setSaved(undefined);
    try {
      const reply = await studioRequest<{version: LibraryVersion}>(libraryEndpoint, "POST", body);
      setSaved(reply.version); read.reload();
    } catch(e) { setError(e instanceof Error ? e.message : "The version couldn’t be saved."); }
    finally { guard.current = false; setBusy(false); }
  }
  return <form className={styles.stack} onSubmit={bank}>
    <p className={styles.note}>Save a reusable version of this production’s settings and its review evidence.</p>
    <fieldset className={styles.stack} disabled={busy}>
      <label className={styles.field}>Design to save<select value={kind} onChange={e => { setKind(e.target.value as LibraryKind); setAsset(""); setSaved(undefined); setError(""); }}>
        <option value="character">Character</option><option value="scene">Scene</option>
      </select></label>
      <label className={styles.field}>Library entry<select value={assetId} onChange={e => { setAsset(e.target.value); setSaved(undefined); }}>
        <option value="">New library entry</option>{Array.from(latest.values(), v => <option key={v.assetId} value={v.assetId}>{titleOf(v)} · {v.assetId.slice(0,8)}</option>)}
      </select></label>
      <label className={styles.field}>Version name<input required maxLength={120} value={name} onChange={e => { setName(e.target.value); setSaved(undefined); }} /></label>
      {read.error && <LibraryReadState error={read.error} reload={read.reload} />}
      <div><button className={styles.primary} type="submit" disabled={!read.data || !!read.error || !!saved || !name.trim()}>{busy ? "Saving…" : "Save version"}</button></div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {saved && <p role="status">{titleOf(saved)} saved. <Link className={styles.textLink} href={libraryHref(saved.kind,saved)}>Open saved version</Link></p>}
  </form>;
}
