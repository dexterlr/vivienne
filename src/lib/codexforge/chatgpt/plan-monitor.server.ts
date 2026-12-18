import "server-only";
import { getActiveChatGPTReviewAccess } from "./accounts.server";
import { readPrivateAlphaKillSwitchState } from "../private-alpha/private-alpha-kill-switch.server";
import { readPlanChatBinding, readPlanChatPolicy, readComparisonUsage } from "./plan-chat-policy.server";
import { listReviewModels } from "./review-provider.server";
import { readReport } from "../model-checks/report.server";
import { modelStatus, recentScores, decideFit, type ModelStatus } from "./plan-fit";
import type { PlanModel } from "../model-checks/samples";
import { checkNotices } from "./model-notices.server";

type Binding = NonNullable<Awaited<ReturnType<typeof readPlanChatBinding>>>;
const same = (a: Binding | null, b: Binding) => a?.registrationId === b.registrationId && a.profileId === b.profileId;
const services = { binding:readPlanChatBinding, safety:readPrivateAlphaKillSwitchState,
  access:getActiveChatGPTReviewAccess, list:listReviewModels, notices:checkNotices, now:Date.now };

export function createModelMonitor(deps = services) {
  // Keep only a single account's status, never its token, raw catalog or prompts.
  let recent: { owner:Binding; status:ModelStatus } | null = null;
  let active: { owner:Binding; request:Promise<ModelStatus> } | null = null;
  async function guard(owner: Binding) {
    if ((await deps.safety()).killSwitchEngaged || !same(await deps.binding(),owner)) throw Error("Plan unavailable.");
  }
  async function refresh(owner: Binding) {
    const {accessToken} = await deps.access(owner.profileId,owner.registrationId);
    await guard(owner);
    const catalog = await deps.list(accessToken);
    await guard(owner);
    if (!catalog.length) throw Error("No model list available.");
    const status = modelStatus(catalog.map(item=>item.id),deps.now());
    // Public advisory lookup has no account headers and never delays an answer.
    if (deps.notices) void deps.notices().then(notices=>{ status.notices = notices; }).catch(()=>{ status.notices = null; });
    recent = {owner,status};
    return status;
  }
  function cached(owner: Binding) {
    if (!recent || !same(recent.owner,owner)) return null;
    const age = deps.now() - recent.status.checkedAt;
    return age >= 0 && age < 15 * 60_000 ? recent.status : null;
  }
  async function check(owner: Binding, manual = false) {
    await guard(owner);
    if (active && same(active.owner,owner)) return active.request;
    const last = cached(owner);
    if (last && (!manual || deps.now() - last.checkedAt < 30_000)) return last;
    recent = null;
    const request = refresh(owner);
    active = {owner,request};
    try { return await request; }
    finally { if (active?.request === request) active = null; }
  }
  return { check,cached };
}

const monitor = createModelMonitor();

export async function checkSelectedModels() {
  const owner = await readPlanChatBinding();
  if (!owner) throw Error("No active plan.");
  const status = await monitor.check(owner,true);
  const notices = await checkNotices();
  if (!same(await readPlanChatBinding(),owner)) throw Error("Account changed.");
  return { ...status,notices };
}

export async function savedModelStatus() {
  const owner = await readPlanChatBinding();
  return owner ? monitor.cached(owner) : null;
}

export async function choosePlanModel(profileId:string, registrationId:string, preferred:PlanModel, explicit:boolean,
  loadHistory?: () => Promise<import("./plan-fit").PlanFit["history"]>) {
  const owner = {profileId,registrationId};
  const policy = await readPlanChatPolicy();
  if (!policy.enabled || !policy.available || policy.profileId !== profileId || !(policy.remainingToday > 0)) {
    return {model:"gpt-oss:120b" as const,reason:"No GPT answers are available for this account. Continuing locally."};
  }
  const rows = await readReport().catch(()=>[]);
  const usage = rows.length ? await readComparisonUsage(rows[0].batch).catch(()=>null) : null;
  const scores = recentScores(rows,usage?.attempts ?? {},Date.now());
  const remaining = usage?.remaining ?? policy.remainingToday;
  const initial = decideFit(preferred,{remaining,scores,status:null},explicit);
  if (initial.model === "gpt-oss:120b") return initial;
  const status = await monitor.check(owner);
  const history = !explicit && preferred === "gpt-6.2-sol" && !status.missing.length && loadHistory
    ? await loadHistory().catch(() => undefined) : undefined;
  return decideFit(preferred,{remaining,scores,status,history},explicit);
}
