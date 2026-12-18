import { z } from "zod";
import { subtitles } from "../social-studio/cut-preview";

export const stages = ["idea", "character", "scene", "storyboard", "clips", "captions", "posts"] as const;
export type Stage = typeof stages[number];
type Spec = { label: string; help: string; columns: string[]; maxRows: number; needs: Stage[] };
export const spec: Record<Stage, Spec> = {
  idea: { label: "Idea", help: "Keep your original premise separate from the proposed treatment.", columns: ["Working title","Original premise"], maxRows: 1, needs: [] },
  character: { label: "Character brief", help: "Design an original character. Record what must stay consistent across shots.", columns: ["Name","Look and continuity","Want and performance"], maxRows: 1, needs: ["idea"] },
  scene: { label: "Scene brief", help: "Choose one location, its light and the action it needs to support.", columns: ["Location","Time and light","Action and continuity"], maxRows: 1, needs: ["idea"] },
  storyboard: { label: "Shot storyboard", help: "One written panel per shot, in screen order. The numbers connect panels to the clip plan.", columns: ["Framing","What the audience sees"], maxRows: 12, needs: ["character","scene"] },
  clips: { label: "Clip plan", help: "Match each board panel, in order. Set its duration in seconds and say how it cuts.", columns: ["Board shot","Seconds","Motion, sound and cut"], maxRows: 12, needs: ["storyboard"] },
  captions: { label: "Timed captions", help: "Use seconds from the start of the cut. Captions may leave gaps but cannot overlap.", columns: ["Start (s)","End (s)","On-screen text"], maxRows: 24, needs: ["clips"] },
  posts: { label: "Platform post drafts", help: "Write distinct copy for each destination. Nothing here is scheduled or published.", columns: ["Platform","Draft copy"], maxRows: 5, needs: ["captions"] },
};
export const platformNames = ["Instagram Reels","YouTube Shorts","TikTok","LinkedIn","Other"] as const;
const id = z.string().uuid();
const stageId = z.enum(stages);
const rev = z.number().int().min(1).max(1_000_000);
const plain = z.string().max(2000).refine(s => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s),"Plain text only");
const rows = z.array(z.array(plain).min(1).max(3)).min(1).max(24);
const note = plain.pipe(z.string().trim().min(1).max(500));
export const seedSchema = z.object({title:plain.pipe(z.string().trim().min(1).max(120)),premise:plain.pipe(z.string().trim().min(1).max(1400)),
  lead:plain.pipe(z.string().trim().min(1).max(100)),location:plain.pipe(z.string().trim().min(1).max(160)),
  beats:plain.refine(v=>v.split(/\r?\n/).filter(s=>s.trim()).length<=12,"At most 12 beats").default("")}).strict();
export type Seed = z.infer<typeof seedSchema>;
export const commands = z.discriminatedUnion("action",[
  z.object({action:z.literal("list")}).strict(), z.object({action:z.literal("open"),id}).strict(),
  z.object({action:z.literal("create"),id,seed:seedSchema}).strict(),
  z.object({action:z.literal("edit"),id,expectedRevision:rev,stage:stageId,rows}).strict(),
  z.object({action:z.literal("approve"),id,expectedRevision:rev,stage:stageId}).strict(),
  z.object({action:z.literal("return"),id,expectedRevision:rev,stage:stageId,note}).strict(),
]);
export type Command = z.infer<typeof commands>;
const stamp = z.iso.datetime();
const sheet = z.object({rows,state:z.enum(["draft","approved","stale","changes"]),note:z.string().max(500),approvedAt:stamp.nullable()}).strict();
export const draftSchema = z.object({format:z.literal(1), id, revision:rev, updated:stamp, createdFrom:seedSchema,
  sheets:z.object({idea:sheet,character:sheet,scene:sheet,storyboard:sheet,clips:sheet,captions:sheet,posts:sheet}).strict()}).strict();
export type Draft = z.infer<typeof draftSchema>;
export type Summary = {id:string;title:string;revision:number;approved:number;updated:string};
export type Reply = {draft?:Draft;list?:Summary[]};
export const labels = {draft:"Draft",approved:"Approved for planning",stale:"Review again",changes:"Changes requested"};
export class DirectorError extends Error {
  constructor(public readonly status:number,message:string){super(message);}
}
const invalid=(message:string):never=>{throw new DirectorError(422,message);};
export const shotName=(i:number)=>"S"+String(i+1).padStart(2,"0");
const sheetOf=(r:string[][]):Draft["sheets"][Stage]=>({rows:r,state:"draft",note:"",approvedAt:null});
export function createDraft(key:string,input:Seed,now:string):Draft {
  const seed=seedSchema.parse(input),{title,premise,lead,location}=seed;
  const beats=seed.beats.split(/\r?\n/).map(b=>b.trim()).filter(Boolean);
  const actions=beats.length?beats:[lead+" is introduced in "+location+".",premise,"Hold on "+lead+" after the decision; show its consequence."];
  const board=actions.map((action,i)=>[i===0?"Wide / establish":i===actions.length-1?"Close / consequence":"Medium / action",action]);
  const clips=actions.map((_,i)=>[shotName(i),i===0||i===actions.length-1?"3":"4",i===0?"Establish the space with room tone.":i===actions.length-1?"Hold the final detail; let the room tone fade.":"Cut on the action; match the screen direction."]);
  const duration=clips.reduce((t,r)=>t+Number(r[1]),0);
  return draftSchema.parse({format:1,id:key,revision:1,updated:now,createdFrom:seed,sheets:{
    idea:sheetOf([[title,premise]]),
    character:sheetOf([[lead,"An indigo jacket with a pale repair on the left cuff. Keep the repair on the same wrist in every shot.",
      lead+" watches before acting. A thumb brushes the repaired cuff just before the decision. Story context: "+premise]]),
    scene:sheetOf([[location,"Soft light from one side; keep the direction consistent.",
      "Establish where "+lead+" stands in "+location+" and keep the eyeline consistent when cutting closer."]]),
    storyboard:sheetOf(board),clips:sheetOf(clips),
    captions:sheetOf([["0","3",title],...(duration>3?[[String(duration-3),String(duration),lead+" • "+location]]:[])]),
    posts:sheetOf([["Instagram Reels",title+" — a short featuring "+lead+". What did you notice first?"],
      ["YouTube Shorts",title+" | "+premise],["TikTok","Watch "+lead+" in "+location+". Which detail gave it away?"]]),
  }});
}
const milliseconds=(s:string)=>/^\d{1,4}(?:\.\d{1,3})?$/u.test(s)?Math.round(Number(s)*1000):NaN;
export function shapeOK(stage:Stage,values:string[][]) {
  return values.length>=1 && values.length<=spec[stage].maxRows && values.every(r=>r.length===spec[stage].columns.length) &&
    (stage!=="idea" || values[0][0].length<=120);
}
export function approvalIssue(d:Draft,k:Stage):string|null{
  if(d.sheets[k].state==="changes")return "Address the review note and save an edit before approving.";
  const missing=spec[k].needs.filter(n=>d.sheets[n].state!=="approved");
  if(missing.length)return "Review and approve first: "+missing.map(n=>spec[n].label).join(", ")+".";
  const r=d.sheets[k].rows;
  if(!shapeOK(k,r) || r.some(row=>row.some(cell=>!cell.trim())))return "Complete every field in this stage before approving.";
  if(k==="clips"){
    if(r.length!==d.sheets.storyboard.rows.length || r.some(([shot],i)=>shot!==shotName(i)))
      return "Use one clip per board panel in order, beginning with S01.";
    if(r.some(([,s])=>!(milliseconds(s)>0 && milliseconds(s)<=600_000)))return "Clip duration must be greater than zero and at most 600 seconds, with up to three decimal places.";
  }
  if(k==="captions"){
    const total=d.sheets.clips.rows.reduce((acc,row)=>acc+milliseconds(row[1]),0);
    let previous=0;
    for(const [a,b,caption] of r){const start=milliseconds(a),end=milliseconds(b);
      if(!(start>=previous && end>start && end<=total))return "Keep caption times in order, without overlaps, inside the planned cut.";
      if(/\r|\n\s*\n|-->/u.test(caption))return "Remove blank lines, carriage returns and timing arrows from subtitle text.";
      previous=end;
    }
  }
  if(k==="posts" && (new Set(r.map(([p])=>p)).size!==r.length || r.some(([p])=>!platformNames.some(x=>x===p))))return "Use one draft per listed platform.";
  return null;
}
export function applyChange(d:Draft,q:Extract<Command,{expectedRevision:number}>,now:string):Draft{
  if(q.id!==d.id || q.expectedRevision!==d.revision)throw new DirectorError(409,"A newer revision is saved. Your edits are still here; copy them before reopening the latest version.");
  const next=structuredClone(d),unit=next.sheets[q.stage];
  if(q.action==="approve"){
    const issue=approvalIssue(d,q.stage);if(issue)invalid(issue);
    if(unit.state==="approved")return d;
    unit.state="approved";unit.approvedAt=now;unit.note="";
  }else{
    if(q.action==="edit"){
      if(!shapeOK(q.stage,q.rows))return invalid("The number of fields or rows is outside this stage’s limits.");
      if(JSON.stringify(q.rows)===JSON.stringify(unit.rows))return d;
      unit.rows=q.rows.map(r=>[...r]);unit.state="draft";
    }else{unit.note=q.note;unit.state="changes";}
    unit.approvedAt=null;
    const affected=new Set<Stage>([q.stage]);
    for(const stage of stages)if(spec[stage].needs.some(dep=>affected.has(dep))){
      affected.add(stage);
      if(next.sheets[stage].state==="approved"){next.sheets[stage].state="stale";next.sheets[stage].approvedAt=null;next.sheets[stage].note="Upstream review changed: "+spec[q.stage].label+".";}
    }
  }
  next.revision++;next.updated=now;return next;
}
export function summary(d:Draft):Summary{return {id:d.id,title:d.sheets.idea.rows[0][0]||"Untitled draft",revision:d.revision,approved:stages.filter(s=>d.sheets[s].state==="approved").length,updated:d.updated};}
export function runTime(d:Draft):string {
  const times=d.sheets.clips.rows.map(r=>milliseconds(r[1]));
  return times.every(t=>t>0&&t<=600_000)?(times.reduce((a,b)=>a+b,0)/1000)+" s planned":"Clip timings incomplete";
}
export function reviewPacket(d:Draft):string{
  const text=[summary(d).title,"Creative Director • saved revision "+d.revision,"Planning only. No execution, generation or publication authority.",
    "Original premise as entered: "+d.createdFrom.premise,"Original lead and location: "+d.createdFrom.lead+" • "+d.createdFrom.location,
    ...(d.createdFrom.beats?["Original beats:",d.createdFrom.beats]:[]),
    d.sheets.storyboard.rows.length+" board panels • "+runTime(d),"The following is the editable production treatment, not a transcription of the original idea.",""];
  for(const k of stages){const stage=d.sheets[k];text.push(spec[k].label+" — "+labels[stage.state]);
    if(stage.note)text.push("Review note: "+stage.note);
    stage.rows.forEach((row,i)=>{if(k==="storyboard")text.push("Panel "+shotName(i));row.forEach((v,j)=>text.push(spec[k].columns[j]+": "+v));text.push("");});
  }return text.join("\n");
}
export function captionSrt(d:Draft):string{
  if(d.sheets.captions.state!=="approved" || approvalIssue(d,"captions"))return invalid("Approve the current captions before exporting subtitles.");
  const rows=d.sheets.captions.rows;
  return subtitles(rows.map(([a,b])=>({startMs:milliseconds(a),endMs:milliseconds(b)})), rows.map(row=>row[2]));
}
