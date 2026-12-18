import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { openCreatorNativeRoot } from "../creator/creator-native-filesystem.server";
import { readPrivateAlphaKillSwitchState } from "../private-alpha/private-alpha-kill-switch.server";
import { applyChange, approvalIssue, commands, createDraft, DirectorError, draftSchema, shapeOK, stages, summary, type Draft, type Reply } from "./plan";

const location=[".codexforge","creative-director-v1"],file=["drafts.json"];
const maxBytes=1024*1024, maxDrafts=32; // Existing native single-transfer ceiling, not an allowance extension.
const sha=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const code=(e:unknown)=>typeof e==="object" && e!==null && "code" in e?e.code:null;
function decode(raw:Buffer):Draft[]{
  const record=JSON.parse(raw.toString("utf8"));
  if(record?.version!==1 || !Array.isArray(record.drafts) || record.drafts.length>maxDrafts ||
    sha(record.drafts)!==record.checksum)throw new Error("Invalid local draft store.");
  const drafts=record.drafts.map((item:unknown)=>draftSchema.parse(item)) as Draft[];
  if(new Set(drafts.map(d=>d.id)).size!==drafts.length || drafts.some(d=>stages.some(k=>{
    const s=d.sheets[k];return !shapeOK(k,s.rows) || (s.state==="approved") !== (s.approvedAt!==null) || (s.state==="approved" && approvalIssue(d,k)!==null);
  })))throw new Error("Unverified local planning record.");
  return drafts;
}
export async function director(input:unknown):Promise<Reply>{
  const checked=commands.safeParse(input);
  if(!checked.success)throw new DirectorError(400,"Use the supported draft fields and a valid saved revision.");
  const q=checked.data, writing=q.action!=="list" && q.action!=="open";
  if(writing && (await readPrivateAlphaKillSwitchState()).killSwitchEngaged)throw new DirectorError(423,"Local changes are paused. Saved plans can still be read.");
  let root:ReturnType<typeof openCreatorNativeRoot>|undefined;
  try{
    try{root=openCreatorNativeRoot(location,writing?"persistent":"existing");}catch(e){
      if(code(e)!=="not_found" || writing)throw e;
      if(q.action==="list")return {list:[]};
      throw new DirectorError(404,"This saved draft was not found.");
    }
    let raw:Buffer|null=null;
    try{raw=root.readFile(file,maxBytes);}catch(e){if(code(e)!=="not_found")throw e;}
    const docs=raw?decode(raw):[];
    if(q.action==="list")return {list:docs.map(summary).sort((a,b)=>b.updated.localeCompare(a.updated)||a.id.localeCompare(b.id))};
    const at=docs.findIndex(d=>d.id===q.id),prev=docs[at];
    if(q.action==="open"){if(!prev)throw new DirectorError(404,"This saved draft was not found.");return {draft:prev};}
    let next:Draft;
    if(q.action==="create"){
      if(prev){
        if(sha(q.seed)!==sha(prev.createdFrom))throw new DirectorError(409,"That request already belongs to a different idea.");
        return {draft:prev};
      }
      if(docs.length>=maxDrafts)throw new DirectorError(409,"The 32-project planning shelf is full. Existing plans are unchanged.");
      next=createDraft(q.id,q.seed,new Date().toISOString());docs.push(next);
    }else{
      if(!prev)throw new DirectorError(404,"This saved draft was not found.");
      next=applyChange(prev,q,new Date().toISOString());
      if(next===prev)return {draft:prev};
      docs[at]=next;
    }
    const nextRaw=Buffer.from(JSON.stringify({version:1,drafts:docs,checksum:sha(docs)}));
    if(nextRaw.length>maxBytes)throw new DirectorError(409,"The local planning shelf is full. Your changes were not saved.");
    if(raw)root.writeAtomicReplace(file,randomUUID()+".tmp",nextRaw,raw,null,null);
    else root.writeAtomicExclusive(file,randomUUID()+".tmp",nextRaw);
    return {draft:next};
  }catch(e){
    if(["compare_mismatch","busy","conflict","already_exists"].includes(String(code(e))))
      throw new DirectorError(409,"Another tab saved first. Copy your edits and reopen the latest draft.");
    throw e;
  }finally{root?.close();}
}
