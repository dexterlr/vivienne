"use client";

import { LocalAnchor } from "@/LocalLink";
import { useEffect, useId, useRef, useState } from "react";
import type { DesignHistoryEntry, DesignPreview, DesignStage } from "@/lib/codexforge/social-studio/design-gates.server";
import type { ProductionView } from "@/lib/codexforge/social-studio/production-types";
import { currentPacket, currentPreview, currentReviewsApproved, designLabels as labels, designStages as stages, previewRequirements } from "./production-steps";
import { studioEndpoint, studioRequest } from "./studio-client";
import { LocalMotionTest } from "./LocalMotionTest";
import styles from "./SocialStudio.module.css";

const events = { approved: "Approved", changes_requested: "Changes requested", preview_attached: "Preview attached", invalidated: "Review reopened" };
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const validPreviewId = /^[a-f0-9]{64}$/u;
type ReviewAction =
  | { action: "start_design" }
  | { action: "preview_handoff"; stage: DesignStage }
  | { action: "attach_preview"; stage: DesignStage; previewId: string }
  | { action: "approve_preview" | "request_changes"; stage: DesignStage; previewId: string; reason: string };

function mediaPath(productionId: string, stage: DesignStage, id: string) {
  return `/api/codexforge/social-previews/${encodeURIComponent(productionId)}/${stage}/${encodeURIComponent(id)}`;
}

function ReviewMedia({ preview, title, source, onReady }: {
  preview: DesignPreview; title: string; source: string; onReady: (ready: boolean) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const target = "review-" + preview.stage;
  const failure = () => { setFailed(true); onReady(false); };
  return <div className={styles.stack}>
    {preview.kind === "video"
      ? <video key={attempt} className={styles.player} data-production-step={failed ? undefined : target} controls preload="metadata" playsInline aria-label={title}
          src={source} onLoadedData={event => onReady(event.currentTarget.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)} onError={failure} />
      // The registered local image has no preset dimensions; display its original aspect ratio.
      // eslint-disable-next-line @next/next/no-img-element
      : <img key={attempt} className={styles.player} tabIndex={-1} data-production-step={failed ? undefined : target} alt={title} src={source} onLoad={() => onReady(true)} onError={failure} />}
    {failed && <div><p role="alert">This preview couldn’t be opened.</p>
      <button type="button" data-production-step={target} className={styles.secondary} onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>Retry preview</button></div>}
  </div>;
}

function StageReview({ production, stage, busy, save }: {
  production: ProductionView; stage: DesignStage; busy: boolean; save: (action: ReviewAction) => Promise<boolean>;
}) {
  const id = useId();
  const [registeredId, setRegisteredId] = useState("");
  const [reason, setReason] = useState("");
  const [loadedId, setLoadedId] = useState("");
  const gate = production.design.stages[stage];
  const { preview, decision, designRevision } = gate;
  const active = production.recordedStatus === "planned" && production.openStages.includes(stage);
  const missing = active ? previewRequirements(production, stage) : null;
  const packet = currentPacket(production, stage);
  const latest = production.design.history.findLast(entry => entry.stage === stage);
  const title = labels[stage];
  const canDecide = active && !missing && preview && !decision && currentPreview(production, stage);
  const state = decision === "changes_requested" ? events[decision] :
    preview && !currentPreview(production, stage) ? "Check preview revision" :
    decision ? events[decision] : preview ? "Ready to review" : active ? (missing ? "Brief incomplete" : "Ready for a preview") : "Pending";
  const media = preview && <ReviewMedia key={preview.id} preview={preview}
    title={`${title} preview for ${production.brief.title}, revision ${preview.designRevision}`}
    source={mediaPath(production.id, stage, preview.id)} onReady={ready => setLoadedId(ready ? preview.id : "")} />;
  return <section className={styles.shot} aria-labelledby={id}>
    <div className={styles.stack}>
      <div className={styles.row}><h3 id={id}>{title}</h3><span className={styles.meta}>{state} · Design revision {designRevision}</span></div>
      {latest?.action === "invalidated" && <p className={styles.note}>Review reopened. {latest.reason}</p>}
      {latest?.action === "changes_requested" && <p><strong>Requested change</strong> · {latest.reason}</p>}
      {preview && (decision ? <details>
        <summary className={styles.summary}>{decision === "approved" ? "View approved preview" : "View previous preview"} · Revision {preview.designRevision}</summary>
        {media}
      </details> : media)}
      {active && !preview && !missing && <p className={styles.note}>No preview attached yet. Prepare a packet for Studio or attach an already registered preview.</p>}
      {missing && <p className={styles.note}>{missing}</p>}
      {active && !missing && <>
        {(!preview || decision === "changes_requested") && !packet && <div>
          <button type="button" data-production-step={"prepare-"+stage} className={styles.secondary} disabled={busy} onClick={() => void save({ action: "preview_handoff", stage })}>Prepare preview</button>
        </div>}
        {packet && <div className={styles.stack}>
          <p>Preview packet ready. In Studio, prepare the {title.toLowerCase()} preview for design revision {designRevision}.</p>
          <details><summary className={styles.summary}>Preview packet details</summary>
            <pre className={styles.copy}>{JSON.stringify(packet, null, 2)}</pre>
          </details>
          <LocalAnchor className={styles.textLink} href={packet.studioHref} target="_blank" rel="noreferrer">Open Animation Studio</LocalAnchor>
          {stage==="test_shot" && <LocalMotionTest key={production.revision} production={production} busy={busy} />}
        </div>}
        {(!preview || decision === "changes_requested") && <form className={styles.stack} onSubmit={async event => {
          event.preventDefault();
          if (validPreviewId.test(registeredId.trim()) && await save({ action: "attach_preview", stage, previewId: registeredId.trim() })) setRegisteredId("");
        }}>
          <label className={styles.field}>Registered preview ID
            <input data-production-step={"attach-"+stage} value={registeredId} onChange={event => setRegisteredId(event.target.value)} maxLength={64}
              autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy} aria-describedby={id + "-attach"} />
          </label>
          <small className={styles.meta} id={id + "-attach"}>Paste the 64-character ID from preview registration for this production, stage and design revision.</small>
          <div><button className={styles.secondary} type="submit" disabled={busy || !validPreviewId.test(registeredId.trim())}>Attach preview</button></div>
        </form>}
        {canDecide && <div className={styles.stack}>
          {preview.kind === "video" && loadedId !== preview.id && <p className={styles.note}>Play the preview to load the footage before approving.</p>}
          <label className={styles.field}>Review note
            <input value={reason} onChange={event => setReason(event.target.value)} maxLength={400} disabled={busy} />
            <small>Add what needs to change, or leave an optional note with your approval.</small>
          </label>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={busy || loadedId !== preview.id} onClick={() => void save({
              action: "approve_preview", stage, previewId: preview.id, reason: reason.trim(),
            })}>Approve preview</button>
            <button type="button" className={styles.secondary} disabled={busy || !reason.trim()} onClick={() => void save({
              action: "request_changes", stage, previewId: preview.id, reason: reason.trim(),
            })}>Request changes</button>
          </div>
        </div>}
      </>}
    </div>
  </section>;
}

function DesignHistory({ productionId, history }: { productionId: string; history: DesignHistoryEntry[] }) {
  return <details>
    <summary className={styles.summary}>Design history ({history.length})</summary>
    {history.length ? <ol className={styles.list}>{[...history].reverse().map(entry =>
      <li className={styles.shot} key={`${entry.productionRevision}-${entry.stage}-${entry.action}`}>
        <strong>{labels[entry.stage]} · {events[entry.action]}</strong>
        <p className={styles.meta}><time dateTime={entry.at}>{dateFormat.format(new Date(entry.at))}</time> · Design revision {entry.designRevision}</p>
        {entry.reason && <p>{entry.reason}</p>}
        {entry.previewId && <LocalAnchor href={mediaPath(productionId, entry.stage, entry.previewId)} className={styles.textLink}
          target="_blank" rel="noreferrer">{entry.action === "invalidated" ? "View previous preview" : "View saved preview"}<span className="sr-only"> for {labels[entry.stage]}, {dateFormat.format(new Date(entry.at))}</span></LocalAnchor>}
      </li>)}</ol> : <p className={styles.note}>No preview or design decision has been recorded.</p>}
  </details>;
}

const saved = {
  preview_handoff: "Preview packet saved.", attach_preview: "Preview attached. Review it before deciding.",
  approve_preview: "Preview approved.", request_changes: "Changes requested. Your note is saved in design history.",
  start_design: "New design started from the saved clip.",
};

export function DesignReviews({ production, onSaved, onReload }: {
  production: ProductionView; onSaved: (value: ProductionView) => void; onReload: () => void;
}) {
  const titleId = useId();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const message = useRef<HTMLParagraphElement>(null);
  const { history } = production.design;
  useEffect(() => {
    if (notice && document.activeElement === document.body) message.current?.focus();
  }, [notice]);
  async function save(action: ReviewAction) {
    if (sending.current) return false;
    sending.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const result = await studioRequest<{ production: ProductionView }>(studioEndpoint + "/" + production.id, "POST", {
        ...action, expectedRevision: production.revision,
      });
      onSaved(result.production); setNotice(saved[action.action]);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Vivienne couldn’t save the review.");
      return false;
    } finally { sending.current = false; setBusy(false); }
  }
  return <section className={styles.panel} aria-labelledby={titleId} aria-busy={busy}>
    <h2 id={titleId}>Design review</h2>
    {(busy || notice) && <p role="status" ref={message} tabIndex={-1}>{busy ? "Saving review…" : notice}</p>}
    {error && <div><p role="alert">{error}</p><button type="button" data-production-recovery="" className={styles.secondary} onClick={onReload}>Reload saved version</button></div>}
    {production.clipOrigin === "existing_export" ? <>
      <p className={styles.note}>This post uses a finished Saved Clip. There are no recorded design approvals for that export.</p>
      {production.recordedStatus === "ready_to_review" && production.clipAvailability === "available" && <details>
        <summary className={styles.summary}>Start a new design from this clip</summary>
        <p>The existing clip stays in Saved Clips as a reference. This production will return to the design stage with a copy of its caption and will need a new final clip.</p>
        <button className={styles.secondary} type="button" disabled={busy} onClick={() => void save({ action: "start_design" })}>Confirm new design</button>
      </details>}
    </> : <>
      <p className={styles.note}>{!production.openStages.length ? (currentReviewsApproved(production)
        ? "All three current previews are approved." : "Reopen this production to check the saved preview revisions.")
        : production.openStages.includes("test_shot") ? "The character and scene are approved. Review the test shot before preparing the final packet."
        : "Review the character and scene in either order. Once both are approved, you can review the test shot."}</p>
      {stages.map(stage => <StageReview key={production.id + stage + production.design.stages[stage].designRevision}
        production={production} stage={stage} busy={busy} save={save} />)}
    </>}
    <DesignHistory history={history} productionId={production.id} />
  </section>;
}
