import "server-only";
import { readPlanUsage } from "../chatgpt/plan-chat-policy.server";
import { readCodingTrialResumeRecords } from "../coding-trial/coding-trial.server";
import { savedCreativeJobs } from "../creative-control/control.server";
import { createJarvisChatPersistence, type JarvisChatPersistence } from "../jarvis-chat/jarvis-chat-persistence.server";
import { resolveJarvisCreatorRuntimeIdentity } from "../jarvis-chat/jarvis-creator-runtime-identity.server";
import { codingTrialLinks } from "../jarvis-chat/jarvis-coding-trial";
import { director } from "../creative-director/store.server";
import { directorReviewPath } from "../creative-director/review-link";
import { reviewItems } from "../security-centre/report";
import { readSecurityReport } from "../security-centre/report.server";

type Source = {
  chat: Pick<JarvisChatPersistence, "projectLiveConversations">;
  trials: typeof readCodingTrialResumeRecords;
  jobs: typeof savedCreativeJobs.list;
  plan: typeof readPlanUsage;
  security: typeof readSecurityReport;
  shelf: () => ReturnType<typeof director>;
};
const active = new Set(["binding", "awaiting_approval", "approved", "executing", "stopping"]);
const byTime = <T extends {at: string}>(a:T,b:T) => Date.parse(b.at)-Date.parse(a.at);
async function optional<T>(read: () => T | Promise<T>) {
  try { return await read(); } catch { return null; }
}

// One pass over the catalogue. No message, conversation title, model reply,
// local file path or account identifier is included in the response.
export async function collectOverview(source: Source) {
  const [plans,security,shelf,creative,conversations] = await Promise.all([
    optional(source.plan),optional(source.security),optional(source.shelf),
    optional(() => source.jobs().map(job => ({
      tool: job.target.kind, state: job.state, at: job.at
    })).sort(byTime)),
    optional(() => source.chat.projectLiveConversations(c => [{
      chat: {at:c.updatedAt,state:c.state,href:"/jarvis?conversation="+encodeURIComponent(c.conversationId)},
      proposals:c.turns.flatMap(turn=>turn.codingProposalId===turn.turnId
        ? [{conversationId:c.conversationId,proposalId:turn.turnId,updatedAt:turn.updatedAt}] : []),
    }]))
  ]);
  const reviews = conversations === null ? null : await optional(() =>
    source.trials(conversations.flatMap(c=>c.proposals)).map(record=>{
      const links = codingTrialLinks({conversationId:record.conversationId,turnId:record.proposalId});
      const checked = record.stage === "checked";
      return {
        at: checked ? record.checkedAt : record.updatedAt,
        state: checked ? (record.passed ? "passed" : record.ran ? "failed" : "blocked") : record.stage,
        href: checked || record.stage==="applied" ? links.validation : links.review,
      };
    }).sort(byTime)
  );
  // A link is revision-bound. Do not expose plan titles, notes or draft content.
  const unfinished=shelf?.list?.filter(item=>item.approved<7).sort((a,b)=>b.updated.localeCompare(a.updated));
  const unresolved=security?.replies.state==="read" ? security.replies.uncertain : null;
  return {
    at:Date.now(), plan:plans && {remaining:plans.remaining,limit:plans.limit,enabled:plans.enabled},
    paused:!security || security.stop==="unknown" ? null : security.stop==="engaged",
    warnings:security ? reviewItems(security).length : null,
    unresolved,
    planning:shelf?.list && unfinished ? {
      total:shelf.list.length, pending:unfinished.length,
      recent:unfinished.slice(0,3).map(({id,revision,approved,updated})=>({
        href:directorReviewPath({id,revision}),
        revision,approved,at:updated,
      })),
    } : null,
    chats:conversations?.map(c=>c.chat).filter(chat=>active.has(chat.state)).sort(byTime) ?? null,
    work:reviews?.filter(r=>r.state!=="passed") ?? null,
    history:reviews?.filter(r=>r.state==="passed").slice(0,3) ?? null,
    creative:creative?.slice(0,5) ?? null,
  };
}
export type Overview = Awaited<ReturnType<typeof collectOverview>>;

export async function missionSnapshot() {
  if(resolveJarvisCreatorRuntimeIdentity().testSuffix) throw Error("Project status unavailable.");
  return collectOverview({
    chat:createJarvisChatPersistence(),trials:readCodingTrialResumeRecords,
    jobs:()=>savedCreativeJobs.list(),plan:readPlanUsage,security:readSecurityReport,shelf:()=>director({action:"list"})
  });
}
