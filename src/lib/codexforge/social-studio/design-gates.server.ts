import "server-only";
import { getSocialPreview, type SocialPreview, type PreviewStage } from "../social-previews/previews.server";
import { parseSocialBrief, type SocialBrief } from "./social-studio";

export const DESIGN_STAGES = ["character", "scene", "test_shot"] as const;
const upstream = ["character", "scene"] as const;
export type DesignStage = PreviewStage;
export type DesignPreview = SocialPreview & { href: string };
type Decision = "approved" | "changes_requested";
type Gate = { designRevision: number; preview: DesignPreview | null; decision: Decision | null };
export type DesignHistoryEntry = {
  at: string; stage: DesignStage; action: "preview_attached" | Decision | "invalidated"; reason: string;
  productionRevision: number; designRevision: number; previewId: string | null; previewSha256: string | null;
};
export type DesignReview = { stages: Record<DesignStage, Gate>; history: DesignHistoryEntry[] };
export type DesignAction = { action: "attach_preview" | "approve_preview" | "request_changes"; stage: DesignStage; previewId: string; reason?: string };
export class DesignGateError extends Error {
  constructor(readonly code: "wrong_preview" | "invalid_transition" | "invalid_input" | "capacity") { super(code); }
}
const fail = (code: DesignGateError["code"]): never => { throw new DesignGateError(code); };
const hex = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
const rev = (v: number) => Number.isSafeInteger(v) && v > 0;
const empty = (designRevision: number): Gate => ({ designRevision, preview: null, decision: null });
export function createDesignReview(): DesignReview {
  return { stages: { character: empty(1), scene: empty(1), test_shot: empty(1) }, history: [] };
}

/** UI suggestions, not proof of approval or permission to run a job. */
export function openDesignStages(design: DesignReview): DesignStage[] {
  const pending = upstream.filter(stage => design.stages[stage].decision !== "approved");
  return pending.length ? pending : design.stages.test_shot.decision === "approved" ? [] : ["test_shot"];
}

export function nextDesignStage(design: DesignReview): DesignStage | null {
  return openDesignStages(design)[0] ?? null;
}

function verified(productionId: string, stage: DesignStage, id: string, designRevision: number): DesignPreview {
  if (!hex(id)) return fail("invalid_input");
  let p: SocialPreview | null;
  try { p = getSocialPreview(productionId, stage, id); } catch { return fail("wrong_preview"); }
  if (!p || p.productionId !== productionId || p.stage !== stage || p.id !== id || p.designRevision !== designRevision ||
      !hex(p.sha256) || !Number.isSafeInteger(p.byteLength) || p.byteLength < 1 ||
      !(p.kind === "video" && p.mimeType === "video/mp4" || stage !== "test_shot" && p.kind === "image" &&
        (p.mimeType === "image/png" || p.mimeType === "image/jpeg"))) return fail("wrong_preview");
  return { ...p, href: `/api/codexforge/social-previews/${productionId}/${stage}/${id}` };
}

function stillMatches(design: DesignReview, productionId: string, stage: DesignStage) {
  const { preview, designRevision } = design.stages[stage];
  if (!preview) return false;
  const live = verified(productionId, stage, preview.id, designRevision);
  return live.sha256 === preview.sha256 && live.byteLength === preview.byteLength && live.kind === preview.kind &&
    live.mimeType === preview.mimeType && live.href === preview.href && live.productionId === preview.productionId &&
    live.stage === preview.stage && live.designRevision === preview.designRevision;
}

function approved(design: DesignReview, productionId: string, stage: DesignStage) {
  const gate = design.stages[stage];
  if (gate.decision !== "approved" || !gate.preview) return false;
  const events = design.history.filter(row => row.stage === stage), approved = events.at(-1), attachment = events.at(-2);
  return approved?.action === "approved" && attachment?.action === "preview_attached" &&
    approved.productionRevision > attachment.productionRevision && matchesGate(approved,gate) && matchesGate(attachment,gate) &&
    stillMatches(design, productionId, stage);
}

function matchesGate(event: DesignHistoryEntry, gate: Gate) {
  return gate.preview !== null && event.designRevision === gate.designRevision && event.previewId === gate.preview.id && event.previewSha256 === gate.preview.sha256;
}

function afterBothApprovals(design: DesignReview, shotAttachment: DesignHistoryEntry) {
  return upstream.every(stage => {
    const event = design.history.filter(row => row.stage === stage).at(-1);
    return event?.action === "approved" && event.productionRevision < shotAttachment.productionRevision;
  });
}

/** Re-read all three immutable media bindings at handoff, not just the saved flags. */
export function canHandOffDesign(design: DesignReview, productionId: string): boolean {
  try {
    if (!DESIGN_STAGES.every(stage => approved(design, productionId, stage))) return false;
    // A shot reviewed against prior design approvals is not evidence for a
    // newer pair, even if an inconsistent snapshot still has three approved flags.
    const attached = design.history.filter(row => row.stage === "test_shot" && row.action === "preview_attached").at(-1);
    return !!attached && afterBothApprovals(design,attached);
  } catch { return false; }
}

function mutation(design: DesignReview, productionRevision: number, at: string) {
  if (!rev(productionRevision) || !DESIGN_STAGES.every(s => rev(design.stages[s].designRevision) && design.stages[s].designRevision < productionRevision) ||
      (design.history.at(-1)?.productionRevision ?? 0) >= productionRevision ||
      typeof at !== "string" || !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) return fail("invalid_input");
  // Never truncate old IDs or decisions to make space: they protect against replay.
  const next: DesignReview = { stages: { ...design.stages }, history: [...design.history] };
  function log(stage: DesignStage, action: DesignHistoryEntry["action"], reason: string, designRevision: number, p: DesignPreview | null) {
    if (next.history.length >= 240) return fail("capacity");
    next.history.push({ at, stage, action, reason, productionRevision, designRevision, previewId: p?.id ?? null, previewSha256: p?.sha256 ?? null });
  }
  function invalidate(stages: readonly DesignStage[], reason: string) {
    for (const s of stages) {
      log(s, "invalidated", reason, productionRevision, next.stages[s].preview);
      next.stages[s] = empty(productionRevision);
    }
  }
  return { next, log, invalidate };
}

export function invalidateDesignForEdit(design: DesignReview, before: SocialBrief, after: SocialBrief, newProductionRevision: number, at: string): DesignReview {
  const a = parseSocialBrief(before), b = parseSocialBrief(after);
  const changed = (lhs: unknown, rhs: unknown) => JSON.stringify(lhs) !== JSON.stringify(rhs);
  const altered = upstream.filter(stage => changed(a[stage],b[stage]));
  const videoChanged = changed(a.video,b.video);
  if (!altered.length && !videoChanged) return design; // Post changes and production renames leave the design alone.
  const { next, invalidate } = mutation(design,newProductionRevision,at);
  const reasons = [...altered, ...(videoChanged ? ["video"] : [])].join(" and ");
  invalidate([...altered,"test_shot"], `The ${reasons} brief changed.`);
  return next;
}

/** A new immutable asset pin isn't a production approval, even if its settings match. */
export function invalidateDesignForReuse(design: DesignReview, stage: "character" | "scene", newProductionRevision: number, at: string): DesignReview {
  if (stage !== "character" && stage !== "scene") return fail("invalid_input");
  const { next, invalidate } = mutation(design,newProductionRevision,at);
  invalidate([stage,"test_shot"], `A different saved ${stage} version was selected.`);
  return next;
}

export function applyDesignAction(design: DesignReview, productionId: string, action: DesignAction, newProductionRevision: number, at: string): DesignReview {
  const s = action.stage, index = DESIGN_STAGES.indexOf(s), reason = action.reason ?? "";
  if (index === -1 || !hex(action.previewId) || typeof reason !== "string" || reason.length > 400 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(reason) ||
      !["attach_preview", "approve_preview", "request_changes"].includes(action.action) ||
      (action.action === "attach_preview" && reason !== "") || (action.action === "request_changes" && !reason.trim())) return fail("invalid_input");
  if (s === "test_shot" && !upstream.every(stage => approved(design, productionId, stage))) return fail("invalid_transition");
  const { next, log, invalidate } = mutation(design,newProductionRevision,at);
  const gate = design.stages[s], downstream: DesignStage[] = s === "test_shot" ? [] : ["test_shot"];
  if (action.action === "attach_preview") {
    const p = verified(productionId,s,action.previewId,gate.designRevision);
    if (design.history.some(row => row.stage === s && row.action === "preview_attached" && (row.previewId === p.id || row.previewSha256 === p.sha256))) return fail("wrong_preview");
    next.stages[s] = { designRevision: gate.designRevision, preview:p, decision:null };
    log(s,"preview_attached","",gate.designRevision,p);
    invalidate(downstream,`New ${s} evidence was attached.`);
  } else {
    if (!gate.preview || gate.preview.id !== action.previewId || gate.decision !== null) return fail("invalid_transition");
    const attachment = design.history.filter(row => row.stage === s).at(-1);
    if (attachment?.action !== "preview_attached" || !matchesGate(attachment,gate) ||
        (s === "test_shot" && !afterBothApprovals(design,attachment))) return fail("invalid_transition");
    if (!stillMatches(design,productionId,s)) return fail("wrong_preview");
    const decision = action.action === "request_changes" ? "changes_requested" : "approved";
    log(s,decision,reason,gate.designRevision,gate.preview);
    next.stages[s] = { ...gate, decision, designRevision: decision === "changes_requested" ? newProductionRevision : gate.designRevision };
    if (decision === "changes_requested") invalidate(downstream,`Changes were requested for ${s}.`);
  }
  return next;
}
