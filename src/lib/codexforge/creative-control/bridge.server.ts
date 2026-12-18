import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { getLibraryVersion, listLibraryVersions } from "../social-library/library.server";
import { hasSourceBundle, sourceBundleResponse } from "../social-library/source-bundles.server";
import { getSocialPreview } from "../social-previews/previews.server";
import { hashJarvisChatCanonicalJson } from "../jarvis-chat/jarvis-chat-crypto";
import { editorAdapter,editorPins } from "./unreal-editor.server";
import { hash, studioOrigin, target as targetSchema, typedId, version, type Choice, type Review, type Target } from "./contract";

export const digest = hashJarvisChatCanonicalJson;
export class ControlError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}
const absent = (): never => { throw new ControlError(409, "That exact saved item is no longer available. Review the current choices."); };
const unavailable = (): never => { throw new ControlError(503, "The verified local bridge or its saved data is unavailable."); };
const marker = { "X-CodexForge-Animation-Studio": "local-operator-v1" };
const base = studioOrigin + "/api/codexforge/animation-studio/";
const ref = z.object({ assetId: typedId("asset"), version, contentHash: hash });
const colour = z.string().regex(/^#[a-fA-F0-9]{6}$/);
const text = z.string().min(1).max(160);
const selection = (image: z.infer<typeof ref>) => ({ compositionId: null, layerId: null, material: null, image });
const imageSettings = z.object({ operation: z.literal("image-to-image"), width: z.literal(512), height: z.literal(512),
  prompt: z.string().min(1).max(2048), negativePrompt: z.string().max(1024), seed: z.number().int().min(0).max(4294967295),
  steps: z.number().int().min(1).max(30), cfg: z.number().min(1).max(15), denoise: z.number().min(0.05).max(0.95) }).strict();
const imageProposal = z.object({ projectId: typedId("project"), proposalDigest: hash, proposalId: hash, modelHash: hash,
  modelId: text, templateId: text, engineId: text, engineConfigDigest: hash, outputCount: z.literal(1), settings: imageSettings, inputImage: ref });
const edit = z.object({ jobId: typedId("job"), execution: z.object({
  phase: z.enum(["PREPARED","RUNNING","COMPLETED","FAILED","INTERRUPTED"]), proposalDigest: hash,
  proposal: z.object({ format: z.literal("studio-blender-material-proposal-v1"), projectId: typedId("project"), shotId: typedId("shot"),
    source: z.object({ assetId: typedId("asset"), version }), blendSha256: hash, target: z.object({ materialName: text, targetId: hash }),
    originalLinear: z.array(z.number().min(0).max(1)).length(4), colourSrgb: colour }),
  source: z.object({ assetId: typedId("asset"), version }).nullish(),
  verification: z.object({ reopened: z.boolean(), onlyIntendedChange: z.boolean(), changedTargetId: hash, outputSha256: hash }).nullish(),
}) });
const turn = z.object({ turnId: hash, kind: z.literal("image-proposal"), state: text, selectionDigest: hash,
  imageProposal, imageOperation: z.object({ proposalId: hash, proposalDigest: hash, jobId: typedId("job"),
    state: z.enum(["QUEUED","RUNNING","COMPLETED","FAILED","INTERRUPTED","CANCELLED"]),
    engineJobId:z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).nullable(),inputImage:ref.nullable(),
    workflowArtifactHash: hash.nullable(), output: ref.extend({width:z.literal(512),height:z.literal(512)}).nullable() }).nullish() });
const envelope = z.object({ ok: z.literal(true), result: z.object({ projectId: typedId("project"), shotId: typedId("shot"),
  revision: version.optional(), editEnabled: z.boolean().optional(), editJobs: z.array(z.unknown()).max(2048).optional(),
  turns: z.array(z.unknown()).max(32).optional() }) });
type NativeTarget = Extract<Target, { kind:"blender"|"image" }>;
type Scope = Pick<NativeTarget,"projectId"|"shotId"|"kind">;
type Command = { endpoint:"blender"|"chat"; body: Record<string,unknown> };
export type Snapshot = { review: Review; command?: Command };

// No caller-defined hosts, paths, headers, redirects, proxy credentials, or retry.
async function bytes(response: Response, limit: number) {
  if (!response.ok || !response.body || Number(response.headers.get("Content-Length")) > limit) {
    await response.body?.cancel(); return unavailable();
  }
  const reader = response.body.getReader(), parts: Buffer[] = [];
  let size = 0;
  try {
    for (;;) { const part = await reader.read(); if (part.done) break;
      size += part.value.length; if (size > limit) { await reader.cancel(); return unavailable(); }
      parts.push(Buffer.from(part.value)); }
    return Buffer.concat(parts,size);
  } finally { reader.releaseLock(); }
}
const transport = { cache:"no-store", redirect:"error", credentials:"omit" } as const;
export function createBridges(request: typeof fetch = fetch, editor=editorAdapter()) {
  async function picker(projectId?:string){
    const url=base.slice(0,-1)+(projectId?"?"+new URLSearchParams({projectId:typedId("project").parse(projectId)}):"");
    const res=await request(url,{...transport,headers:marker,signal:AbortSignal.timeout(8000)});
    const raw=JSON.parse((await bytes(res,4*1024*1024)).toString("utf8"));
    if(!projectId){
      const p=z.object({ok:z.literal(true),result:z.object({projects:z.array(z.object({projectId:typedId("project"),title:z.string().max(512)})).max(1024)})}).parse(raw);
      return p.result.projects.map(r=>({id:r.projectId,label:r.title}));
    }
    const p=z.object({ok:z.literal(true),result:z.object({snapshot:z.object({project:z.object({projectId:z.literal(projectId)}),
      shots:z.array(z.object({projectId:z.literal(projectId),shotId:typedId("shot"),description:z.string().max(8192)})).max(4096)})})}).parse(raw);
    return p.result.snapshot.shots.map(r=>({id:r.shotId,label:r.description.slice(0,120)||r.shotId}));
  }
  async function observed(s: Scope) {
    const url = base + (s.kind === "blender" ? "blender" : "chat") + "?" + new URLSearchParams({projectId:s.projectId,shotId:s.shotId});
    const response = await request(url,{...transport,headers:marker,signal:AbortSignal.timeout(8000)});
    const e = envelope.parse(JSON.parse((await bytes(response,2*1024*1024)).toString("utf8"))).result;
    if (e.projectId !== s.projectId || e.shotId !== s.shotId) return absent();
    return e;
  }
  async function image(projectId: string, r: z.infer<typeof ref>) {
    const url = base+"editorial/media?"+new URLSearchParams({projectId,assetId:r.assetId,version:String(r.version)});
    const res = await request(url,{...transport,headers:marker,signal:AbortSignal.timeout(8000)});
    if (res.headers.get("Content-Type") !== "image/png") { await res.body?.cancel(); return unavailable(); }
    const b = await bytes(res,8*1024*1024);
    if (b.length < 33 || b.subarray(0,8).toString("hex") !== "89504e470d0a1a0a" ||
      b.readUInt32BE(16)!==512 || b.readUInt32BE(20)!==512 || createHash("sha256").update(b).digest("hex") !== r.contentHash) return absent();
    return "data:image/png;base64,"+b.toString("base64");
  }
  async function choices(s?: Scope): Promise<Choice[]> {
    if (!s) return listLibraryVersions().filter(v=>v.preview?.kind==="image" && hasSourceBundle(v.assetId,v.version))
      .map(v=>({target:{kind:"unreal",assetId:v.assetId,version:v.version},title:v.name+" · v"+v.version}));
    const e = await observed(s);
    const out: Choice[] = [];
    if(s.kind==="blender") for(const row of e.editJobs ?? []) {
      const v=edit.safeParse(row); if(v.success && v.data.execution.proposal.projectId===s.projectId && v.data.execution.proposal.shotId===s.shotId)
        out.push({target:{...s,kind:"blender",jobId:v.data.jobId},title:v.data.execution.proposal.target.materialName+" · "+v.data.execution.phase});
    }
    if(s.kind==="image") for(const row of e.turns ?? []) {
      const v=turn.safeParse(row); if(v.success && v.data.imageProposal.projectId===s.projectId)
        out.push({target:{...s,kind:"image",turnId:v.data.turnId},title:v.data.imageProposal.settings.prompt.slice(0,90)+" · "+v.data.state});
    }
    return out;
  }
  async function inspect(input: Target, includeOutput=false): Promise<Snapshot> {
    const t=targetSchema.parse(input);
    if(t.kind==="editor"){
      const v=await editor.inspect().catch(()=>{throw new ControlError(503,"The pinned Unreal 5.7.4 editor, blank template or local launcher could not be verified. Nothing was opened.");});
      const detail={engine:"Unreal Editor 5.7.4 · CL 51494982",editorSha256:editorPins.editor,descriptorSha256:editorPins.project,
        project:"CreativeBlankReview.uproject",source:"Epic Blank Blueprint descriptor only; no film, maps or user scripts copied.",
        destination:"Local AppData / CodexForge / CreativeBlankReview-v1 / Workspace (new only)"};
      return {review:{target:t,title:"Open one fresh blank review project in Unreal Editor",detail,visual:{kind:"image",href:v.href,sha256:editorPins.picture},
        digest:digest(["creative/1",t,detail,editorPins.picture]),ready:v.state==="Ready",nativeState:v.state,result:v.state.includes("tarted")?v.state:null,resultHref:null}};
    }
    if(t.kind==="unreal") {
      const v=getLibraryVersion(t.assetId,t.version), p=v?.preview;
      if(!v || !p || p.kind!=="image" || p.productionId!==v.source.productionId || p.stage!==v.kind ||
        p.designRevision!==v.source.designRevision || !hash.safeParse(p.id).success ||
        getSocialPreview(p.productionId,p.stage,p.id)?.sha256!==p.sha256) return absent();
      const href="/api/codexforge/social-library/"+t.assetId+"/"+t.version+"/source";
      const head=sourceBundleResponse(t.assetId,t.version,new Request("http://127.0.0.1"+href,{method:"HEAD"}),{});
      const tag=/^"([a-f0-9]{64})"$/.exec(head.headers.get("ETag")??""), length=Number(head.headers.get("Content-Length"));
      if(!head.ok || !tag || !Number.isSafeInteger(length) || length<1) return absent();
      const detail={asset:v.name, version:t.version, archiveSha256:tag[1], archiveBytes:length, designDecision:v.approval};
      return {review:{target:t,title:"Release the editable Unreal source for download",detail,
        visual:{kind:"image",href:"/api/codexforge/social-previews/"+p.productionId+"/"+p.stage+"/"+p.id,sha256:p.sha256},
        digest:digest(["creative/1",t,detail,p.id,p.sha256]),ready:true,nativeState:"Registered archive",result:includeOutput?"Editable ZIP (verified chunks on download)":null,resultHref:includeOutput?href:null}};
    }
    const e=await observed(t);
    if(t.kind==="blender") {
      const matches=(e.editJobs??[]).map(v=>edit.safeParse(v)).flatMap(v=>v.success && v.data.jobId===t.jobId?[v.data.execution]:[]);
      if(matches.length!==1) return absent();
      const x=matches[0], p=x.proposal;
      if(p.projectId!==t.projectId || p.shotId!==t.shotId) return absent();
      const before="#"+p.originalLinear.slice(0,3).map(n=>Math.round(255*(n<=0.0031308?12.92*n:1.055*n**(1/2.4)-0.055)).toString(16).padStart(2,"0")).join("").toUpperCase();
      const detail={material:p.target.materialName,targetId:p.target.targetId,asset:p.source.assetId,version:p.source.version,
        sourceSha256:p.blendSha256,proposal:x.proposalDigest};
      const verified=x.phase==="COMPLETED" && x.verification?.reopened && x.verification.onlyIntendedChange &&
        x.verification.changedTargetId===p.target.targetId && x.source?.assetId===p.source.assetId && x.source.version===p.source.version+1;
      return {review:{target:t,title:"Apply one prepared Blender material colour",detail,visual:{kind:"swatches",before,after:p.colourSrgb},
        digest:digest(["creative/1",t,detail,before,p.colourSrgb]),ready:e.editEnabled===true && x.phase==="PREPARED",nativeState:x.phase,
        result:verified?x.source!.assetId+" v"+x.source!.version+" · "+x.verification!.outputSha256:null,resultHref:null},
        command:{endpoint:"blender",body:{action:"apply-edit",projectId:t.projectId,jobId:t.jobId,proposalDigest:x.proposalDigest,approved:true}}};
    }
    const matches=(e.turns??[]).map(v=>turn.safeParse(v)).flatMap(v=>v.success && v.data.turnId===t.turnId?[v.data]:[]);
    if(matches.length!==1 || !e.revision) return absent();
    const x=matches[0], p=x.imageProposal, op=x.imageOperation, s=selection(p.inputImage);
    if(p.projectId!==t.projectId || (op && (op.proposalId!==p.proposalId || op.proposalDigest!==p.proposalDigest ||
      digest(op.inputImage)!==digest(p.inputImage)))) return absent();
    const detail={...p.settings,model:p.modelId,modelHash:p.modelHash,engine:p.engineId,template:p.templateId,config:p.engineConfigDigest,
      source:p.inputImage.assetId,version:p.inputImage.version,inputHash:p.inputImage.contentHash,proposal:p.proposalDigest,outputs:p.outputCount};
    const verified=op?.state==="COMPLETED" && op.workflowArtifactHash && op.engineJobId && op.output;
    return {review:{target:t,title:"Generate one local image variation",detail,visual:{kind:"image",sha256:p.inputImage.contentHash,href:await image(t.projectId,p.inputImage)},
      digest:digest(["creative/1",t,detail,x.selectionDigest]),ready:x.state==="ready" && !op,
      nativeState:op?.state??x.state,result:verified?op.output!.contentHash:null,
      resultHref:verified && includeOutput?await image(t.projectId,op.output!):null},
      ...(digest(s)===x.selectionDigest && {command:{endpoint:"chat" as const,body:{action:"generate",projectId:t.projectId,shotId:t.shotId,turnId:t.turnId,selection:s,expectedRevision:e.revision,approved:true}}})};
  }
  async function send(command:Command,key:string,actualOperatorOrigin:string|null) {
    // Never mint the Studio's Origin for a browser on a different port. Cross-origin hosts hand off to Studio.
    if(actualOperatorOrigin!==studioOrigin) throw new ControlError(403,"Finish this native action in its owning Studio.");
    const res=await request(base+command.endpoint,{...transport,method:"POST",signal:AbortSignal.timeout(20_000),
      headers:{...marker,Origin:actualOperatorOrigin,"Content-Type":"application/json","Idempotency-Key":key},
      body:JSON.stringify({...command.body,requestedAt:new Date().toISOString()})});
    if (JSON.parse((await bytes(res,2*1024*1024)).toString("utf8")).ok!==true) return unavailable();
  }
  return {inspect,choices,picker,send,openEditor:editor.open};
}
