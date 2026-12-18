import type { StudioClipBinding } from "../social-studio/clip-binding.server";
import type { EditablePayload, ManagerPlatform } from "./payload";
import type { MetricSnapshot, MetricSuggestion, projectMetrics } from "./metrics";
import type { ProviderBinding } from "./provider-binding";

export type SourceInput = {kind:"production"; productionId:string; expectedRevision:number}
  | {kind:"repost"; platform:ManagerPlatform; permalink:string; confirmOwnership:true};
export type ManagerSource =
  | {kind:"production"; productionId:string; productionRevision:number; projectId:string; title:string;
     clip:StudioClipBinding|null; draftRevision:number|null; permalink:string|null}
  | {kind:"repost"; platform:ManagerPlatform; permalink:string; ownership:"operator_confirmed"};
export type ManagerState = "draft"|"approved"|"published_manually"|"delivery_reserved"|"delivery_pending"|"delivery_uncertain"|"published_by_provider";
export type ManagerApproval = {revision:number; payloadDigest:string; approvedAt:string; accountId:string; platform:ManagerPlatform};
export type ManagerPublication = {permalink:string|null; publishedAt:string; recordedAt:string; source:"manual"|"provider"; providerReference:string|null};
export type DeliveryStatus = {status:"reserved"|"submitted"|"uncertain"|"published"; reservedAt:string; updatedAt:string;
  payloadDigest:string; providerReference:string|null; submissionReference:string|null};
export type ManagerEvent = {action:"created"|"edited"|"approved"|"record_published"|"record_metrics"|"bind_target"|
  "reserve_delivery"|"delivery_submitted"|"delivery_uncertain"|"delivery_published"; revision:number; at:string; payloadDigest:string};
export type ManagerRecord = {
  id:string; revision:number; state:ManagerState; createdAt:string; updatedAt:string; source:ManagerSource; payload:EditablePayload;
  reviewedCaption:string; deliveryTarget:ProviderBinding|null; delivery:DeliveryStatus|null; payloadDigest:string; approval:ManagerApproval|null;
  publication:ManagerPublication|null; metrics:MetricSnapshot[]; history:ManagerEvent[];
};
export type ManagerItem = ManagerRecord & {suggestedHashtags:string[]; latestMetrics:ReturnType<typeof projectMetrics>};
export type ManagerCollection = {items:ManagerItem[]; suggestions:MetricSuggestion[]};
