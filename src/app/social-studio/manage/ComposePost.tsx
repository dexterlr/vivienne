"use client";

import Link from "@/LocalLink";
import { useEffect, useId, useRef, useState } from "react";
import type { ProductionView, SocialStudioCollection } from "@/lib/codexforge/social-studio/production-types";
import { validPublicPostUrl } from "@/lib/codexforge/social-studio/social-studio";
import { parsePayload, relevantHashtags, type EditablePayload, type ManagerPlatform } from "@/lib/codexforge/social-manager/payload";
import { composeProviderCaption } from "@/lib/codexforge/social-manager/provider-binding";
import { isTikTokPrivacyLevel, tikTokAudiences, type TikTokPrivacyLevel } from "@/lib/codexforge/social-accounts/tiktok-visibility";
import { SocialSuggestionPanel } from "@/lib/codexforge/social-manager/SocialSuggestionPanel";
import type { SuggestionAcceptance, SuggestionSource } from "@/lib/codexforge/social-manager/suggestion-types";
import type { ManagerItem } from "@/lib/codexforge/social-manager/types";
import { studioEndpoint, studioRequest, useStudioRead, platformLabel } from "../studio-client";
import s from "./Manager.module.css";

export const networks = ["instagram", "youtube", "tiktok"] as const;
export type Network = typeof networks[number];
export type DraftPayload = EditablePayload;
export type DraftSource = { kind: "production"; productionId: string; expectedRevision: number } |
  { kind: "repost"; platform: Network; permalink: string; confirmOwnership: true };
export const managerEndpoint = "/api/codexforge/social-manager";

export function ComposePost({ editing, active, onSave, onClose }: {
  editing?: ManagerItem;
  active: boolean;
  onSave: (payload: DraftPayload, source: DraftSource | null, requestKey: string) => Promise<void>;
  onClose: () => void;
}) {
  const library = useStudioRead<SocialStudioCollection>(editing ? undefined : studioEndpoint);
  const [mode, setMode] = useState<"production" | "repost">("production");
  const [productionId, setProductionId] = useState("");
  const [production, setProduction] = useState<ProductionView>();
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const sourceRead = useRef<AbortController | null>(null);
  const [originalNetwork, setOriginalNetwork] = useState<Network>("instagram");
  const [permalink, setPermalink] = useState("");
  const [owned, setOwned] = useState(false);
  const [originalText, setOriginalText] = useState("");
  const [platform, setPlatform] = useState<ManagerPlatform>(editing?.payload.platform ?? "instagram");
  const [account, setAccount] = useState(editing?.payload.accountId ?? "");
  const [tikTokAudience, setTikTokAudience] = useState<TikTokPrivacyLevel | "">(editing?.payload.tiktokPrivacyLevel ?? "");
  const [caption, setCaption] = useState(editing?.payload.caption ?? "");
  const [tags, setTags] = useState(editing?.payload.hashtags.join(" ") ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const attempt = useRef({ key: "", body: "" });
  const heading = useRef<HTMLHeadingElement>(null);
  const captionInput = useRef<HTMLTextAreaElement>(null);
  const [staged,setStaged] = useState("");
  const formId = useId();
  // A local edit retires an offer even when the user subsequently restores the same text.
  const [version,setVersion] = useState(0);
  const epoch = useRef(0);
  function retireOffer() { epoch.current += 1; setVersion(epoch.current); setStaged(""); }
  const title = editing?.source.kind === "production" ? editing.source.title : production?.brief.title;
  const validSource = Boolean(editing || production || (mode === "repost" && owned && validPublicPostUrl(permalink,originalNetwork)));
  const targetId = editing ? editing.id + ":" + editing.revision : "compose:" + formId;
  const isRepost = (editing?.source.kind ?? mode) === "repost";
  const startingText = isRepost ? originalText : editing?.payload.caption ?? production?.linkedDraft?.text ?? production?.brief.post.copy ?? "";
  const selectedTags = tags.toLowerCase().split(/\s+/u).filter(Boolean);
  let tagIdeas: string[] = [];
  // Free text is not necessarily valid while typing; the save boundary gives the author a specific error.
  try { tagIdeas = relevantHashtags(platform,[title,caption].filter(Boolean).join(" ")); } catch { /* No ideas for invalid text. */ }
  const suggestionSource: SuggestionSource | undefined = validSource && startingText.trim() ? {
    kind: isRepost ? "post" : "brief",
    title: title || (isRepost ? "My own post" : "Saved production"),
    text: startingText, platform,
  } : undefined;
  function stageSuggestion({target, platform: suggestedPlatform, suggestion}: SuggestionAcceptance) {
    if (!active || !validSource || saving.current || target.id !== targetId || target.revision !== epoch.current)
      throw Error("The draft changed. Generate a new suggestion for the current draft.");
    if (suggestedPlatform !== platform) throw Error("Choose the same platform as your draft, then generate a new suggestion.");
    const copy = suggestion.hook + "\n\n" + suggestion.caption;
    if (copy.length > 2200) throw Error("Shorten the hook or caption to fit the draft’s 2,200-character limit.");
    retireOffer();
    setCaption(copy); setTags(suggestion.hashtags.map(h => h.tag).join(" "));
    setError(""); setStaged("Suggestion added to the editor only. Check the caption and hashtags, then choose Save draft.");
    captionInput.current?.focus();
  }
  useEffect(() => { heading.current?.focus(); return () => sourceRead.current?.abort(); }, []);
  async function chooseProduction(id: string) {
    retireOffer();
    setTikTokAudience("");
    sourceRead.current?.abort();
    setProductionId(id); setProduction(undefined); setCaption(""); setTags(""); setSourceError(""); setError("");
    setSourceBusy(Boolean(id));
    if (!id) return;
    const signal = (sourceRead.current = new AbortController()).signal;
    try {
      const { production: work } = await studioRequest<{ production: ProductionView }>(studioEndpoint + "/" + encodeURIComponent(id), "GET", undefined, signal);
      if (signal.aborted) return;
      if (work.id !== id) throw Error("This brief changed. Select it again.");
      setProduction(work);
      setCaption(work.linkedDraft?.text ?? work.brief.post.copy);
      if (networks.some(n => n === work.brief.post.platform)) setPlatform(work.brief.post.platform as Network);
    } catch (e) { if (!signal.aborted) setSourceError(e instanceof Error ? e.message : "Could not open this brief."); }
    finally { if (!signal.aborted) setSourceBusy(false); }
  }
  function switchMode(next: typeof mode) {
    if (next === mode) return;
    retireOffer();
    setTikTokAudience("");
    sourceRead.current?.abort(); setSourceBusy(false); setSourceError(""); setError("");
    setProductionId(""); setProduction(undefined); setCaption(""); setTags(""); setPermalink(""); setOriginalText(""); setOwned(false); setMode(next);
  }
  async function save() {
    if (saving.current) return;
    setError("");
    const hashtags = tags.trim() ? tags.trim().split(/\s+/u) : [];
    if (hashtags.some(t => !/^#[\p{L}\p{M}\p{N}_]+$/u.test(t))) { setError("Start each hashtag with # and separate tags with spaces."); return; }
    if (!caption.trim() || !account.trim()) { setError("Enter the exact caption and the account you plan to use."); return; }
    let source: DraftSource | null = null;
    if (!editing) {
      if (mode === "production") {
        if (!production) { setError("Choose a saved production first."); return; }
        source = { kind:"production", productionId:production.id, expectedRevision:production.revision };
      } else {
        if (!owned || !validPublicPostUrl(permalink, originalNetwork)) { setError("Enter a post link for the original platform and confirm it is your own."); return; }
        source = { kind:"repost", platform:originalNetwork, permalink, confirmOwnership:true };
      }
    }
    const payload = { platform, accountId:account.trim(), caption, hashtags,
      ...(platform === "tiktok" && tikTokAudience && { tiktokPrivacyLevel: tikTokAudience }) };
    try { parsePayload(payload); }
    catch { setError("Use a short account label beginning with a letter (letters, numbers, _ or -). Use up to 12 different hashtags, each beginning with a letter after # and up to 40 characters. Check that the caption is plain text."); return; }
    try { composeProviderCaption(payload); }
    catch { setError("The exact caption and hashtags together exceed 2,200 characters. Shorten the caption or remove a hashtag."); return; }
    const body = JSON.stringify([source, payload]);
    if (body !== attempt.current.body) attempt.current = { body, key:crypto.randomUUID().replaceAll("-", "") };
    saving.current = true; setBusy(true);
    try { await onSave(payload, source, attempt.current.key); }
    catch (e) { setError(e instanceof Error ? e.message : "The draft could not be saved."); }
    finally { saving.current = false; setBusy(false); }
  }
  return <section className={s.panel} aria-labelledby="compose-title">
    <div className={s.stack}><h2 tabIndex={-1} ref={heading} id="compose-title">{editing ? "Edit draft" : "Create a draft"}</h2>
      <p className={s.muted}>{editing ? "Changing the account, caption or hashtags requires a new review." : "Start from a saved production or make a fresh version of a post you own. Nothing is posted here."}</p></div>
    <form id={formId} onChangeCapture={retireOffer} onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset disabled={busy} className={s.stack}>
        {editing ? <p>Source: {editing.source.kind === "production" ? editing.source.title || "Saved production" : editing.source.permalink}</p> : <>
          <div className={s.actions} role="group" aria-label="Draft source">
            <button type="button" className={s.choose} aria-pressed={mode === "production"} onClick={() => switchMode("production")}>From a production</button>
            <button type="button" className={s.choose} aria-pressed={mode === "repost"} onClick={() => switchMode("repost")}>Repost my own post</button>
          </div>
          {mode === "production" ? <div className={s.group}>
            <label className={s.field}>Saved production<select required value={productionId} onChange={e => void chooseProduction(e.target.value)}>
              <option value="">Choose a saved production</option>{!library.error && library.data?.productions.map(p => <option key={p.id} value={p.id}>{p.title || p.characterName || "Untitled brief"}</option>)}
            </select></label>
            {library.error ? <div role="alert">{library.error} <button type="button" className={s.secondary} onClick={library.reload}>Retry productions</button></div>
              : !library.data ? <p role="status">Reading saved productions…</p>
              : !library.data.productions.length && <p className={s.muted}>No saved productions yet. <Link className={s.link} href="/social-studio?new=post" prefetch={false}>Create a brief in Social Studio</Link> or use your own post.</p>}
            {sourceBusy && <p role="status">Reading the saved caption…</p>}
            {sourceError && <div role="alert">{sourceError} <button type="button" className={s.secondary} onClick={() => void chooseProduction(productionId)}>Retry brief</button></div>}
          </div> : <>
            <div className={s.split}>
              <label className={s.field}>Original platform<select value={originalNetwork} onChange={e => { setOriginalNetwork(e.target.value as Network); setOwned(false); setOriginalText(""); }}>{networks.map(n => <option key={n} value={n}>{platformLabel(n)}</option>)}</select></label>
              <label className={s.field}>Original post URL<input type="url" required value={permalink} placeholder="https://…" onChange={e => { setPermalink(e.target.value); setOwned(false); setOriginalText(""); }} /></label>
            </div>
            <label className={s.check}><input type="checkbox" required checked={owned} onChange={e => setOwned(e.target.checked)} />This is my own published post. I have the rights to reuse it.</label>
            <p className={s.muted}>The link records the original. Vivienne does not download the post or copy someone else’s media.</p>
          </>}
        </>}
        {isRepost && validSource && <label className={s.field}>Original post text (optional)<textarea rows={2} value={originalText}
          maxLength={2200} onChange={e => setOriginalText(e.target.value)} /><small>Paste your own text if you want a fresh take. This is context for suggestions, not the new caption.</small></label>}
        <div className={s.split}>
          <label className={s.field}>Platform<select value={platform} onChange={e => { setPlatform(e.target.value as Network); setTikTokAudience(""); }}>{!networks.some(n => n === platform) && <option value={platform}>{platformLabel(platform)}</option>}{networks.map(n => <option key={n} value={n}>{platformLabel(n)}</option>)}</select></label>
          <div className={s.field}><label htmlFor={formId + "-account"}>Account</label>
            <input id={formId + "-account"} aria-describedby={formId + "-account-help"} required value={account} placeholder="Your account name or handle" onChange={e => { setAccount(e.target.value); setTikTokAudience(""); }} />
            <small id={formId + "-account-help"}>A label for this draft. It does not connect an account.</small></div>
        </div>
        {platform === "tiktok" && <label className={s.field}>Planned TikTok audience
          <select value={tikTokAudience} onChange={e => setTikTokAudience(isTikTokPrivacyLevel(e.target.value) ? e.target.value : "")}>
            <option value="">Choose before approval</option>
            {Object.entries(tikTokAudiences).map(([level, audience]) => <option key={level} value={level}>{audience.label}</option>)}
          </select>
          <small>Confirm this audience is offered on the creator’s account when posting manually.</small>
        </label>}
        <label className={s.field}>Exact caption<textarea ref={captionInput} required disabled={sourceBusy} rows={5} maxLength={2200} value={caption} onChange={e => setCaption(e.target.value)} /></label>
        <div className={s.field}><label htmlFor={formId + "-tags"}>Hashtags</label>
          <input id={formId + "-tags"} aria-describedby={formId + "-tags-help"} value={tags} onChange={e => setTags(e.target.value)} placeholder="#YourTopic #YourCommunity" />
          <small id={formId + "-tags-help"}>Optional. Separate tags with spaces. Choose tags that describe this post on {platformLabel(platform)}.</small></div>
        {tagIdeas.length > 0 && <details><summary className={s.disclosure}>Hashtag ideas from this draft</summary>
          <div className={s.group}><p className={s.muted}>Based on words in your draft, not trend data. Select a tag to add it.</p>
            <div className={s.actions}>{tagIdeas.map(tag => <button key={tag} type="button" className={s.choose}
              disabled={selectedTags.includes(tag) || selectedTags.length >= 12} onClick={() => {retireOffer();setTags([tags.trim(),tag].filter(Boolean).join(" "));}}>
              {selectedTags.includes(tag) ? tag + " · added" : tag}</button>)}</div></div>
        </details>}
      </fieldset>
    </form>
    {active && validSource && !sourceBusy && !busy && <details className={s.suggestions}>
      <summary className={s.disclosure}>Writing suggestions</summary>
      <p className={s.muted}>Optional. A suggestion replaces the text in this editor only when you choose “Use in draft”. It does not save, approve or publish.</p>
      <SocialSuggestionPanel key={editing?.id ?? productionId + ":" + mode} target={{id:targetId,revision:version}} source={suggestionSource} onAccept={stageSuggestion} />
    </details>}
    {staged && <p role="status" className={s.notice}>{staged}</p>}
    {error && <p role="alert" className={s.notice}>{error}</p>}
    <div className={s.actions}><button className={s.primary} form={formId} type="submit" disabled={busy || sourceBusy || !validSource}>{busy ? "Saving…" : "Save draft"}</button>
      <button type="button" className={s.secondary} disabled={busy} onClick={onClose}>Cancel editing</button></div>
  </section>;
}
