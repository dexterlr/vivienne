import { z } from "zod";

export type ReviewTarget = {id:string; revision:number};
const uuid=z.string().uuid();
const prefix="#creative-director?";

/** Plain section bookmarks have no read semantics. Only these two literal fields are understood. */
export function parseReviewTarget(pathname:string,hash:string):ReviewTarget|null{
  if(pathname!=="/unreal" || !hash.startsWith(prefix) || hash.length>100)return null;
  const fields=hash.slice(prefix.length).split("&");
  if(fields.length!==2)return null;
  const id=fields.find(p=>p.startsWith("plan="))?.slice(5);
  const raw=fields.find(p=>p.startsWith("revision="))?.slice(9);
  if(!id || id.length!==36 || !uuid.safeParse(id).success || !raw || !/^[1-9]\d*$/u.test(raw))return null;
  const revision=Number(raw);
  return Number.isSafeInteger(revision) && String(revision)===raw?{id,revision}:null;
}

/** Build from saved identity only; never reuse the current URL, its query, title or stage text. */
export function directorReviewPath({id,revision}:ReviewTarget):string{
  if(!uuid.safeParse(id).success || !Number.isSafeInteger(revision) || revision<1)throw Error("Invalid saved plan identity.");
  return "/unreal"+prefix+"plan="+id+"&revision="+revision;
}
