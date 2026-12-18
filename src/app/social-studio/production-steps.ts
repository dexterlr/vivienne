import type { DesignStage } from "@/lib/codexforge/social-studio/design-gates.server";
import type { StudioClipOption } from "@/lib/codexforge/social-studio/clip-binding.server";
import type { ProductionView } from "@/lib/codexforge/social-studio/production-types";
import { isHandoffReady } from "@/lib/codexforge/social-studio/social-studio";

export const designLabels = { character: "Character", scene: "Scene & lighting", test_shot: "Test shot" };
export const designStages = ["character", "scene", "test_shot"] as const;

// Use the same readiness tests for the recommendations and the existing controls.
// Only the server can verify the media and accept a decision or a handoff.
export function previewRequirements({ brief }: ProductionView, stage: DesignStage) {
  if (stage === "character") {
    const { name, appearance, wardrobe, action } = brief.character;
    return [name, appearance, wardrobe, action].every(value => value.trim()) ? null : "Use Edit brief to save the character’s name, appearance, wardrobe and action.";
  }
  if (stage === "scene") {
    const { setting, timeOfDay, lighting, description } = brief.scene;
    return setting !== "unspecified" && timeOfDay !== "unspecified" && lighting.trim() && description.trim()
      ? null : "Use Edit brief to save a setting, time of day, scene description and lighting.";
  }
  return isHandoffReady(brief) ? null : "Use Edit brief to save the visual design, script or story beats, and at least one shot.";
}

export function currentPacket(p: ProductionView, stage: DesignStage) {
  const packet = p.previewHandoff;
  return packet?.stage === stage && packet.productionId === p.id &&
    packet.designRevision === p.design.stages[stage].designRevision ? packet : null;
}

export function currentPreview(p: ProductionView, stage: DesignStage) {
  const { preview, designRevision } = p.design.stages[stage];
  return preview?.stage === stage && preview.productionId === p.id && preview.designRevision === designRevision;
}

export function currentReviewsApproved(p: ProductionView) {
  return p.nextStage === null && !p.openStages.length && designStages.every(stage =>
    p.design.stages[stage].decision === "approved" && currentPreview(p, stage));
}

export function matchingExports(p: ProductionView, clips: readonly StudioClipOption[]) {
  const expected = p.handoff?.expectedExport;
  return expected ? clips.filter(option => option.projectId === expected.projectId &&
    option.characterId === expected.characterId && option.sceneId === expected.sceneId && option.renderId === expected.renderId) : [];
}

export type ProductionContext = {
  production: ProductionView;
  clips: readonly StudioClipOption[];
  canReadProductions: boolean;
  otherActive?: { id: string; title: string };
};

export type Destination = `${"prepare" | "attach" | "review"}-${DesignStage}` |
  "edit" | "post" | "handoff" | "other" | "library" | "studio" | "export" | "reload" |
  "watch" | "caption" | "schedule" | "record" | "posted";
type Jump = { target: Destination; label: string };
type Guide = { title: string; detail: string; jumps: Jump[] };
const jump = (target: Destination, label: string): Jump => ({target, label});
const edit = jump("edit", "Go to brief editor");
const reload = jump("reload", "Go to reload");
const watch = jump("watch", "Go to clip playback");
const caption = jump("caption", "Go to post draft");

function designStep(p: ProductionView, stage: DesignStage) {
  const name = designLabels[stage].toLowerCase();
  const missing = previewRequirements(p, stage);
  const { preview, decision } = p.design.stages[stage];
  if (missing) return { priority: 3, action: edit, detail: missing };
  if (preview && !decision && currentPreview(p, stage)) return {
    priority: 0, action: jump(`review-${stage}`, "Go to " + name + " review"),
    detail: "Inspect the " + name + " preview, then approve it or request changes.",
  };
  const change = decision === "changes_requested" ? "Changes requested. Follow the saved note. " : "";
  if (currentPacket(p, stage)) return {
    priority: 1, action: jump(`attach-${stage}`, "Go to " + name + " preview ID"),
    detail: change + "The " + name + " packet is saved. Make the preview in Studio, register it, then paste its ID here.",
  };
  return { priority: 2, action: jump(`prepare-${stage}`, "Go to " + name + " setup"),
    detail: change + "Prepare a " + name + " preview packet or enter an existing registered preview ID." };
}

function planned(p: ProductionView): Guide | null {
  if (p.openStages.some(stage => {
    const gate = p.design.stages[stage];
    return gate.preview && !gate.decision && !currentPreview(p,stage);
  })) return { title: "Check the preview revision", detail: "A preview no longer matches this design. Reopen the saved production before reviewing.", jumps: [] };
  const pending = p.openStages.map(stage => designStep(p, stage)).sort((a,b) => a.priority - b.priority);
  if (!pending.length) return null;
  const first = pending[0];
  const jumps = pending.map(step => step.action).filter((action,i) => !i || action.target !== first.action.target);
  const shot = p.openStages.includes("test_shot");
  const detail = shot ? first.detail : first.detail + " The test shot needs both character and scene approvals.";
  return { title: shot ? "Review the test shot" : "Complete the visual design", detail, jumps };
}

export function productionGuide({production: p, clips, canReadProductions, otherActive}: ProductionContext,
  textOnly: boolean, libraryFailed: boolean, openedAt: number): Guide {
  if (textOnly) return p.brief.post.copy.trim()
    ? { title: "Review your saved post", detail: "Your text is saved locally. Copying it does not publish it.", jumps: [jump("post","Go to saved text"), edit] }
    : { title: "Write your post", detail: "Add post text to this saved brief. A video is optional.", jumps: [jump("post","Go to writing")] };
  if (p.posted) return { title: "Post link recorded", detail: "This is your local record of manual publication, not a check with the platform.",
    jumps: [jump("posted","Go to post record")] };
  if (p.clipAvailability === "unavailable") return { title: "Restore the linked clip", detail: "The saved clip is unavailable. Restore the registered export before reloading.", jumps: [reload] };
  if (p.clip && p.clipAvailability === "available" && p.draftHref) {
    const draft = p.linkedDraft;
    const review = p.clipOrigin === "existing_export" ? "Existing export; no design approvals recorded." : "Watch the clip and check the final cut.";
    if (!draft?.text.trim()) return { title: "Review the clip and write the post", detail: review + " Save the post text in Saved Clips, then refresh the caption here.", jumps: [watch, caption] };
    const saved = "Post draft saved in Saved Clips · revision " + draft.revision + ".";
    if (p.status === "scheduled_locally" && p.schedule) return { title: "On your local calendar",
      detail: saved + " Nothing is posted automatically. Record a link only after publishing it yourself.",
      jumps: [watch, caption, p.schedule.platform === "other" ? edit : jump("record", "Go to post URL")] };
    const schedule = !!p.brief.post.plannedAt && Date.parse(p.brief.post.plannedAt)>openedAt && p.brief.post.platform !== "unspecified";
    return { title: p.scheduleNeedsReview ? "Review the changed caption" : "Review the clip and saved post",
      detail: review + " " + saved + (!schedule ? " For a local reminder, choose a platform and future time in the brief." :
        p.scheduleNeedsReview ? " The old calendar entry needs confirmation." : " Scheduling is local only."),
      jumps: [watch, caption, schedule ? jump("schedule", "Go to local scheduling") : edit] };
  }
  if (p.recordedStatus === "planned") {
    const design = planned(p);
    if (design) return design;
    if (!currentReviewsApproved(p)) return { title: "Check the design revisions", detail: "Current preview approvals are missing. Reopen this production before continuing.", jumps: [] };
    const missing = previewRequirements(p,"test_shot");
    if (missing) return { title: "Complete the video brief", detail: missing, jumps: [edit] };
  }
  if (!canReadProductions) return libraryFailed
    ? { title: "Production list unavailable", detail: "Reload the list to check other productions and matching exports.", jumps: [jump("library","Go to retry")] }
    : { title: "Checking the library", detail: "Waiting for the production list and saved exports.", jumps: [] };
  if (p.recordedStatus === "planned") {
    if (otherActive) return { title: "Another production is active", detail: "Finish the current Studio export before preparing this packet.", jumps: [jump("other","Go to active production")] };
    return { title: "Prepare the render handoff", detail: "Three approvals recorded. Saving the packet rechecks the previews. It does not render a video.", jumps: [jump("handoff","Go to packet preparation")] };
  }
  if (p.recordedStatus === "in_production" && p.handoff) {
    if (matchingExports(p, clips).length) return { title: "Check the matching export", detail: "Select the clip, review it, then verify and link it. Its saved caption must match any post text in the brief.", jumps: [jump("export","Go to export selection")] };
    return { title: "Waiting for a matching export", detail: "The packet is saved. Render in Studio, register the finished MP4 with the packet IDs, then reload here.", jumps: [jump("studio","Go to Studio link"), reload] };
  }
  return { title: "Check the saved production", detail: "Reopen the production to check its clip and packet before continuing.", jumps: [] };
}
