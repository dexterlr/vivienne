"use client";
import { tikTokAudiences } from "@/lib/codexforge/social-accounts/tiktok-visibility";

import Link from "@/LocalLink";
import { useRef, useState, useSyncExternalStore } from "react";
import type { ManagerItem, ManagerCollection } from "@/lib/codexforge/social-manager/types";
import { validPublicPostUrl } from "@/lib/codexforge/social-studio/social-studio";
import { platformLabel, productionHref, studioRequest, StudioRequestError, useStudioRead } from "../studio-client";
import { ComposePost, managerEndpoint, type DraftPayload, type DraftSource } from "./ComposePost";
import { SocialAccountsPanel } from "@/lib/codexforge/social-accounts/SocialAccountsPanel";
import { accountProviders } from "@/lib/codexforge/social-accounts/account-status";
import { Results, postTitle } from "./Results";
import { DraftVideo } from "./DraftVideo";
import s from "./Manager.module.css";

const stateLabels: Record<ManagerItem["state"], string> = { draft:"Draft", approved:"Approved locally", published_manually:"Recorded manually",
  delivery_reserved:"Delivery reserved", delivery_pending:"Submitted · not confirmed", delivery_uncertain:"Delivery unconfirmed", published_by_provider:"Platform confirmed" };
const sections = ["Drafts / Queue","Results","Accounts"] as const;

function observeReturn(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

function accountReturn() {
  // The callback carries only the provider. It never proves which account, or that sign-in worked.
  return accountProviders.find(provider => window.location.search === "?accounts=" + provider) ?? null;
}
function selectedDraft() {
  const id = new URLSearchParams(window.location.search).get("draft");
  return id && /^[0-9a-f]{64}$/u.test(id) ? id : "";
}

export function SocialManager() {
  const queue = useStudioRead<ManagerCollection>(managerEndpoint);
  const returned = useSyncExternalStore(observeReturn, accountReturn, () => null);
  const [section,setSection] = useState<typeof sections[number] | null>(null);
  const tab = section ?? (returned ? "Accounts" : "Drafts / Queue");
  const [editor,setEditor] = useState<ManagerItem | "new" | null>(null);
  const requested = useSyncExternalStore(observeReturn, selectedDraft, () => "");
  const [choice, setChoice] = useState<string | null>(null);
  const first = queue.data?.items[0];
  const review = choice ?? (requested || (first?.state === "draft" && first.source.kind === "production" && first.source.clip ? first.id : ""));
  function setReview(id: string) {
    setChoice(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("draft", id);
    else url.searchParams.delete("draft");
    window.history.replaceState(null, "", url);
  }
  const [notice,setNotice] = useState("");
  const create = useRef<HTMLButtonElement>(null);
  function closeEditor() { setEditor(null); requestAnimationFrame(() => create.current?.focus()); }
  function received(item: ManagerItem) {
    queue.setData(prev => ({items:[item,...(prev?.items ?? []).filter(p => p.id !== item.id)], suggestions:prev?.suggestions ?? []}));
    queue.reload();
  }
  async function mutation(url: string, method: "PATCH" | "POST", body: object) {
    try { return (await studioRequest<{item:ManagerItem}>(url,method,body)).item; }
    catch (e) {
      if (e instanceof StudioRequestError && e.status === 409) {
        queue.reload();
        setNotice("The server did not apply that change. Review the current saved version.");
        throw Error(e.message + " Check the latest queue before trying again.");
      }
      throw e;
    }
  }
  async function record(item: ManagerItem, body: object) {
    const updated = await mutation(managerEndpoint + "/" + encodeURIComponent(item.id), "POST", {expectedRevision:item.revision,...body});
    received(updated);
    if ("action" in body && body.action === "approve") setNotice("Approved locally. Nothing was published.");
    if ("action" in body && body.action === "record_published") setNotice("Manual receipt saved. Open Results to add measurements.");
  }
  async function saveDraft(payload: DraftPayload, source: DraftSource | null, requestKey: string) {
    if (!editor || queue.error || !queue.data) throw Error("The queue is unavailable. Retry the queue before saving.");
    const item = editor === "new" ? await mutation(managerEndpoint,"POST",{requestKey,source,payload}) :
      await mutation(managerEndpoint+"/"+encodeURIComponent(editor.id),"PATCH",{expectedRevision:editor.revision,payload});
    received(item); setEditor(null); setReview(item.id); setNotice("Draft saved locally. Review the exact post below.");
    requestAnimationFrame(() => document.getElementById("exact-post-title")?.focus());
  }
  return <div className={s.manager}>
    <nav className={s.bar} aria-label="Studio workspaces">
      <Link className={s.crumb} href="/social-studio" prefetch={false}>Back to Social Studio</Link>
      <Link className={s.crumb} href="/social-studio/workbench" prefetch={false}>Creative Studio</Link>
    </nav>
    <header className={s.hero}><span className={s.eyebrow}>Vivienne · Social Studio</span><h1>Social Media Manager</h1>
      <p>Watch your drafts, check the copy and track results across Instagram, YouTube and TikTok.</p></header>
    <nav className={s.tabs} aria-label="Manager sections">{sections.map(label => <button key={label} type="button" className={s.tab} aria-pressed={tab === label}
      onClick={() => {setSection(label);setNotice("");}}>{label}</button>)}</nav>
    {notice && <p role="status" className={s.notice}>{notice}</p>}
    {tab === "Accounts" ? <SocialAccountsPanel returned={returned} draftOpen={editor !== null} onFinishReturn={() => {
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setSection("Accounts");
    }} /> : <>
      {queue.error && <div className={s.notice}><p role="alert">Could not confirm the current queue. {queue.error}</p><button type="button" className={s.secondary} onClick={queue.reload}>Retry queue</button></div>}
      {tab === "Drafts / Queue" ? <>
        {!editor ? <section className={s.panel} aria-labelledby="queue-title"><div className={s.bar}><div className={s.group}>
          <h2 id="queue-title">Drafts / Queue</h2></div>
          <button className={s.primary} type="button" ref={create} disabled={!queue.data || Boolean(queue.error)} onClick={() => {setNotice("");setEditor("new");}}>Create a draft</button></div>
          {!queue.error && (!queue.data ? <p role="status">Reading the queue…</p> : !queue.data.items.length ?
            <p>No drafts yet. Choose a saved production or bring a link to a post you own.</p> :
            <ul className={s.list}>{queue.data.items.map(item => <li key={item.id} className={s.item}>
              <div className={s.bar}><div className={s.group}><span className={s.eyebrow}>{platformLabel(item.payload.platform)} · {item.payload.accountId}</span>
                <h3>{postTitle(item)}</h3><span className={s.badge}>{stateLabels[item.state]}</span></div>
                <button type="button" className={s.secondary} aria-expanded={review === item.id} onClick={() => {setReview(review === item.id ? "" : item.id); setNotice("");}}>
                  {review === item.id ? "Close review" : item.source.kind === "production" && item.source.clip ? "Watch & review" : "Review post"}</button></div>
              {review === item.id && <Review key={item.id+":"+item.revision} item={item} record={record} edit={() => {setEditor(item);setNotice("");}} />}
            </li>)}</ul>)}
        </section> : null}
      </> : !queue.error && (queue.data ? <Results data={queue.data} record={record} /> : <p role="status">Reading results…</p>)}
    </>}
    {editor && <div hidden={tab !== "Drafts / Queue"}><ComposePost key={editor === "new" ? "new" : editor.id}
      active={tab === "Drafts / Queue"} editing={editor === "new" ? undefined : editor} onClose={closeEditor} onSave={saveDraft} /></div>}
  </div>;
}

function Review({item,record,edit}: {item:ManagerItem;record:(i:ManagerItem,b:object)=>Promise<void>;edit:()=>void}) {
  const [url,setUrl] = useState(""); const [time,setTime] = useState(""); const [error,setError] = useState("");
  const [copyState,setCopyState] = useState<"ready"|"copied"|"manual">("ready");
  const [busy,setBusy] = useState(false); const lock = useRef(false);
  async function action(body:object) {
    if (lock.current) return;
    lock.current=true;setBusy(true);setError("");
    try {await record(item,{...body,payloadDigest:item.payloadDigest});}
    catch(e){setError(e instanceof Error ? e.message : "Could not confirm the action.");}
    finally {lock.current=false;setBusy(false);}
  }
  const clip = item.source.kind === "production" ? item.source.clip : null;
  return <div className={clip ? s.videoReview : s.panel}>
    {clip && <DraftVideo key={clip.clipId} clip={clip} title={postTitle(item)} draft={item.id} />}
    <div className={s.copyColumn}>
    <h3 tabIndex={-1} id="exact-post-title">Exact post for {platformLabel(item.payload.platform)} · {item.payload.accountId}</h3>
    <p className={s.exact}>{item.reviewedCaption}</p>
    {item.payload.platform === "tiktok" && <p>{item.payload.tiktokPrivacyLevel
      ? "Planned TikTok audience · " + tikTokAudiences[item.payload.tiktokPrivacyLevel].label
      : item.state === "draft" ? "Edit this draft to choose a TikTok audience before approval." : "TikTok audience was not recorded."}</p>}
    {item.source.kind === "production" ? <Link className={s.link} href={productionHref(item.source.productionId)} prefetch={false}>Source: {item.source.title || "Saved production"}</Link> :
      <p className={s.muted}>Your original {platformLabel(item.source.platform)} post: {item.source.permalink}</p>}
    {clip && <details className={s.muted}><summary>Video details</summary>
      <p>Render {clip.renderId}</p><p>SHA-256 {clip.sha256}</p></details>}
    {item.deliveryTarget && <div className={s.notice}>This draft has a platform delivery configuration. It cannot be approved or sent from this manual workflow.</div>}
    {(item.state === "draft" || item.state === "approved") && <div className={s.actions}>
      {item.state === "draft" && !item.deliveryTarget && <button className={s.primary} type="button"
        disabled={busy || (item.payload.platform === "tiktok" && !item.payload.tiktokPrivacyLevel)}
        onClick={() => void action({action:"approve"})}>Approve exact post</button>}
      <button className={s.secondary} type="button" disabled={busy} onClick={edit}>Edit draft</button></div>}
    {item.state === "draft" && <p className={s.muted}>Approval records your review. It does not publish the post.</p>}
    {item.state === "approved" && item.approval?.payloadDigest === item.payloadDigest && !item.deliveryTarget && <form onSubmit={e => {e.preventDefault();
      if(!validPublicPostUrl(url,item.payload.platform)){setError("Enter the new post’s public link on the reviewed platform.");return;}
      const published = new Date(time).getTime();
      if(!Number.isFinite(published) || published > Date.now()){setError("Choose a publication time in the past.");return;}
      void action({action:"record_published",permalink:url,publishedAt:new Date(published).toISOString()});}}>
      <fieldset className={s.stack} disabled={busy}><h3>Record a post you published yourself</h3>
        <p className={s.muted}>Publish on the platform first, then record the new link here. This saves a manual receipt; it does not send the post.</p>
        <div><button type="button" className={s.secondary} onClick={async () => {
          try { await navigator.clipboard.writeText(item.reviewedCaption); setCopyState("copied"); }
          catch { setCopyState("manual"); }
        }}>Copy reviewed post</button></div>
        {copyState === "copied" && <p role="status">Reviewed text copied. Nothing was published.</p>}
        {copyState === "manual" && <label className={s.field}>Select and copy the reviewed post
          <textarea readOnly rows={3} value={item.reviewedCaption} onFocus={e => e.target.select()} /></label>}
        <label className={s.field}>Published post URL<input type="url" required value={url} onChange={e=>setUrl(e.target.value)}/></label>
        <label className={s.field}>Published at (local time)<input type="datetime-local" required value={time} onChange={e=>setTime(e.target.value)}/></label>
        <div><button className={s.primary} type="submit">Record manual publication</button></div></fieldset></form>}
    {item.publication && <p>{item.publication.source === "manual" ? "Manually recorded post" : "Platform-confirmed publication"} · {item.publication.permalink ?? item.publication.providerReference}</p>}
    {error && <p role="alert" className={s.notice}>{error}</p>}
    </div>
  </div>;
}
