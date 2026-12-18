"use client";

import Link from "@/LocalLink";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createBlankSocialBrief, type SocialBrief } from "@/lib/codexforge/social-studio/social-studio";
import type { CreateProduction, ProductionView, SocialStudioCollection } from "@/lib/codexforge/social-studio/production-types";
import type { StudioClipOption } from "@/lib/codexforge/social-studio/clip-binding.server";
import type { LibraryKind } from "@/lib/codexforge/social-library/types";
import { AssetLibrary, BankDesign } from "./AssetLibrary";
import { DesignReviews } from "./DesignReviews";
import { SocialDesignActions } from "./SocialDesignActions";
import { BriefEditor, type BriefSection } from "./BriefEditor";
import { StudioLibrary, statusLabels } from "./StudioLibrary";
import { StudioProduction } from "./StudioProduction";
import { ProductionGuide } from "./ProductionGuide";
import { CutPreview } from "./CutPreview";
import { libraryHref, platformLabel, productionHref, studioEndpoint, studioRequest, useStudioRead } from "./studio-client";
import styles from "./SocialStudio.module.css";

const starts = [
  { section: "post", title: "Start a post", description: "Write the copy and choose when to share it." },
  { section: "character", title: "Create a character", description: "Describe their appearance, wardrobe and movement." },
  { section: "video", title: "Plan a video", description: "Build a script and shot list around a character." },
] as const;
type ProductionReply = { production: ProductionView };

function StartOptions() {
  return <header className={styles.intro}>
    <h1>Social Studio</h1>
    <p>Start with a post, character or video. Keep the brief, finished clip and posting plan together on this PC.</p>
    <nav className={styles.cards} aria-label="Start a creative brief">
      {starts.map(s => <Link key={s.section} className={styles.card} prefetch={false} href={"/social-studio?new=" + s.section}>
        <strong>{s.title}</strong><span>{s.description}</span>
      </Link>)}
    </nav>
    <nav className={styles.actions} aria-label="Social Studio tools">
      <Link className={styles.primary} href="/social-studio/workbench" prefetch={false}>Creative Studio</Link>
      <Link className={styles.primary} href="/social-studio/manage" prefetch={false}>Open Social Media Manager</Link>
      <Link className={styles.secondary} href={libraryHref("character")}>Character library</Link>
      <Link className={styles.secondary} href={libraryHref("scene")}>Scene library</Link>
    </nav>
  </header>;
}

function ReadState({ error, reload, loading }: { error: string; reload: () => void; loading: string }) {
  return <div className={styles.panel}>{error ? <>
    <p role="alert">{error}</p>
    <div><button type="button" data-production-step="library" className={styles.secondary} onClick={reload}>Try again</button></div>
  </> : <p role="status">{loading}</p>}</div>;
}

function clipSource(c: StudioClipOption) {
  const { clipId, characterId, sceneId, renderId, projectId, sha256 } = c;
  return { clipId, characterId, sceneId, renderId, projectId, sha256 };
}

export function SocialWorkspace({ productionId, firstSection, clipId, libraryKind, asset, version }: {
  productionId?: string; firstSection: BriefSection | null; clipId?: string; libraryKind?: LibraryKind; asset?: string; version?: number;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const validId = productionId !== undefined && /^[a-f0-9]{64}$/.test(productionId);
  const itemUrl = validId ? studioEndpoint + "/" + productionId : undefined;
  const library = useStudioRead<SocialStudioCollection>(studioEndpoint);
  const item = useStudioRead<ProductionReply>(itemUrl);
  const work = item.data?.production;
  const clip = library.data?.clips.find(c => c.clipId === clipId);
  function onSaved(production: ProductionView) {
    item.setData({ production }); library.reload();
  }
  function onReload() { setEditing(false); item.reload(); library.reload(); }
  async function save(brief: SocialBrief, key: string) {
    if (work && itemUrl) {
      if (JSON.stringify(brief) === JSON.stringify(work.brief)) { setEditing(false); return; }
      const result = await studioRequest<ProductionReply>(itemUrl, "PATCH", { expectedRevision: work.revision, brief });
      onSaved(result.production); setEditing(false);
    } else {
      const body: CreateProduction = clip ? { requestKey: key, brief, clip: clipSource(clip), expectedDraftRevision: clip.draftRevision } : { requestKey: key, brief };
      const result = await studioRequest<ProductionReply>(studioEndpoint, "POST", body);
      router.replace(productionHref(result.production.id));
    }
  }
  const back = <Link className={styles.textLink} href="/social-studio">Back to Social Studio</Link>;
  if (libraryKind) {
    if (asset !== undefined && (!/^[a-f0-9]{64}$/.test(asset) || !Number.isSafeInteger(version))) {
      return <div className={styles.studio}>{back}<h1>Invalid library version</h1><Link href={libraryHref(libraryKind)}>Open library</Link></div>;
    }
    return <div className={styles.studio}>{back}
      {library.error && <ReadState error={library.error} reload={library.reload} loading="Reading productions…" />}
      <AssetLibrary kind={libraryKind} asset={asset} version={version} productions={library.error ? undefined : library.data?.productions} reloadProductions={library.reload} />
    </div>;
  }
  if (productionId !== undefined) {
    if (!validId) return <div className={styles.studio}>{back}<h1>Invalid brief link</h1></div>;
    if (!work || item.error) return <div className={styles.studio}>{back}<h1>Saved brief</h1>
      <ReadState error={item.error} reload={item.reload} loading="Opening your brief…" />
    </div>;
    const reviews = <DesignReviews production={work} onSaved={onSaved} onReload={onReload} />;
    const hasDesign = Boolean(Object.values(work.brief.character).some(Boolean) || work.brief.scene.description ||
      work.brief.scene.lighting || work.brief.scene.timeOfDay !== "unspecified" || work.brief.video.captions.length ||
      work.brief.scene.setting !== "unspecified" || work.brief.video.script || work.brief.video.shots.length ||
      work.brief.video.beats.length || work.design.history.length || work.handoff || work.previewHandoff);
    const textOnly = !hasDesign && !work.clip;
    const context = { production: work, clips: library.error ? [] : library.data?.clips ?? [],
      canReadProductions: Boolean(library.data) && !library.error,
      otherActive: library.data?.productions.find(p => p.id !== work.id && p.status === "in_production") };
    const productionPanel = <StudioProduction {...context} onSaved={onSaved} onReload={onReload} />;
    return <div className={styles.studio} data-production-workspace="">
      {back}
      <header className={styles.intro}>
        <div className={styles.row}><span className={styles.meta}>{statusLabels[work.status]}</span>
          <span className={styles.meta}>Updated <time dateTime={work.updatedAt}>{new Date(work.updatedAt).toLocaleString()}</time></span></div>
        <h1>{work.brief.title || "Untitled brief"}</h1>
        {work.brief.character.name && <p>{work.brief.character.name}</p>}
        {!editing && !work.posted && <div><button className={styles.secondary} type="button" data-production-step="edit" onClick={() => setEditing(true)}>Edit brief</button></div>}
      </header>
      {editing ? <BriefEditor key={work.id + work.revision} initial={work.brief} firstSection="post" clipId={work.clip?.clipId}
        reviewStarted={work.design.history.length > 0} scheduled={Boolean(work.schedule)}
        onSave={save} onCancel={() => setEditing(false)} onReload={onReload} /> :
        <>
          <ProductionGuide key={"guide-"+work.id+":"+work.revision} context={context} textOnly={textOnly} libraryFailed={Boolean(library.error)} />
          {textOnly && <PostDraftActions brief={work.brief} onEdit={() => setEditing(true)} />}
          {work.brief.video.shots.length > 0 && <CutPreview key={work.id + work.revision} video={work.brief.video}
            clipId={work.clipAvailability === "available" ? work.clip?.clipId : undefined} />}
          <details className={styles.panel}>
            <summary className={styles.summary}>Read saved brief</summary>
            <BriefSummary brief={work.brief} />
            {(["character","scene"] as const).map(kind => {
              const origin = work.libraryOrigins?.[kind];
              if (!origin) return null;
              return <div key={kind} className={styles.stack}>
                <Link className={styles.textLink} href={libraryHref(kind, origin)}>{kind === "character" ? "Character" : "Scene"} library version {origin.version}</Link>
                <p className={styles.meta}>{origin.status === "forked" ? "Edited in this brief after reuse." : "Using this saved version."}</p>
              </div>;
            })}
          </details>
          {library.error && <ReadState error={library.error} reload={library.reload} loading="Reading saved clips…" />}
          {!work.clip && hasDesign && reviews}
          {textOnly ? <details className={styles.panel}><summary className={styles.summary}>Add a video to this post</summary>
            <p>Use Edit brief to describe a character, scene and video. Your design previews and render handoff will appear here.</p>
          </details> : productionPanel}
          {work.clip && <details className={styles.panel}><summary className={styles.summary}>Character and scene reviews</summary>{reviews}</details>}
          <BankDesign production={work} />
          <SocialDesignActions productionId={work.id} brief={work.brief} />
        </>}
    </div>;
  }
  if (firstSection || clipId !== undefined) {
    const section = firstSection ?? "post";
    if (clipId && !clip && (!library.data || library.error)) return <div className={styles.studio}>{back}<ReadState error={library.error} reload={library.reload} loading="Opening the saved clip…" /></div>;
    if (clipId !== undefined && !clip) return <div className={styles.studio}>{back}<h1>Clip unavailable</h1><p>Choose a clip from the local library to start a post.</p></div>;
    const initial = clip ? { ...createBlankSocialBrief(), title: clip.title } : undefined;
    return <div className={styles.studio}>
      {back}<header className={styles.intro}><h1>{clip ? "Post from a saved clip" : starts.find(s => s.section === section)?.title}</h1>
        <p>{clip ? "This post will use the caption saved with " + clip.title + "." : "Give your brief a title. You can add the other parts whenever you’re ready."}</p>
      </header>
      <BriefEditor initial={initial} firstSection={section} clipId={clip?.clipId} onSave={save} onCancel={() => router.push("/social-studio")} />
    </div>;
  }
  return <div className={styles.studio}>
    <StartOptions />
    {library.data && !library.error ? <StudioLibrary collection={library.data} /> :
      <ReadState error={library.error} reload={library.reload} loading="Loading saved briefs and calendar…" />}
  </div>;
}

function PostDraftActions({brief, onEdit}: {brief: SocialBrief; onEdit: () => void}) {
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(brief.post.copy);
      setNotice("Post text copied."); setManual(false);
    } catch {
      setManual(true); setNotice("Select and copy the saved text below.");
    }
  }
  return <section className={styles.panel} aria-label="Post draft">
    <h2>Post draft</h2>
    {brief.post.plannedAt && <p className={styles.meta}>Planned for <time dateTime={brief.post.plannedAt}>{new Date(brief.post.plannedAt).toLocaleString()}</time></p>}
    {brief.post.copy.trim() ? <>
      <p className={styles.copy}>{brief.post.copy}</p>
      <p className={styles.note}>Copy the text when you’re ready to publish{brief.post.platform !== "unspecified" && brief.post.platform !== "other" ? " on " + platformLabel(brief.post.platform) : ""}.</p>
      <div><button type="button" data-production-step="post" className={styles.primary} onClick={copy}>Copy post text</button></div>
    </> : <div><button className={styles.primary} data-production-step="post" type="button" onClick={onEdit}>Write post text</button></div>}
    {notice && <p role="status">{notice}</p>}
    {manual && <label className={styles.field}>Post text to copy<textarea readOnly rows={4} value={brief.post.copy} onFocus={e => e.target.select()} /></label>}
  </section>;
}

function BriefSummary({ brief }: { brief: SocialBrief }) {
  const rows = [["Post text", brief.post.copy], ["Appearance", brief.character.appearance], ["Wardrobe", brief.character.wardrobe],
    ["Action", brief.character.action], ["Setting", brief.scene.setting === "unspecified" ? "" : brief.scene.setting], ["Scene", brief.scene.description],
    ["Time of day", brief.scene.timeOfDay === "unspecified" ? "" : brief.scene.timeOfDay], ["Lighting", brief.scene.lighting],
    ["Script", brief.video.script], ["Story beats", brief.video.beats.join("\n")],
    ["On-screen captions", brief.video.captions.join("\n")], ["Shots", brief.video.shots.map((s,i) => (i+1) + ". " + s.description + " (" + s.durationSeconds + " s)").join("\n")]].filter(([,v]) => v);
  return rows.length ? <dl className={styles.stack}>{rows.map(([label,text]) =>
    <div key={label}><dt className={styles.meta}>{label}</dt><dd className={styles.copy}>{text}</dd></div>)}</dl> : <p className={styles.note}>Only the title is saved so far.</p>;
}
