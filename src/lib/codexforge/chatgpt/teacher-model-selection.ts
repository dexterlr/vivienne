import { reviewModelPattern } from "./expert-review";

export type TeacherTaskFamily = "intervals" | "purchase" | "parser" | "schedule" | "recall" | "routing" | "arithmetic";
export type CheckedModelHistory = { model: string; passed: number; failed: number };
export type DeliveryHistory = { model: string; completed: number; incomplete: number };
export type TeacherModelChoice = { model: string; reason: string };
export type ChooseTeacherModel = (family: TeacherTaskFamily, catalog: readonly { id: string }[],
  checked: readonly CheckedModelHistory[]) => Promise<TeacherModelChoice>;

/** One prior pass and one prior failure keep an untested model neutral. Catalog order breaks exact ties. */
function rate(passed: number, failed: number) {
  return (passed + 1) / (passed + failed + 2);
}

export function chooseAvailableTeacher(catalog: readonly { id: string }[], checked: readonly CheckedModelHistory[],
  delivery: readonly DeliveryHistory[]): TeacherModelChoice | null {
  const candidates = catalog.filter(item => reviewModelPattern.test(item.id)).map(({ id }) => {
    const { passed, failed } = checked.find(item => item.model === id) ?? { passed: 0, failed: 0 };
    const { completed, incomplete } = delivery.find(item => item.model === id) ?? { completed: 0, incomplete: 0 };
    return { id, passed, failed, completed, incomplete };
  });
  candidates.sort((a, b) => rate(b.passed, b.failed) - rate(a.passed, a.failed)
    || rate(b.completed, b.incomplete) - rate(a.completed, a.incomplete)
    || b.passed - a.passed || b.completed - a.completed);
  const [best, runnerUp] = candidates;
  if (!best) return null;
  const quality = `Checked outcomes on similar work: ${best.passed} passed, ${best.failed} failed.`;
  let reason = "Only one teacher model is available for this account.";
  if (runnerUp) {
    if (rate(best.passed, best.failed) !== rate(runnerUp.passed, runnerUp.failed)) {
      reason = best.passed || best.failed ? quality
        : "No checked results for this model yet. The other candidates have a weaker checked record.";
    } else if (rate(best.completed, best.incomplete) !== rate(runnerUp.completed, runnerUp.incomplete)) {
      reason = best.completed || best.incomplete
        ? `Past reviews of this task type: ${best.completed} completed, ${best.incomplete} incomplete. ` +
          (best.passed || best.failed ? "Delivery broke a tie on checked outcomes." : "Answer quality is unverified.")
        : "This model is untried on this task. Its nearest alternative has a history of incomplete reviews.";
    } else if (best.passed !== runnerUp.passed || best.completed !== runnerUp.completed) {
      reason = best.passed !== runnerUp.passed ? quality + " More passing checks broke a tie."
        : `Delivery rates were tied. This model completed more reviews of this task type (${best.completed}).`;
    } else {
      reason = "The available history did not distinguish the top choices. Used the first of those models in the account’s list.";
    }
  }
  return { model: best.id, reason };
}
