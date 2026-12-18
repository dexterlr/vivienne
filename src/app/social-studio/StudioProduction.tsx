"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import { useId, useRef, useState } from "react";
import { isHandoffReady, validPublicPostUrl } from "@/lib/codexforge/social-studio/social-studio";
import type { StudioClipBinding, StudioClipOption } from "@/lib/codexforge/social-studio/clip-binding.server";
import type { ProductionAction, ProductionView, SocialStudioCollection } from "@/lib/codexforge/social-studio/production-types";
import { platformLabel, productionHref, studioEndpoint, studioRequest, StudioRequestError } from "./studio-client";
import { currentReviewsApproved, matchingExports, type ProductionContext } from "./production-steps";
import styles from "./SocialStudio.module.css";

type Props = ProductionContext & {
  onSaved: (production: ProductionView) => void;
  onReload: () => void;
};

const status = {
  planned: "Plan saved",
  in_production: "Waiting for Studio export",
  ready_to_review: "Clip ready for review",
  scheduled_locally: "Scheduled locally",
  manually_posted: "Post link recorded",
} as const;

const confirmations = {
  handoff: "Production packet saved.",
  link_clip: "The exact saved clip and caption were verified and linked.",
  schedule: "Scheduled on this PC.",
  unschedule: "Removed from the local schedule.",
  record_posted: "Public post link recorded on this PC.",
} satisfies Partial<Record<ProductionAction["action"], string>>;

type PostingAction = Extract<ProductionAction, { action: "link_clip" | "schedule" | "record_posted" }> |
  { action: "handoff" | "unschedule"; expectedRevision: number };

const localTime = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  timeZoneName: "short",
});

function clipBinding({ clipId, sha256, projectId, characterId, sceneId, renderId }: StudioClipOption): StudioClipBinding {
  return { clipId, sha256, projectId, characterId, sceneId, renderId };
}

export function StudioProduction({ production, clips, canReadProductions, otherActive, onSaved, onReload }: Props) {
  const { id, revision, brief, handoff, clip, linkedDraft, clipAvailability, scheduleNeedsReview, schedule, posted } = production;
  const fieldId = useId();
  const [clipId, setClipId] = useState("");
  const [publicUrl, setPublicUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<{ message: string; stale: boolean } | null>(null);
  const sending = useRef(false);
  const reviewsApproved = currentReviewsApproved(production);
  const matchingClips = matchingExports(production, clips);
  const selectedClip = matchingClips.find(option => option.clipId === clipId);
  const clipHref = clipAvailability === "available" ? production.draftHref : null;
  const complete = isHandoffReady(brief);
  const hasCaption = Boolean(linkedDraft?.text.trim());
  const canSchedule = hasCaption && brief.post.plannedAt && brief.post.platform !== "unspecified";
  const canRecord = hasCaption && validPublicPostUrl(publicUrl.trim(), brief.post.platform);
  const locked = busy || error?.stale === true;
  const missingClip = clipAvailability === "unavailable" && production.status !== "manually_posted";

  async function save(action: PostingAction) {
    if (sending.current || locked) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      const write = () => studioRequest<{ production: ProductionView }>(
        `${studioEndpoint}/${encodeURIComponent(id)}`, "POST", action,
      );
      async function handoff() {
        const current = await studioRequest<SocialStudioCollection>(studioEndpoint, "GET");
        const active = current.productions.find(p => p.id !== id && p.status === "in_production");
        if (active) throw new StudioRequestError("Finish the active production “" + (active.title || "Untitled brief") + "” before handing off this brief.", 409);
        return write();
      }
      // Keep two tabs of this local Jarvis installation from racing their preflight reads.
      const result = action.action !== "handoff" ? await write() :
        navigator.locks ? await navigator.locks.request("jarvis-social-studio-handoff", handoff) : await handoff();
      onSaved(result.production);
      setNotice(confirmations[action.action]);
    } catch (cause) {
      setError({ message: cause instanceof Error ? cause.message : "Vivienne couldn’t save this change.",
        stale: cause instanceof StudioRequestError && cause.status === 409 });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <section className={styles.panel} aria-labelledby={`${fieldId}-title`} aria-busy={busy}>
    <div className={styles.row}>
      <h2 id={`${fieldId}-title`}>Production and posting</h2>
      <p className={styles.meta}>{missingClip ? "Saved clip unavailable" : status[production.status]}</p>
    </div>
    {busy && <p className={styles.meta} role="status">Saving…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <div className={styles.stack}>
      <p className={styles.error} role="alert">{error.message}</p>
      {error.stale && <div className={styles.actions}>
        <button className={styles.secondary} type="button" data-production-recovery="" data-production-step="reload" onClick={() => { setError(null); onReload(); }}>Reload saved version</button>
      </div>}
    </div>}

    {production.recordedStatus === "planned" && <div className={styles.stack}>
      <p className={styles.note} id={`${fieldId}-handoff-help`}>{!complete
        ? "Complete the character and scene, add a script or beats, and save at least one shot."
        : !reviewsApproved ? "Approve the three current design reviews to prepare the production packet."
          : "Save the approved brief as a handoff packet for local Studio. Rendering happens in Studio."}</p>
      <div className={styles.actions}>
        {otherActive && <p>Finish <Link className={styles.textLink} data-production-step="other" href={productionHref(otherActive.id)}>{otherActive.title || "the active production"}</Link> before handing off another brief.</p>}
        {!canReadProductions && <p className={styles.meta}>The production list must be available before handoff.</p>}
        <button type="button" data-production-step="handoff" className={styles.primary} disabled={locked || !complete || !reviewsApproved || !canReadProductions || Boolean(otherActive)}
          aria-describedby={`${fieldId}-handoff-help`} onClick={() => void save({ action: "handoff", expectedRevision: revision })}>Prepare production packet</button>
      </div>
    </div>}

    {handoff && <details className={styles.shot}>
      <summary className={styles.summary}>Production packet</summary>
      <p className={styles.note}>Saved brief revision {handoff.briefRevision} for local Studio.</p>
      <ol>{handoff.steps.map(step => <li key={step}>{step}</li>)}</ol>
      <dl className={styles.stack}>
        <div><dt>Project</dt><dd className={styles.meta}>{handoff.expectedExport.projectId}</dd></div>
        <div><dt>Character</dt><dd className={styles.meta}>{handoff.expectedExport.characterId}</dd></div>
        {handoff.expectedExport.sceneId && <div><dt>Scene</dt><dd className={styles.meta}>{handoff.expectedExport.sceneId}</dd></div>}
        <div><dt>Render</dt><dd className={styles.meta}>{handoff.expectedExport.renderId}</dd></div>
        <div><dt>Packet SHA-256</dt><dd className={styles.meta}>{handoff.digest}</dd></div>
      </dl>
    </details>}

    {production.recordedStatus === "in_production" && <div className={styles.stack}>
      {handoff && <div className={styles.actions}>
        <LocalAnchor className={styles.primary} data-production-step="studio" href={handoff.studioHref} target="_blank" rel="noreferrer">Open Animation Studio</LocalAnchor>
        <span className={styles.meta}>Use the saved production packet for the final render.</span>
      </div>}
      <h3>Link the Studio export</h3>
      {matchingClips.length === 0 ? <p className={styles.note}>
        No saved clip matches this packet yet. Register the finished export with its project, character, scene and render IDs, then reload the saved version.
      </p> : <form className={styles.stack} onSubmit={event => {
        event.preventDefault();
        if (selectedClip) void save({ action: "link_clip", expectedRevision: revision,
          clip: clipBinding(selectedClip), expectedDraftRevision: selectedClip.draftRevision });
      }}>
        <label className={styles.field} htmlFor={`${fieldId}-clip`}>Matching saved export</label>
        <select id={`${fieldId}-clip`} data-production-step="export" required value={clipId} onChange={event => setClipId(event.target.value)} disabled={locked}>
          <option value="">Choose a saved clip</option>
          {matchingClips.map(option => <option key={option.clipId} value={option.clipId}>
            {option.title} · {option.renderId} · {option.sha256.slice(0, 10)}
          </option>)}
        </select>
        <div className={styles.actions}>
          {selectedClip && <Link className={styles.secondary} prefetch={false} href={selectedClip.draftHref}>Review saved clip</Link>}
          <button className={styles.primary} type="submit" disabled={locked || !selectedClip}>Verify and link clip</button>
        </div>
      </form>}
      {matchingClips.length === 0 && !error?.stale && <div className={styles.actions}>
        <button className={styles.secondary} type="button" data-production-step="reload" disabled={busy} onClick={onReload}>Reload saved version</button>
      </div>}
    </div>}

    {clipAvailability === "unavailable" && <div className={styles.stack}>
      <p className={styles.note} role="status">The saved export couldn’t be verified. Reload after restoring the registered clip.</p>
      {!error?.stale && <div className={styles.actions}>
        <button className={styles.secondary} type="button" data-production-step="reload" disabled={busy} onClick={onReload}>Reload saved version</button>
      </div>}
    </div>}
    {clip && clipHref && <div className={styles.stack}>
      <h3>Verified clip</h3>
      <p className={styles.meta}>{clip.projectId} · Render {clip.renderId}</p>
      <div className={styles.actions}>
        <Link className={styles.secondary} data-production-step="watch" prefetch={false} href={clipHref}>Watch saved clip</Link>
        <Link className={styles.secondary} data-production-step="caption" prefetch={false} href={`${clipHref}#post-draft`}>Open caption draft</Link>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onReload}>Refresh saved caption</button>
      </div>
      {linkedDraft && <details>
        <summary className={styles.summary}>Saved caption · Revision {linkedDraft.revision}</summary>
        <p className={styles.copy}>{linkedDraft.text || "The caption draft is empty."}</p>
      </details>}
    </div>}

    {production.status === "ready_to_review" && <div className={styles.stack}>
      <h3>Plan publication</h3>
      {scheduleNeedsReview && <p role="status">The caption changed after scheduling. Review the saved draft and confirm the calendar entry again.</p>}
      <p className={styles.note} id={`${fieldId}-schedule-help`}>{!hasCaption
        ? "Open the saved caption draft and add post text before scheduling."
        : !canSchedule
        ? "Choose a platform and save the planned time in the brief before scheduling."
        : `Add this ${platformLabel(brief.post.platform)} post to your local calendar. You publish it in the social app.`}</p>
      <div className={styles.actions}>
        <button type="button" data-production-step="schedule" className={styles.primary} disabled={locked || !canSchedule} aria-describedby={`${fieldId}-schedule-help`}
          onClick={() => { if (linkedDraft) void save({ action: "schedule", expectedRevision: revision, expectedDraftRevision: linkedDraft.revision }); }}>
          {scheduleNeedsReview ? "Confirm updated schedule" : "Add to local calendar"}
        </button>
        {scheduleNeedsReview && schedule && <button type="button" className={styles.secondary} disabled={locked}
          onClick={() => void save({ action: "unschedule", expectedRevision: revision })}>Remove from schedule</button>}
      </div>
    </div>}

    {production.status === "scheduled_locally" && schedule && <div className={styles.stack}>
      <div className={styles.row}>
        <div>
          <h3>Local schedule</h3>
          <p>{platformLabel(schedule.platform)} · <time dateTime={schedule.plannedAt}>
            {localTime.format(new Date(schedule.plannedAt))}
          </time></p>
        </div>
        <button type="button" className={styles.secondary} disabled={locked} onClick={() => void save({ action: "unschedule", expectedRevision: revision })}>Remove from schedule</button>
      </div>
      {schedule.platform === "other" ? <p className={styles.note}>Choose a named platform in the brief to record a public post link.</p> : <form className={styles.stack} onSubmit={event => {
        event.preventDefault();
        if (canRecord && linkedDraft) void save({ action: "record_posted", expectedRevision: revision,
          expectedDraftRevision: linkedDraft.revision, publicUrl: publicUrl.trim() });
      }}>
        <label className={styles.field} htmlFor={`${fieldId}-post-url`}>Public post URL</label>
        <input type="url" id={`${fieldId}-post-url`} data-production-step="record" maxLength={512} required value={publicUrl} disabled={locked}
          aria-describedby={`${fieldId}-post-help`} onChange={event => setPublicUrl(event.target.value)} />
        <p className={styles.note} id={`${fieldId}-post-help`}>After publishing in {platformLabel(brief.post.platform)}, paste the direct public link here.</p>
        {publicUrl.trim() && !canRecord && <p className={styles.note}>Enter a valid {platformLabel(brief.post.platform)} post link.</p>}
        <div className={styles.actions}>
          <button className={styles.primary} type="submit" disabled={locked || !canRecord || !linkedDraft}>Record manually published post</button>
        </div>
      </form>}
    </div>}

    {production.status === "manually_posted" && posted && <div className={styles.stack}>
      <h3 tabIndex={-1} data-production-step="posted">Published post</h3>
      <p className={styles.note}>{platformLabel(posted.platform)} · Link recorded <time dateTime={posted.recordedAt}>
        {localTime.format(new Date(posted.recordedAt))}
      </time></p>
      {validPublicPostUrl(posted.publicUrl, posted.platform) && <div className={styles.actions}>
        <LocalAnchor className={styles.secondary} href={posted.publicUrl} target="_blank" rel="noreferrer">Open recorded post</LocalAnchor>
      </div>}
      <h3>Performance</h3>
      <p className={styles.note}>Views and watch time are unavailable here. Check the post’s analytics in {platformLabel(posted.platform)}.</p>
    </div>}
  </section>;
}
