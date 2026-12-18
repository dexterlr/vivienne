import { cases, models, version, type DisplayObservation, type Model, type PlanModel } from "../model-checks/samples";

const [local, sol, astra] = models;
const configured = [sol, astra] as const;
export type ModelStatus = { checkedAt: number; missing: PlanModel[]; candidates: string[]; notices?: PlanModel[] | null };
type Scores = Partial<Record<Model, { correct: number; ms: number | null }>>;
type TaskRecord = { model: string; passed: number; failed: number };
export type PlanFit = { remaining: number; scores: Scores; status: ModelStatus | null; history?: readonly TaskRecord[] };

export function modelStatus(ids: string[], checkedAt: number): ModelStatus {
  const listed = new Set(ids);
  // An alias, a preview build or another family is not an upgrade of a configured ID.
  const candidates = [...listed].filter(id => {
    const match = /^gpt-(\d{1,3})(?:\.(\d{1,3}))?-(astra|sol)$/u.exec(id);
    if (!match) return false;
    const [,major,minor] = (match[3] === "sol" ? sol : astra).split(/[-.]/u);
    return +match[1] > +major || (+match[1] === +major && Number(match[2] ?? 0) > +minor);
  }).sort((a,b) => b.localeCompare(a, "en", { numeric:true })).slice(0,8);
  return { checkedAt, candidates, missing:configured.filter(id => !listed.has(id)) };
}

// Timings are only comparable for the same task set. A different account's
// saved GPT score cannot steer this account's routing.
export function recentScores(rows: DisplayObservation[],
  attempts: Partial<Record<PlanModel,{latest:string;started:number}>>, now: number): Scores {
  const scores: Scores = {};
  const baseline = rows[0];
  if (baseline?.model !== local || baseline.version !== version) return scores;
  for (const row of rows) {
    const measured = Date.parse(row.measuredAt);
    if (row.batch !== baseline.batch || row.version !== version || row.reportedModel !== row.model ||
        !Number.isFinite(measured) || measured > now || now - measured > 14 * 86400000 ||
        row.checks?.length !== cases.length) continue;
    if (row.model !== local) {
      const attempt = attempts[row.model];
      if (attempt?.latest !== "recorded" || !(measured >= attempt.started && measured - attempt.started <= 300000)) continue;
    }
    scores[row.model] = { correct:row.checks.filter(Boolean).length, ms:row.elapsedMs };
  }
  return scores;
}

function reliableRecord(history: readonly TaskRecord[], model: PlanModel) {
  const matches = history.filter(row => row.model === model);
  const row = matches[0];
  return matches.length === 1 && [row.passed,row.failed].every(n => Number.isSafeInteger(n) && n >= 0)
    && row.passed + row.failed >= 3 ? row : null;
}

export function decideFit(preferred: PlanModel, fit: PlanFit, explicit: boolean): {model:Model; reason:string} {
  const { remaining, scores, status } = fit;
  if (!(remaining > 0)) return {model:local, reason:"No GPT answers are available today."};
  if (status?.missing.includes(preferred)) return {model:local, reason:"The selected model is missing from the account list. Check model availability."};
  if (preferred === astra) return {model:astra,reason:"The task needs more involved reasoning."};
  if (!explicit && remaining === 1 && scores[local]?.correct === cases.length) {
    return {model:local,reason:"Local 120B passed the sample tasks. Saving the last GPT answer for harder work or an explicit GPT request."};
  }
  const a = scores[astra], s = scores[sol];
  // Demand repeated failures and an unbroken alternative record before
  // changing an everyday default. Never downgrade a complex task on this signal.
  if (!explicit && status && !status.missing.includes(astra) && fit.history) {
    const ordinary = reliableRecord(fit.history, sol);
    const alternative = reliableRecord(fit.history, astra);
    if (ordinary && alternative && ordinary.failed >= 2 && ordinary.failed > ordinary.passed &&
        alternative.failed === 0 && (!a || a.correct === cases.length)) {
      return {model:astra, reason:"Astra passed " + alternative.passed +
        " checked reviews on similar work. Sol had " + ordinary.failed + " failures."};
    }
  }
  if (status && !status.missing.includes(astra) && a && s && a.correct === cases.length && a.correct > s.correct &&
      a.ms !== null && s.ms !== null && a.ms < s.ms) {
    return {model:astra,reason:"Astra was faster and more accurate on the latest verified comparison."};
  }
  return {model:sol,reason:"This looks like an everyday question."};
}
