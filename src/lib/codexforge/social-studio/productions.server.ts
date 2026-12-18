import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { openCreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { parseSocialBrief, isHandoffReady, validPublicPostUrl, type SocialBrief } from "./social-studio";
import { readStudioClipDraft, verifyStudioClipBinding, readStudioClipFence, listStudioClipOptions,
  StudioClipBindingError, type StudioClipBinding, type StudioClipOption } from "./clip-binding.server";
import type { ProductionRecord, ProductionView, ProductionHandoff, SocialStudioCollection, LibraryOrigin, LibraryOrigins } from "./production-types";
import { applyDesignAction, createDesignReview, nextDesignStage, openDesignStages, invalidateDesignForEdit,
  invalidateDesignForReuse, canHandOffDesign, type DesignStage } from "./design-gates.server";
import { readPinnedSettings } from "./library-reuse.server";

const messages = {
  invalid_input: [400, "Check the production fields and try again."],
  not_found: [404, "That local production was not found."],
  conflict: [409, "The production changed. Reload it before saving."],
  request_key_conflict: [409, "That creation key identifies a different brief."],
  incomplete_brief: [409, "Add the character, action, script or beats, and shot specifications before handoff."],
  design_approval_required: [409, "Review and approve the current character, scene and lighting, and test shot before final handoff."],
  invalid_transition: [409, "This action is not available in the current production state."],
  clip_in_use: [409, "This saved clip is already linked to a production. Open that production."],
  wrong_export: [409, "The selected export does not match the saved handoff identities."],
  use_saved_draft: [409, "Edit linked post copy in Saved Clips, then reopen the production."],
  review_schedule: [409, "The scheduled copy changed. Unschedule or confirm a new schedule first."],
  capacity: [409, "The bounded local production store is full."],
  unavailable: [503, "The local production store could not be read or saved."],
} as const;
export class ProductionError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof messages) { super(messages[code][1]); this.status = messages[code][0]; }
}
const fail = (c: keyof typeof messages): never => { throw new ProductionError(c); };
const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const timestamp = () => new Date().toISOString();
const hex = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
const revision = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1;
const code = (e: unknown) => e instanceof Error && "code" in e ? e.code : null;
function fields(v: unknown, keys: string[]): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
}
function brief(input: unknown) {
  try { return parseSocialBrief(input); } catch { return fail("invalid_input"); }
}
function binding(c: StudioClipOption): StudioClipBinding {
  const { clipId, sha256, projectId, characterId, sceneId, renderId } = c;
  return { clipId, sha256, projectId, characterId, sceneId, renderId };
}
type Entry = { createDigest: string; record: ProductionRecord };
type Fence = ReturnType<typeof readStudioClipFence>;
const filename = ["social-studio", "productions.json"], maxBytes = 768 * 1024;
function snapshot(): { entries: Entry[]; raw: Buffer | null } {
  // Absent on a fresh installation: listing Studio must not create sample data or directories.
  try {
    const root = openCreatorNativeRoot([".codexforge","social-clips"], "existing");
    try {
      const raw = root.readFile(filename, maxBytes);
      const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
      if (data.version !== 1 || !Array.isArray(data.entries) || data.entries.length > 128 ||
        data.checksum !== sha(data.entries) || !data.entries.every((e: Entry) =>
          hex(e.createDigest) && hex(e.record.id) && revision(e.record.revision))) return fail("unavailable");
      return { entries: data.entries, raw };
    } finally { root.close(); }
  } catch (e) { if (code(e) === "not_found") return { entries: [], raw: null }; return fail("unavailable"); }
}
function transact<T>(visit: (entries: Entry[]) => { result: T; write?: boolean; fence?: Fence }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { entries, raw } = snapshot();
    const { result, write, fence } = visit(entries);
    if (!write) return result;
    const next = Buffer.from(JSON.stringify({ version: 1, entries, checksum: sha(entries) }));
    if (next.length > maxBytes) return fail("capacity");
    try {
      const root = openCreatorNativeRoot([".codexforge","social-clips"], "persistent");
      try {
        root.ensureDirectory(["social-studio"]);
        const tmp = randomUUID() + ".tmp";
        if (raw) root.writeAtomicReplace(filename, tmp, next, raw, fence?.segments ?? null, fence?.bytes ?? null);
        else root.writeAtomicExclusive(filename, tmp, next, fence?.segments ?? null, fence?.bytes ?? null);
      } finally { root.close(); }
      return result;
    } catch (e) {
      if (code(e) === "fence_mismatch") throw new StudioClipBindingError("draft_changed");
      if (!["compare_mismatch", "already_exists", "busy", "conflict"].includes(String(code(e)))) return fail("unavailable");
    }
  }
  return fail("conflict");
}
function find(entries: Entry[], id: string): ProductionRecord {
  if (!hex(id)) return fail("invalid_input");
  return entries.find(e => e.record.id === id)?.record ?? fail("not_found");
}
const noOrigins = (): LibraryOrigins => ({character:null,scene:null});
const exactPin = (origin: LibraryOrigin | null) => origin?.status === "pinned" ? {assetId:origin.assetId,version:origin.version} : null;
function present(record: ProductionRecord): ProductionView {
  // Records made before the bank have no ancestry; never infer it from similar settings.
  const libraryOrigins = record.libraryOrigins ?? noOrigins();
  const out: ProductionView = { ...record, recordedStatus: record.status, linkedDraft: null, draftHref: null,
    clipAvailability: "not_linked", scheduleNeedsReview: false, nextStage:nextDesignStage(record.design),
    openStages:openDesignStages(record.design),libraryOrigins,
    libraryRefs:{character:exactPin(libraryOrigins.character),scene:exactPin(libraryOrigins.scene)} };
  if (!record.clip) return out;
  try {
    const live = readStudioClipDraft(record.clip);
    out.clipAvailability = "available";
    out.linkedDraft = live.draft; out.draftHref = live.draftHref;
    if (!record.posted) out.brief = { ...record.brief, post: { ...record.brief.post, copy: live.draft.text } };
    if (record.schedule && live.draft.revision !== record.schedule.draftRevision) {
      out.scheduleNeedsReview = true; out.status = "ready_to_review";
    }
  } catch (e) {
    if (!(e instanceof StudioClipBindingError)) throw e;
    out.clipAvailability = "unavailable";
    if (!record.posted) out.status = record.handoff ? "in_production" : "planned";
    out.scheduleNeedsReview = record.schedule !== null;
  }
  return out;
}
export function listProductions(): SocialStudioCollection {
  const productions = snapshot().entries.map(({record}) => {
    const v = present(record);
    return { id: v.id, revision: v.revision, title: v.brief.title, characterName: v.brief.character.name,
      status: v.status, updatedAt: v.updatedAt, clipId: v.clip?.clipId ?? null, referenceClipId:v.referenceClip?.clipId ?? null,
      clipAvailability: v.clipAvailability,
      scheduleNeedsReview: v.scheduleNeedsReview, plannedAt: v.brief.post.plannedAt, platform: v.brief.post.platform };
  }).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  // A reference retained by a redesign still belongs to that production. The original
  // remains in Saved Clips, but must not be offered as a new production or new output.
  const references = new Set(productions.filter(p => p.referenceClipId !== p.clipId).map(p => p.referenceClipId));
  return { productions, clips: listStudioClipOptions().filter(c => !references.has(c.clipId)) };
}
export function getProduction(id: string): ProductionView { return present(find(snapshot().entries,id)); }
function assertUniqueClip(entries: Entry[], clipId: string, id: string) {
  if (entries.some(({record}) => record.id !== id &&
      (record.clip?.clipId === clipId || record.referenceClip?.clipId === clipId))) return fail("clip_in_use");
}
export function createProduction(body: unknown) {
  const adopt = fields(body, ["requestKey","brief","clip","expectedDraftRevision"]);
  if ((!adopt && !fields(body, ["requestKey","brief"])) || typeof body.requestKey !== "string" ||
    !/^[a-f0-9]{32}$/u.test(body.requestKey) || (adopt && !revision(body.expectedDraftRevision))) return fail("invalid_input");
  const b = brief(body.brief), id = sha(["social-production/1", body.requestKey]);
  const creation = sha([b, adopt ? Object.entries(body.clip ?? {}).sort(([a],[c]) => a.localeCompare(c)) : null, body.expectedDraftRevision ?? null]);
  return present(transact(entries => {
    const old = entries.find(e => e.record.id === id);
    if (old) return old.createDigest === creation ? { result: old.record } : fail("request_key_conflict");
    if (entries.length >= 128) return fail("capacity");
    const selected = adopt ? verifyStudioClipBinding(body.clip, body.expectedDraftRevision as number) : null;
    const clip = selected && binding(selected);
    if (clip) assertUniqueClip(entries, clip.clipId, id);
    if (selected && b.post.copy && b.post.copy !== selected.draft.text) return fail("use_saved_draft");
    const source = clip ? { projectId:clip.projectId, characterId:clip.characterId, sceneId:clip.sceneId } :
      { projectId:"studio-" + id, characterId:"character-" + id, sceneId:"scene-" + id };
    const now = timestamp();
    const record: ProductionRecord = { id, revision:1, status:clip ? "ready_to_review" : "planned", createdAt:now, updatedAt:now,
      brief: selected ? { ...b, post: { ...b.post, copy:selected.draft.text } } : b, source,
      handoff:null, clip, clipOrigin:clip ? "existing_export" : null, schedule:null, posted:null,
      referenceClip:clip, design:createDesignReview(), previewHandoff:null, libraryOrigins:noOrigins() };
    entries.push({ createDigest:creation, record });
    return { result:record, write:true, fence:clip ? readStudioClipFence(clip, body.expectedDraftRevision as number) : undefined };
  }));
}
const creative = (b: SocialBrief) => sha([b.title,b.character,b.scene,b.video]);
const bump = (p: ProductionRecord) => { p.revision++; p.updatedAt = timestamp(); return p; };
function forEdit(entries: Entry[], id: string, expected: unknown) {
  if (!revision(expected)) return fail("invalid_input");
  const p = find(entries,id);
  if (p.revision !== expected) return fail("conflict");
  if (p.posted) return fail("invalid_transition");
  return p;
}
export function editProduction(id: string, body: unknown) {
  if (!fields(body, ["expectedRevision","brief"])) return fail("invalid_input");
  const b = brief(body.brief);
  return present(transact(entries => {
    const p = forEdit(entries,id,body.expectedRevision);
    const live = p.clip && readStudioClipDraft(p.clip);
    if (live && live.draft.text !== b.post.copy) return fail("use_saved_draft");
    const fence = p.clip && live ? readStudioClipFence(p.clip,live.draft.revision) : undefined;
    if (creative(p.brief) !== creative(b)) {
      p.design = invalidateDesignForEdit(p.design,p.brief,b,p.revision+1,timestamp());
      for (const stage of ["character","scene"] as const) {
        const origin = p.libraryOrigins?.[stage];
        if (origin?.status === "pinned" && sha(p.brief[stage]) !== sha(b[stage])) {
          p.libraryOrigins[stage] = { ...origin, status:"forked", forkedAtRevision:p.revision+1 };
        }
      }
      p.previewHandoff = null;
      p.handoff = null; p.clip = null; p.clipOrigin = null; p.status = "planned";
    } else if (p.schedule) p.status = "ready_to_review";
    p.schedule = null; p.brief = b;
    return { result:bump(p), write:true, fence };
  }));
}
function handoff(p: ProductionRecord): ProductionHandoff {
  const approvals = (["character","scene","test_shot"] as const).map(stage => {
    const s = p.design.stages[stage];
    if (!s.preview || s.decision !== "approved") return fail("design_approval_required");
    return {stage,designRevision:s.designRevision,previewId:s.preview.id,sha256:s.preview.sha256};
  });
  const digest = sha(["local-unreal-handoff/1",p.id,p.revision,p.source,p.brief,approvals]);
  return { version:1, productionId:p.id, briefRevision:p.revision, brief:structuredClone(p.brief), digest, createdAt:timestamp(),
    target:"local_unreal_studio", visualGoal:"original_photorealistic_character", studioHref:"http://127.0.0.1:3379/animation-studio",
    approvals, expectedExport:{...p.source,renderId:"render-" + digest},
    steps:["Use the saved appearance, wardrobe and action to build or select the original character in local Unreal/Studio.",
      "Stage and render the saved shots locally. Check likeness consistency, lighting, movement, timing and captions.",
      "Review the finished MP4. Register it in Vivienne Saved Clips using the expected export IDs and its actual SHA-256, then link it here."] };
}
export function actOnProduction(id: string, input: unknown) {
  if (!input || typeof input !== "object" || !Object.hasOwn(input,"action")) return fail("invalid_input");
  const body = input as Record<string,unknown>;
  const action = body.action;
  const needsDraft = action === "schedule" || action === "link_clip" || action === "record_posted";
  const review = action === "approve_preview" || action === "request_changes";
  const evidence = review || action === "attach_preview";
  const reuse = action === "use_library_asset";
  const previewStage = action === "preview_handoff" && Object.hasOwn(body,"stage");
  if ((!needsDraft && !evidence && !reuse && action !== "handoff" && action !== "preview_handoff" && action !== "start_design" && action !== "unschedule") ||
    !fields(body, ["action","expectedRevision", ...(needsDraft ? ["expectedDraftRevision"] : []),
      ...(previewStage ? ["stage"] : []), ...(reuse ? ["stage","assetId","version"] : []),
      ...(evidence ? ["stage","previewId"] : []), ...(review ? ["reason"] : []),
      ...(action === "link_clip" ? ["clip"] : []), ...(action === "record_posted" ? ["publicUrl"] : [])]) ||
    (needsDraft && !revision(body.expectedDraftRevision))) return fail("invalid_input");
  return present(transact(entries => {
    const p = forEdit(entries,id,body.expectedRevision);
    let fence: Fence | undefined;
    if (reuse) {
      if (p.status !== "planned") return fail("invalid_transition");
      if ((body.stage !== "character" && body.stage !== "scene") || !hex(body.assetId) || !revision(body.version)) return fail("invalid_input");
      const pin = readPinnedSettings(body.stage,body.assetId,body.version,p.id);
      const before = p.libraryOrigins?.[pin.kind];
      if (before?.assetId === pin.assetId && before.version === pin.version && before.status === "pinned") {
        return {result:p}; // Same binding at the current CAS revision: do not discard fresh target approvals.
      }
      const at = timestamp();
      p.brief = pin.kind === "character" ? {...p.brief,character:pin.settings} : {...p.brief,scene:pin.settings};
      p.libraryOrigins = { ...(p.libraryOrigins ?? noOrigins()), [pin.kind]:{ assetId:pin.assetId,version:pin.version,
        status:"pinned",appliedRevision:p.revision+1,appliedAt:at,forkedAtRevision:null } };
      p.design = invalidateDesignForReuse(p.design,pin.kind,p.revision+1,at);
      p.previewHandoff = null;
    } else if (action === "start_design") {
      if (p.status !== "ready_to_review" || p.clipOrigin !== "existing_export" || !p.clip) return fail("invalid_transition");
      // Work on the already linked project and character, without relabeling its older export.
      const live = readStudioClipDraft(p.clip);
      fence = readStudioClipFence(p.clip,live.draft.revision);
      p.brief.post.copy = live.draft.text; p.clip = null; p.clipOrigin = null; p.status = "planned";
    } else if (evidence || action === "preview_handoff") {
      if (p.status !== "planned") return fail("invalid_transition");
      const stage = (evidence || previewStage ? body.stage : nextDesignStage(p.design)) as DesignStage | null;
      if (!stage || !["character","scene","test_shot"].includes(stage)) return fail("invalid_transition");
      if (action === "preview_handoff" && !openDesignStages(p.design).includes(stage)) return fail("invalid_transition");
      const b = p.brief;
      const complete = stage === "character" ? [b.character.name,b.character.appearance,b.character.wardrobe,b.character.action].every(s => s.trim()) :
        stage === "scene" ? b.scene.setting !== "unspecified" && b.scene.timeOfDay !== "unspecified" && b.scene.description.trim() && b.scene.lighting.trim() :
        isHandoffReady(b);
      if (!complete) return fail("incomplete_brief");
      if (action === "preview_handoff") {
        p.previewHandoff = { version:1,target:"local_unreal_studio",purpose:"preview_only",stage,designRevision:p.design.stages[stage].designRevision,
          briefRevision:p.revision,productionId:p.id,brief:structuredClone(b),source:{...p.source},studioHref:"http://127.0.0.1:3379/animation-studio" };
      } else {
        if (typeof body.previewId !== "string" || (review && typeof body.reason !== "string")) return fail("invalid_input");
        p.design = applyDesignAction(p.design,p.id,{action:action as "attach_preview"|"approve_preview"|"request_changes",
          stage,previewId:body.previewId,...(review && {reason:body.reason as string})},p.revision+1,timestamp());
        p.previewHandoff = null;
      }
    } else if (action === "handoff") {
      if (p.status !== "planned") return fail("invalid_transition");
      if (!isHandoffReady(p.brief)) return fail("incomplete_brief");
      if (!canHandOffDesign(p.design,p.id)) return fail("design_approval_required");
      p.handoff = handoff(p); p.status = "in_production";
    } else if (action === "link_clip") {
      if (p.status !== "in_production" || !p.handoff) return fail("invalid_transition");
      if (!canHandOffDesign(p.design,p.id)) return fail("design_approval_required");
      const selected = verifyStudioClipBinding(body.clip, body.expectedDraftRevision as number), clip = binding(selected);
      const wanted = p.handoff.expectedExport;
      if (wanted.projectId !== clip.projectId || wanted.characterId !== clip.characterId ||
        wanted.sceneId !== clip.sceneId || wanted.renderId !== clip.renderId) return fail("wrong_export");
      assertUniqueClip(entries,clip.clipId,id);
      if (p.brief.post.copy && p.brief.post.copy !== selected.draft.text) return fail("use_saved_draft");
      fence = readStudioClipFence(clip,selected.draft.revision);
      p.clip = clip; p.clipOrigin = "handoff_export"; p.status = "ready_to_review"; p.brief.post.copy = selected.draft.text;
    } else if (action === "unschedule") {
      if (!p.schedule) return fail("invalid_transition");
      p.schedule = null; p.status = "ready_to_review";
    } else {
      if (!p.clip || (p.status !== "ready_to_review" && p.status !== "scheduled_locally")) return fail("invalid_transition");
      const live = verifyStudioClipBinding(p.clip,body.expectedDraftRevision as number);
      const { platform, plannedAt } = p.brief.post;
      if (!live.draft.text.trim() || platform === "unspecified") return fail("invalid_transition");
      fence = readStudioClipFence(p.clip,live.draft.revision);
      p.brief.post.copy = live.draft.text;
      if (action === "schedule") {
        if (!plannedAt || Date.parse(plannedAt) <= Date.now()) return fail("invalid_transition");
        p.status = "scheduled_locally"; p.schedule = { plannedAt, platform, draftRevision:live.draft.revision, clipId:p.clip.clipId };
      } else {
        if (p.schedule && p.schedule.draftRevision !== live.draft.revision) return fail("review_schedule");
        if (!validPublicPostUrl(body.publicUrl,platform)) return fail("invalid_input");
        p.status = "manually_posted"; p.posted = { publicUrl:body.publicUrl, recordedAt:timestamp(),
          platform, copy:live.draft.text, draftRevision:live.draft.revision, clipId:p.clip.clipId }; p.schedule = null;
      }
    }
    return { result:bump(p), write:true, fence };
  }));
}
