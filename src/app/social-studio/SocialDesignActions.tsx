"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { EXPERT_REVIEW_PATH, storeSocialDesignRequest } from "@/lib/codexforge/chatgpt/review-handoff";
import type { SocialBrief } from "@/lib/codexforge/social-studio/social-studio";
import styles from "./SocialStudio.module.css";

const questions = {
  character: "Design one original, photorealistic character from this brief. Suggest the defining facial features, hair, wardrobe and one natural gesture that will read in close-up. Write an editable design proposal for the operator to review.",
  scene: "Design one filmable scene from this brief. Describe the location, time of day, motivated lighting, camera framing and one action for a short vertical video. Keep continuity with the supplied character. Write an editable proposal.",
  post: "Write one concise social post for the video described in this brief. Match the selected platform. Give only the proposed post text, ready to edit. If the film is still planned, avoid claiming it has been released.",
};

// These are bounded excerpts. The operator can inspect and edit them before sending.
function excerpt(value: string, limit: number) {
  const words = Array.from(value.trim());
  return words.length > limit ? words.slice(0, limit - 1).join("") + "…" : words.join("");
}

export function SocialDesignActions({ brief, productionId }: { brief: SocialBrief; productionId: string }) {
  const router = useRouter();
  const [kind, setKind] = useState<keyof typeof questions>("character");
  const [notice, setNotice] = useState("");
  const [manualCopy, setManualCopy] = useState("");
  const fields = [
    brief.title, brief.character.name, excerpt(brief.character.appearance, 140), excerpt(brief.character.wardrobe, 80),
    excerpt(brief.character.action, 90), brief.scene.setting === "unspecified" ? "" : brief.scene.setting,
    brief.scene.timeOfDay === "unspecified" ? "" : brief.scene.timeOfDay,
    excerpt(brief.scene.description, 120), excerpt(brief.scene.lighting, 100),
    excerpt(brief.video.script, 140), excerpt(brief.video.beats.join(" / "), 90),
    excerpt(brief.video.shots.map(s => s.description).join(" / "), 90),
    brief.post.platform === "unspecified" ? "" : brief.post.platform, excerpt(brief.post.copy, 100),
  ];
  // Enforce the review service's UTF-16 character allowance, including for emoji.
  const evidence = fields.filter(Boolean).join("\n").slice(0, 1200).replace(/[\uD800-\uDBFF]$/u, "");
  const packet = questions[kind] + "\n\n" + evidence;

  function openReview() {
    if (storeSocialDesignRequest(productionId, questions[kind], evidence)) {
      router.push(EXPERT_REVIEW_PATH + "#production=" + encodeURIComponent(productionId));
    } else {
      setNotice("This tab could not carry the brief into GPT. You can copy it below.");
      setManualCopy(packet);
    }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(packet); setManualCopy(""); setNotice("Design brief copied."); }
    catch { setManualCopy(packet); setNotice("Select and copy the design brief below."); }
  }

  return <details className={styles.panel}>
    <summary className={styles.summary}>Design help</summary>
    <div className={styles.stack}>
      <label className={styles.field}>What would you like to draft?
        <select value={kind} onChange={e => { setKind(e.target.value as keyof typeof questions); setNotice(""); setManualCopy(""); }}>
          <option value="character">Character design</option><option value="scene">Scene and lighting</option><option value="post">Post text</option>
        </select>
      </label>
      <div className={styles.actions}>
        <button className={styles.secondary} type="button" onClick={openReview}>Review brief with GPT</button>
        <button className={styles.secondary} type="button" onClick={copy}>Copy brief for Codex</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {manualCopy && <textarea readOnly aria-label="Design brief to copy" value={manualCopy} onFocus={e => e.currentTarget.select()} />}
    </div>
  </details>;
}
