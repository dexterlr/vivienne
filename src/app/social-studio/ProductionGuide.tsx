"use client";

import { useId, useState } from "react";
import { currentPreview, designLabels, designStages, productionGuide, type Destination, type ProductionContext } from "./production-steps";
import styles from "./SocialStudio.module.css";

// Never click a control or construct a URL on behalf of the operator.
export function focusProductionStep(workspace: Element, target: Destination): string {
  const button = workspace.querySelector<HTMLElement>(`[data-production-step="${target}"]`);
  if (!button || button.matches(":disabled") || button.closest('[aria-busy="true"]')) {
    const recovery = workspace.querySelector<HTMLElement>("[data-production-recovery]:not(:disabled)");
    if (recovery) {
      recovery.focus();
      return "Check the save error before continuing.";
    }
    return "This step is not available yet. Check the current status before continuing.";
  }
  button.focus();
  return "";
}

export function ProductionGuide({ context, textOnly, libraryFailed }: {
  context: ProductionContext; textOnly: boolean; libraryFailed: boolean;
}) {
  const id = useId();
  const [notice, setNotice] = useState("");
  const [openedAt] = useState(() => Date.now());
  const { production } = context;
  const guide = productionGuide(context, textOnly, libraryFailed, openedAt);
  const video = production.brief.video;
  return <section className={styles.panel} aria-labelledby={id} data-production-guide="">
    <div className={styles.stack} aria-live="polite" aria-atomic="true">
      <div className={styles.row}>
        <h2 id={id}>Next step: {guide.title}</h2>
        <span className={styles.meta}>Saved revision {production.revision}</span>
      </div>
      {!textOnly && production.recordedStatus === "planned" && <div className={styles.actions}>
        {designStages.map(stage => {
          const gate = production.design.stages[stage];
          const status = gate.decision === "approved" && currentPreview(production, stage) ? "approved"
            : !production.openStages.includes(stage) ? "blocked"
            : gate.decision === "changes_requested" ? "changes requested"
            : currentPreview(production, stage) ? "awaiting review" : "needs preview";
          return <span key={stage} className={styles.meta}><strong>{designLabels[stage]}</strong> · {status}</span>;
        })}
      </div>}
      <p>{guide.detail}</p>
      {!!video.shots.length && !!video.captions.length && <p className={styles.note}>
        {video.captionTimes?.length
          ? production.clipAvailability === "available"
            ? "Use “Check against linked clip” below to compare timed captions with playback."
            : "Check caption timing in the storyboard below before rendering."
          : "The on-screen captions have no timings yet. Choose Edit brief → Video → Suggest caption timings."} Post text is separate.
      </p>}
    </div>
    {!!guide.jumps.length && <div className={styles.actions}>
      {guide.jumps.map(({target,label}, i) => <button key={target} type="button" data-go-to={target}
        className={i === 0 ? styles.primary : styles.secondary} onClick={event => {
          const workspace = event.currentTarget.closest("[data-production-workspace]");
          if (workspace) setNotice(focusProductionStep(workspace, target));
        }}>{label}</button>)}
    </div>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
