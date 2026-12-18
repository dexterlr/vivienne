import type { Overview } from "./snapshot.server";
import type { Workflow } from "../agents/runtime/team-workflow";

type Direction = { title: string; detail: string; label: string; href: string };
export const securityReview = "/security-centre#warnings";

const changeSteps: Record<string, Omit<Direction,"href">> = {
  failed: {title:"A file check failed",detail:"Start with the recorded error before changing any more code.",label:"Inspect failure"},
  blocked: {title:"A file check couldn’t run",detail:"Open the saved result to see what blocked it.",label:"Check the blocker"},
  applied: {title:"Check an applied change",detail:"A file was updated and still needs a recorded check.",label:"Open validation"},
  proposed: {title:"Review a proposed edit",detail:"Compare the exact lines before you decide whether to approve.",label:"See the difference"},
  approved: {title:"An approved change is waiting",detail:"Check its current status before applying the edit.",label:"Open the change"},
  applying: {title:"Check an edit in progress",detail:"Confirm the saved status before trying the edit again.",label:"Inspect status"},
};

// Only suggest navigation. A recommendation never submits, retries or approves a job.
export function nextDirection(status:Overview | null, teams:readonly Workflow[] | undefined):Direction {
  const change=status?.work?.find(r=>r.state==="failed"||r.state==="blocked") ??
    status?.work?.find(r=>r.state==="applied") ?? status?.work?.find(r=>Object.hasOwn(changeSteps,r.state));
  if(change)return {...changeSteps[change.state],href:change.href};
  const waiting=status?.chats?.find(r=>r.state==="awaiting_approval");
  if(waiting)return {title:"A chat needs your decision",detail:"Review the request in the original conversation.",label:"Review request",href:waiting.href};
  const review=teams?.find(team=>team.status==="review");
  if(review)return {title:"Review a specialist handoff",detail:review.goal,label:"Go to this team",href:"#team-"+review.id};
  const creative=status?.planning?.recent?.[0];
  if(creative)return {title:"Continue your latest creative plan",detail:creative.approved+" of 7 stages approved. Pick up at the first stage awaiting review.",
    label:"Continue plan",href:creative.href};
  const ready=teams?.find(team=>team.status==="ready");
  if(ready)return {title:"The next specialist is ready",detail:ready.goal,label:"View next step",href:"#team-"+ready.id};
  if(status?.unresolved)return {
    title:status.unresolved===1?"One GPT request is unconfirmed":status.unresolved+" GPT requests are unconfirmed",
    detail:"In the last seven days, Vivienne couldn’t verify every reply. Check usage before repeating a request.",
    label:"Review AI activity",href:securityReview,
  };
  if(status?.warnings)return {title:"Review saved security checks",detail:"See what needs a closer look and which checks were available.",label:"See checks",href:securityReview};
  if(!status || !teams || !status.chats || !status.work || !status.planning || status.warnings==null || !status.creative)
    return {title:"Some status checks are unavailable",detail:"Use Refresh status to check again. You can still review the available records below.",label:"View records",href:"#reviews"};
  if(status.chats.length)return {title:"Follow the active conversation",detail:"Check the latest saved status in Vivienne Chat.",label:"View conversation",href:status.chats[0].href};
  if(teams.some(t=>t.status==="paused"))return {title:"A specialist team is paused",detail:"Its saved steps are ready when you are.",label:"See teams",href:"#teams"};
  if(status.paused)return {title:"AI generation is paused",detail:"You can still review saved work.",label:"View safety status",href:"/security-centre"};
  if(status.plan?.enabled && status.plan.remaining===0)return {title:"Today’s GPT allowance is used",detail:"Use local memory or the local model. The daily limit resets at midnight UTC.",label:"Check usage",href:"/ai-efficiency"};
  return {title:"No reviews waiting",detail:"See today’s priorities and pick up your saved work.",label:"Open Today",href:"/#home-today-title"};
}
