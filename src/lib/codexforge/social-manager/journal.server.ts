import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { openCreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { validPublicPostUrl, SOCIAL_PLATFORMS } from "../social-studio/social-studio";
import { MANAGER_PLATFORMS, parsePayload, permalink, postKey } from "./payload";
import { composeProviderCaption } from "./provider-binding";
import { parseDeliveryTarget, validDeliveryCopy, validProviderReference } from "./delivery-target.server";
import { parseMetricInput } from "./metrics";
import type { ManagerEvent, ManagerRecord } from "./types";

const failures = {
  invalid_input:[400,"Check the manager fields and try again."], not_found:[404,"That local queue item was not found."],
  conflict:[409,"The item or its source changed. Reopen it before continuing."],
  request_key_conflict:[409,"That creation key already identifies a different request."],
  invalid_state:[409,"That action is not available in this state."], approval_mismatch:[409,"Review the exact current account and payload first."],
  duplicate_post:[409,"That published post is already recorded or is the original repost source."],
  metric_conflict:[409,"Different results were already recorded for that source and observation time."],
  delivery_locked:[409,"A configured delivery cannot be changed or executed through the manual queue."],
  media_unavailable:[409,"The selected production's exact saved video could not be verified."],
  capacity:[409,"The local manager journal is full."], unavailable:[503,"The local manager journal could not be verified or saved."],
} as const;
export class ManagerError extends Error {
  readonly status:number;
  constructor(readonly code:keyof typeof failures) {super(failures[code][1]); this.status = failures[code][0];}
}
export const fail = (code:keyof typeof failures):never => {throw new ManagerError(code);};
export function fields(v:unknown, keys:readonly string[]): v is Record<string,unknown> {
  return typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype &&
    Reflect.ownKeys(v).length === keys.length && keys.every(k => {
      const d = Object.getOwnPropertyDescriptor(v,k); return d?.enumerable === true && "value" in d;
    });
}
export const hex = (v:unknown):v is string => typeof v === "string" && v.length === 64 && /^[a-f0-9]+$/u.test(v);
export const rev = (v:unknown):v is number => Number.isSafeInteger(v) && (v as number) > 0;
export const digest = (v:unknown):string => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const reviewDigest = (r:Pick<ManagerRecord,"id"|"source"|"payload"|"reviewedCaption"|"deliveryTarget">) =>
  digest([r.deliveryTarget ? "social-manager/fixture-delivery/1" : "social-manager/review/1",
    r.id,r.source,r.payload,r.reviewedCaption,r.deliveryTarget]);
export function checked<T>(parse:()=>T):T {
  try { return parse(); } catch(e) { if (e instanceof RangeError) return fail("invalid_input"); throw e; }
}
export function utc(value:unknown):value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
type Attempt = {mode:"synthetic"; pid:number; identity:string; resolution:null|"published"|"not_published"};
export type Entry = {createDigest:string; reservationId:string|null; record:ManagerRecord; attempt?:Attempt};
export function find(entries:Entry[],id:string) {
  if (!hex(id)) return fail("invalid_input");
  return entries.find(e=>e.record.id===id) ?? fail("not_found");
}
export function current(entry:Entry,expected:unknown) {
  if (!rev(expected)) return fail("invalid_input");
  if (entry.record.revision !== expected) return fail("conflict");
  return entry.record;
}
export function event(r:ManagerRecord,action:ManagerEvent["action"],at:string) {
  if (r.history.length >= 192) return fail("capacity");
  r.revision++; r.updatedAt=at;
  r.history.push({action,revision:r.revision,at,payloadDigest:r.payloadDigest});
}
const rootPath = [".codexforge","social-manager"], file = ["journal-v1.json"], limit = 768*1024;
const errorCode = (e:unknown) => e instanceof Error && "code" in e ? e.code : null;

function validSource(source:ManagerRecord["source"]) {
  if (source.kind==="repost") return fields(source,["kind","platform","permalink","ownership"]) &&
    source.ownership==="operator_confirmed" && MANAGER_PLATFORMS.includes(source.platform) &&
    permalink(source.platform,source.permalink)===source.permalink;
  if (source.kind!=="production" || !fields(source,["kind","productionId","productionRevision","projectId","title","clip","draftRevision","permalink"]) ||
      !hex(source.productionId) || !rev(source.productionRevision) || typeof source.projectId!=="string" || !source.projectId ||
      typeof source.title!=="string" || (source.permalink!==null && !SOCIAL_PLATFORMS.some(p=>validPublicPostUrl(source.permalink,p)))) return false;
  const c=source.clip;
  return c===null ? source.draftRevision===null : rev(source.draftRevision) &&
    fields(c,["clipId","sha256","projectId","characterId","sceneId","renderId"]) && hex(c.clipId) && hex(c.sha256) &&
    c.projectId===source.projectId && typeof c.characterId==="string" && !!c.characterId && typeof c.renderId==="string" &&
    !!c.renderId && (c.sceneId===null || typeof c.sceneId==="string");
}

// The only allowed suffix after a reservation: one optional sender outcome, then
// at most one explicit human reconciliation. Neither can reopen the item.
function verifiedAttempt(e:Entry, reserved:ManagerEvent):boolean {
  const {record:r,attempt:a}=e, d=r.delivery, p=r.publication;
  if (!hex(e.reservationId) || !fields(a,["mode","pid","identity","resolution"]) ||
      a.mode!=="synthetic" || !rev(a.pid) || a.pid>0xffffffff || typeof a.identity!=="string" ||
      !/^windows-filetime:[1-9][0-9]{0,19}$/u.test(a.identity) ||
      !fields(d,["status","reservedAt","updatedAt","payloadDigest","providerReference","submissionReference"]) ||
      d.reservedAt!==reserved.at || d.updatedAt!==r.updatedAt || d.payloadDigest!==r.payloadDigest ||
      r.metrics.length || r.approval?.revision!==reserved.revision-2) return false;
  const tail=r.history.slice(reserved.revision);
  const resolved=a.resolution===null ? null : tail.pop();
  if (tail.length>1 || (a.resolution!==null && !resolved)) return false;
  const outcome=tail[0]?.action;
  if (outcome==="delivery_published") {
    return !resolved && r.state==="published_by_provider" && d.status==="published" && d.submissionReference===null &&
      validProviderReference("published",d.providerReference) &&
      fields(p,["permalink","publishedAt","recordedAt","source","providerReference"]) &&
      p.source==="provider" && p.providerReference===d.providerReference && p.permalink==="https://youtube.com/watch?v="+d.providerReference &&
      p.publishedAt===r.updatedAt && p.recordedAt===r.updatedAt;
  }
  if (d.providerReference!==null) return false;
  if (outcome==="delivery_submitted") {
    if (!validProviderReference("submitted",d.submissionReference)) return false;
  } else if (d.submissionReference!==null || (outcome!==undefined && outcome!=="delivery_uncertain")) return false;
  if (!resolved) {
    if (p!==null) return false;
    if (!outcome) return d.status==="reserved" && r.state==="delivery_reserved";
    return outcome==="delivery_submitted" ? d.status==="submitted" && r.state==="delivery_pending"
      : d.status==="uncertain" && r.state==="delivery_uncertain";
  }
  // A human check is not a provider receipt, including after a worker disappeared.
  if (d.status!=="uncertain") return false;
  if (a.resolution==="not_published") return resolved.action==="delivery_uncertain" && r.state==="delivery_uncertain" && p===null;
  return a.resolution==="published" && resolved.action==="record_published" && r.state==="published_manually" &&
    fields(p,["permalink","publishedAt","recordedAt","source","providerReference"]) &&
    p.source==="manual" && p.providerReference===null && utc(p.publishedAt) && p.publishedAt>=reserved.at &&
    p.publishedAt<=r.updatedAt && p.recordedAt===r.updatedAt && !!p.permalink && permalink("youtube",p.permalink)===p.permalink;
}

// The checksum catches damaged writes. Independently validate approval, evidence
// and transitions both when opening a journal and before replacing one.
function verifiedEntry(e:Entry):boolean {
  const keys=["createDigest","reservationId","record"];
  if (e.attempt) keys.push("attempt");
  if (!fields(e,keys) || !hex(e.createDigest)) return false;
  const r=e.record;
  if (!fields(r,["id","revision","state","createdAt","updatedAt","source","payload","reviewedCaption","deliveryTarget",
      "delivery","payloadDigest","approval","publication","metrics","history"]) ||
      !hex(r.id) || !rev(r.revision) || !utc(r.createdAt) || !utc(r.updatedAt) || !validSource(r.source) ||
      digest(parsePayload(r.payload))!==digest(r.payload) ||
      composeProviderCaption(r.payload)!==r.reviewedCaption || reviewDigest(r)!==r.payloadDigest ||
      !Array.isArray(r.metrics) || r.metrics.length>128 || !Array.isArray(r.history) ||
      r.history.length!==r.revision || r.revision>192) return false;

  if (r.deliveryTarget!==null && (r.source.kind!=="production" || !r.source.clip ||
      r.payload.platform!==r.deliveryTarget.provider || digest(parseDeliveryTarget(r.deliveryTarget))!==digest(r.deliveryTarget) ||
      !validDeliveryCopy(r.deliveryTarget,r.reviewedCaption))) return false;
  let state:ManagerRecord["state"] = "draft", bound=false;
  let reserved:ManagerEvent|null=null;
  let approval:ManagerEvent|null=null, publication:ManagerEvent|null=null, samples=0;
  const observations=new Set<string>();
  for (const [i,h] of r.history.entries()) {
    if (!fields(h,["action","revision","at","payloadDigest"]) || h.revision!==i+1 || !utc(h.at) || !hex(h.payloadDigest)) return false;
    const prior=r.history[i-1];
    if (!prior) { if (h.action!=="created" || h.at!==r.createdAt) return false; continue; }
    if (reserved) {
      if (h.payloadDigest!==reserved.payloadDigest) return false;
      continue;
    }
    if ((h.action==="edited" || h.action==="bind_target") && (state==="approved" || state==="draft") && h.payloadDigest!==prior.payloadDigest) {
      bound=h.action==="bind_target";
      if (bound && process.env.NODE_ENV!=="test") return false;
      state="draft"; approval=null; continue;
    }
    if (h.payloadDigest!==prior.payloadDigest) return false;
    if (h.action==="approved" && state==="draft") {
      state="approved"; approval=h;
    } else if (h.action==="reserve_delivery" && state==="approved" && bound) {
      reserved=h;
    } else if (h.action==="record_published" && state==="approved" && !bound) {
      state="published_manually"; publication=h;
    } else if (h.action==="record_metrics" && state==="published_manually" && r.publication) {
      const m=r.metrics[samples++];
      if (!fields(m,["source","recordedAt","observedAt","values"]) || m.source!=="manual" ||
          m.recordedAt!==h.at || observations.has(m.observedAt)) return false;
      parseMetricInput({observedAt:m.observedAt,values:m.values},r.publication.publishedAt,m.recordedAt);
      observations.add(m.observedAt);
    } else return false;
  }
  const a=r.approval, p=r.publication, last=r.history[r.history.length-1];
  if (bound!==(r.deliveryTarget!==null) || last.at!==r.updatedAt || last.payloadDigest!==r.payloadDigest || samples!==r.metrics.length) return false;
  if (approval ? (!fields(a,["revision","payloadDigest","approvedAt","accountId","platform"]) ||
      a.revision!==approval.revision-1 || a.payloadDigest!==approval.payloadDigest || a.approvedAt!==approval.at ||
      a.platform!==r.payload.platform || a.accountId!==(r.deliveryTarget?.accountId??r.payload.accountId)) : a!==null) return false;
  if (reserved) return verifiedAttempt(e,reserved);
  if (r.state!==state || r.delivery!==null || e.reservationId!==null || e.attempt) return false;
  if (!publication) return p===null;
  if (!fields(p,["permalink","publishedAt","recordedAt","source","providerReference"]) ||
      p.source!=="manual" || p.providerReference!==null || !utc(p.publishedAt) || p.recordedAt!==publication.at || p.publishedAt>p.recordedAt ||
      !p.permalink || permalink(r.payload.platform,p.permalink)!==p.permalink) return false;
  return r.source.kind!=="repost" || r.source.platform!==r.payload.platform ||
    postKey(r.payload.platform,p.permalink)!==postKey(r.source.platform,r.source.permalink);
}

function verifyEntries(entries:Entry[]) {
  const ids=new Set<string>(), posts=new Set<string>(), attempts=new Set<string>();
  for (const entry of entries) {
    const r=entry.record;
    if (!verifiedEntry(entry) || ids.has(r.id)) return fail("unavailable");
    ids.add(r.id);
    if (entry.reservationId) {
      if (attempts.has(entry.reservationId)) return fail("unavailable");
      attempts.add(entry.reservationId);
    }
    if (r.publication?.permalink) {
      const key=postKey(r.payload.platform,r.publication.permalink);
      if (posts.has(key)) return fail("unavailable");
      posts.add(key);
    }
  }
}

function load():{entries:Entry[]; raw:Buffer|null} {
  try {
    const root = openCreatorNativeRoot(rootPath,"existing");
    try {
      const raw = root.readFile(file,limit);
      const d = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
      if (d.version!==1 || !Array.isArray(d.entries) || d.entries.length>128 || d.checksum!==digest(d.entries)) return fail("unavailable");
      verifyEntries(d.entries);
      return {entries:d.entries,raw};
    } finally {root.close();}
  } catch(e) {if (errorCode(e)==="not_found") return {entries:[],raw:null}; return fail("unavailable");}
}
export const readJournal = () => load().entries;

/** All mutation callbacks are local and repeatable. Never perform transport inside CAS. */
export function transact<T>(visit:(entries:Entry[])=>{result:T; write?:boolean}):T {
  for (let attempt=0;attempt<5;attempt++) {
    const {raw,entries}=load();
    const {result,write}=visit(entries);
    if (!write) return result;
    const next=Buffer.from(JSON.stringify({version:1,entries,checksum:digest(entries)}));
    // Leave room for each in-flight receipt and possible manual resolution even
    // when another item is edited while the sender is outside this transaction.
    let headroom=0;
    for (const {record:r,attempt} of entries) {
      if (attempt?.resolution!==null || r.state==="published_by_provider") continue;
      const remaining=r.state==="delivery_reserved"?2:1;
      if (r.history.length+remaining>192) return fail("capacity");
      headroom+=remaining*1024;
    }
    if (entries.length>128 || next.length+headroom>limit) return fail("capacity");
    try { verifyEntries(entries); } catch { return fail("unavailable"); }
    try {
      const root=openCreatorNativeRoot(rootPath,"persistent");
      try {
        const temp=randomUUID()+".tmp";
        if (raw) root.writeAtomicReplace(file,temp,next,raw,null,null);
        else root.writeAtomicExclusive(file,temp,next);
      } finally {root.close();}
      return result;
    } catch(e) {if (!["compare_mismatch","already_exists","busy","conflict"].includes(String(errorCode(e)))) return fail("unavailable");}
  }
  return fail("conflict");
}
