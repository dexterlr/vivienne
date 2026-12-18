import { z } from "zod";
import { approvalIssue, draftSchema, stages, type Draft, type platformNames } from "./plan";
import { createBlankSocialBrief, parseSocialBrief, type SocialBrief, type SocialPlatform } from "../social-studio/social-studio";

const platforms = {
  "Instagram Reels":"instagram", "YouTube Shorts":"youtube", TikTok:"tiktok", LinkedIn:"linkedin", Other:"other",
} as const satisfies Record<typeof platformNames[number], SocialPlatform>;

const target = z.object({
  new:z.literal("post"), plan:z.string().uuid(), revision:z.string().regex(/^[1-9]\d{0,6}$/u),
  row:z.string().regex(/^[0-4]$/u),
}).strict();
export type PostSource = z.infer<typeof target>;
export function postSource(query:unknown) {
  const parsed=target.safeParse(query);
  return parsed.success && Number(parsed.data.revision)<=1_000_000 ? parsed.data : null;
}

function approved(draft:Draft,row:number){
  return Number.isInteger(row) && row>=0 && row<draft.sheets.posts.rows.length &&
    stages.every(k=>draft.sheets[k].state==="approved" && !!draft.sheets[k].approvedAt && !approvalIssue(draft,k));
}
export function socialDraftPath(draft:Draft,row:number) {
  if(!approved(draft,row))return null;
  const source=postSource({new:"post",plan:draft.id,revision:String(draft.revision),row:String(row)});
  return source ? "/social-studio?"+new URLSearchParams(source).toString() : null;
}

function approvedSource(source:PostSource,raw:unknown) {
  const parsed=draftSchema.safeParse(raw);
  if(!postSource(source) || !parsed.success)return null;
  const draft=parsed.data, row=Number(source.row);
  if(draft.id!==source.plan || draft.revision!==Number(source.revision) || !approved(draft,row))return null;
  const [key,copy]=draft.sheets.posts.rows[row];
  if (!Object.hasOwn(platforms,key)) return null;
  try{
    const post=parseSocialBrief({...createBlankSocialBrief(),title:draft.sheets.idea.rows[0][0],
      post:{copy,platform:platforms[key as keyof typeof platforms],plannedAt:null}});
    return {post,draft};
  }catch{return null;}
}

// Text-only remains the default. Neither option conveys a clip, review, or scheduled time.
export function approvedPost(source:PostSource,raw:unknown) {
  return approvedSource(source,raw)?.post ?? null;
}

export type DesignCopy = Pick<SocialBrief, "character" | "scene" | "video">;
export type Transfer = { post:SocialBrief; design:DesignCopy | null; issue:string };
export function planTransfer(source:PostSource,raw:unknown): Transfer | null {
  const current=approvedSource(source,raw);
  if (!current) return null;
  const {post,draft:{sheets}}=current;
  const blocked=(issue:string) => ({post,design:null,issue});
  const [name,appearance,action]=sheets.character.rows[0];
  const [location,lighting,continuity]=sheets.scene.rows[0];
  const description=location+"\n"+continuity;
  const captions=sheets.captions.rows;
  if (name.length>100 || /[\r\n]/u.test(name)) return blocked("Use one line of up to 100 characters for the name.");
  if (appearance.length>800 || action.length>800) return blocked("Use up to 800 characters each for the look and performance.");
  if (description.length>800 || lighting.length>500) return blocked("Use up to 799 characters for location and action combined, and 500 for lighting.");
  if (captions.length>20 || captions.some(([, ,line]) => line.length>280 || /[\r\n]/u.test(line)))
    return blocked("Use up to 20 captions, each on one line of up to 280 characters.");
  const shots=sheets.clips.rows.map(([id,seconds,motion],i)=>{
    const [framing,beat]=sheets.storyboard.rows[i];
    return {description:`${id} · ${framing} — ${beat} · ${motion}`,durationSeconds:Number(seconds)};
  });
  const invalidShot=shots.findIndex(s=>s.description.length>500 || /[\r\n]/u.test(s.description) ||
    s.durationSeconds<0.1 || s.durationSeconds>120);
  if (invalidShot>=0) return blocked(`Check shot ${invalidShot+1}. Use one line of up to 500 characters including direction, lasting 0.1 to 120 seconds.`);
  const beats=sheets.storyboard.rows.map(r=>r[1]);
  if (beats.some(b=>b.length>280)) return blocked("Keep each storyboard action within 280 characters.");
  try {
    const {character,scene,video}=parseSocialBrief({...post,
      character:{...post.character,name,appearance,action},
      scene:{...post.scene,description,lighting},
      video:{script:sheets.idea.rows[0][1],beats,shots,captions:captions.map(r=>r[2]),
        captionTimes:captions.map(([a,b])=>({startMs:Math.round(Number(a)*1000),endMs:Math.round(Number(b)*1000)}))}});
    const design={character,scene,video};
    const body={requestKey:"0".repeat(32),brief:{...post,...design}};
    if(new TextEncoder().encode(JSON.stringify(body)).length>32768) return blocked("Shorten the plan to fit a 32 KB brief.");
    return {post,design,issue:""};
  } catch {
    return blocked("Check the plan for unsupported formatting or invisible characters.");
  }
}
