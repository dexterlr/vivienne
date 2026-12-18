import "server-only";
import { getProduction } from "../social-studio/productions.server";
import { verifyStudioClipBinding } from "../social-studio/clip-binding.server";
import { MANAGER_PLATFORMS, parsePayload, permalink, postKey, relevantHashtags, type ManagerPlatform } from "./payload";
import { composeProviderCaption } from "./provider-binding";
import { METRIC_NAMES, parseMetricInput, projectMetrics, suggestFromResults } from "./metrics";
import { checked,current,digest,event,fail,fields,find,hex,readJournal,rev,reviewDigest,transact,utc,type Entry } from "./journal.server";
import type { ManagerCollection, ManagerItem, ManagerRecord, ManagerSource, SourceInput } from "./types";

function sourceInput(raw:unknown): SourceInput {
  if (fields(raw,["kind","productionId","expectedRevision"]) && raw.kind==="production" && hex(raw.productionId) && rev(raw.expectedRevision))
    return {kind:raw.kind,productionId:raw.productionId,expectedRevision:raw.expectedRevision};
  if (fields(raw,["kind","platform","permalink","confirmOwnership"]) && raw.kind==="repost" && raw.confirmOwnership===true &&
      MANAGER_PLATFORMS.some(p=>p===raw.platform)) {
    const platform=raw.platform as ManagerPlatform;
    return {kind:raw.kind,platform,permalink:checked(()=>permalink(platform,raw.permalink)),confirmOwnership:true};
  }
  return fail("invalid_input");
}
function capture(spec:SourceInput):ManagerSource {
  if (spec.kind==="repost") return {kind:"repost",platform:spec.platform,permalink:spec.permalink,ownership:"operator_confirmed"};
  const p=getProduction(spec.productionId);
  if (p.revision!==spec.expectedRevision) return fail("conflict");
  if (p.clip) {
    if (p.clipAvailability!=="available" || !p.linkedDraft) return fail("media_unavailable");
    // Pin the registered source at capture time, never silently re-read it to alter an approved post.
    // This is not permission to upload the clip, and the operator's editable caption is independent.
    verifyStudioClipBinding(p.clip,p.linkedDraft.revision);
  }
  return {kind:"production",productionId:p.id,productionRevision:p.revision,projectId:p.source.projectId,title:p.brief.title,
    clip:p.clip,draftRevision:p.linkedDraft?.revision??null,permalink:p.posted?.publicUrl??null};
}
export function view(r:ManagerRecord):ManagerItem {
  // Studio titles can contain joined emoji. Treat joiners as word separators
  // for optional tag suggestions only; never rewrite the saved source title.
  const title=r.source.kind==="production"?r.source.title.replace(/[\u200c\u200d]/gu," "):"";
  const text=title+" "+r.payload.caption;
  return {...r,latestMetrics:projectMetrics(r.metrics),suggestedHashtags:relevantHashtags(r.payload.platform,text)};
}
export function getManagerItem(id:string) {return view(find(readJournal(),id).record);}
export function listManagerItems():ManagerCollection {
  const items=readJournal().map(e=>view(e.record)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id));
  const suggestions=suggestFromResults(items.flatMap(i=>i.publication&&!i.delivery?[{id:i.id,platform:i.payload.platform,
    accountId:i.payload.accountId,
    kind:i.source.kind==="production"?"original" as const:"repost" as const,publishedAt:i.publication.publishedAt,snapshots:i.metrics}]:[]));
  return {items,suggestions};
}
export function createManagerItem(raw:unknown) {
  if (!fields(raw,["requestKey","source","payload"]) || typeof raw.requestKey!=="string" || raw.requestKey.length!==32 ||
      !/^[a-f0-9]+$/u.test(raw.requestKey)) return fail("invalid_input");
  const id=digest(["social-manager/item/1",raw.requestKey]), spec=sourceInput(raw.source), payload=checked(()=>parsePayload(raw.payload));
  const createDigest=digest([spec,payload]);
  return transact(entries=>{
    const prior=entries.find(e=>e.record.id===id);
    if (prior) return prior.createDigest===createDigest?{result:view(prior.record)}:fail("request_key_conflict");
    const at=new Date().toISOString();
    const r:ManagerRecord={id,source:capture(spec),payload,createdAt:at,updatedAt:at,state:"draft",revision:0,reviewedCaption:checked(()=>composeProviderCaption(payload)),
      deliveryTarget:null,delivery:null,approval:null,publication:null,payloadDigest:"",metrics:[],history:[]};
    r.payloadDigest=reviewDigest(r); event(r,"created",at);
    entries.push({createDigest,record:r,reservationId:null});
    return {result:view(r),write:true};
  });
}
function editable(r:ManagerRecord, allowReDraft=false) {
  if (r.delivery || (r.deliveryTarget && !allowReDraft)) return fail("delivery_locked");
  if (r.publication || (r.state!=="draft" && r.state!=="approved")) return fail("invalid_state");
}
export function editManagerItem(id:string,raw:unknown) {
  const changeSource=fields(raw,["expectedRevision","payload","source"]);
  if (!changeSource && !fields(raw,["expectedRevision","payload"])) return fail("invalid_input");
  const data=raw as Record<string,unknown>;
  const payload=checked(()=>parsePayload(data.payload)),spec=changeSource?sourceInput(data.source):null;
  return transact(entries=>{
    const r=current(find(entries,id),data.expectedRevision); editable(r,true);
    const source=spec?capture(spec):r.source;
    if (digest([r.payload,r.source])===digest([payload,source])) return {result:view(r)};
    r.source=source; r.payload=payload; r.reviewedCaption=checked(()=>composeProviderCaption(payload));
    r.deliveryTarget=null; r.approval=null; r.state="draft";
    r.payloadDigest=reviewDigest(r); event(r,"edited",new Date().toISOString());
    return {result:view(r),write:true};
  });
}
export function uniquePermalink(entries:Entry[],r:ManagerRecord,url:string) {
  const key=postKey(r.payload.platform,url);
  if ((r.source.kind==="repost" && r.source.platform===r.payload.platform && postKey(r.source.platform,r.source.permalink)===key) ||
    entries.some(e=>e.record.id!==r.id && e.record.payload.platform===r.payload.platform && e.record.publication?.permalink &&
      postKey(r.payload.platform,e.record.publication.permalink)===key)) return fail("duplicate_post");
}
/** Snapshot identity is (post, provenance, observation time); none of its counters are additive. */
function appendManualMetrics(r:ManagerRecord,raw:unknown,at:string,expected:number) {
  if (r.state!=="published_manually" || r.publication?.source!=="manual" || r.delivery || r.deliveryTarget) return fail("invalid_state");
  const m=checked(()=>parseMetricInput(raw,r.publication!.publishedAt,at));
  const prior=r.metrics.find(v=>v.source==="manual" && v.observedAt===m.observedAt);
  if (!rev(expected)||expected>r.revision) return fail("conflict");
  if (prior) {
    if (!METRIC_NAMES.every(k=>prior.values[k]===m.values[k])) return fail("metric_conflict");
    return {result:view(r)};
  }
  if (expected!==r.revision) return fail("conflict");
  if (r.metrics.length>=128) return fail("capacity");
  r.metrics.push({...m,recordedAt:at,source:"manual"}); event(r,"record_metrics",at);
  return {result:view(r),write:true};
}
export function actOnManagerItem(id:string,raw:unknown) {
  if (fields(raw,["action","expectedRevision","observedAt","values"]) && raw.action==="record_metrics" && rev(raw.expectedRevision)) {
    const expected=raw.expectedRevision;
    return transact(entries=>appendManualMetrics(find(entries,id).record,{observedAt:raw.observedAt,values:raw.values},new Date().toISOString(),expected));
  }
  const approve=fields(raw,["action","expectedRevision","payloadDigest"]) && raw.action==="approve";
  const publish=fields(raw,["action","expectedRevision","payloadDigest","permalink","publishedAt"]) && raw.action==="record_published";
  if (!approve && !publish) return fail("invalid_input");
  const data=raw as Record<string,unknown>;
  if (!hex(data.payloadDigest)) return fail("invalid_input");
  return transact(entries=>{
    const r=current(find(entries,id),data.expectedRevision),at=new Date().toISOString();
    editable(r);
    if (r.payloadDigest!==data.payloadDigest) return fail("approval_mismatch");
    if (approve) {
      if (r.state!=="draft") return fail("invalid_state");
      if (r.payload.platform==="tiktok" && !r.payload.tiktokPrivacyLevel) return fail("invalid_input");
      r.approval={payloadDigest:r.payloadDigest,revision:r.revision,approvedAt:at,platform:r.payload.platform,
        accountId:r.payload.accountId};
      r.state="approved"; event(r,"approved",at);
    } else {
      if (r.state!=="approved" || r.approval?.payloadDigest!==r.payloadDigest) return fail("approval_mismatch");
      if (!utc(data.publishedAt) || data.publishedAt>at) return fail("invalid_input");
      const url=checked(()=>permalink(r.payload.platform,data.permalink)); uniquePermalink(entries,r,url);
      r.state="published_manually"; r.publication={permalink:url,publishedAt:data.publishedAt,recordedAt:at,source:"manual",providerReference:null};
      event(r,"record_published",at);
    }
    return {result:view(r),write:true};
  });
}
