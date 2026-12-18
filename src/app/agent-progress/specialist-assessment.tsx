import { useState } from "react";
import type { AgentProgress, SpecialistEpisode } from "@/lib/codexforge/agents/runtime/agent-progress";
import type { SpecialistTask } from "@/lib/codexforge/agents/runtime/specialist-tasks";
import { maxMeasurement, maxReviews, rubrics, validMeasurements, type Measurements, type SpecialistReview } from "@/lib/codexforge/agents/runtime/specialist-review";
import styles from "./progress.module.css";

type TaskPlan = { task: SpecialistTask; plan: SpecialistEpisode; memory: AgentProgress["memory"] };
const originName = { practice: "Practice", observed: "Operator-reported" };

export function ReviewSummary({ sources }: { sources: readonly SpecialistEpisode[] }) {
  const reviews = sources.flatMap(s => s.reviews ?? []);
  if (!reviews.length) return <p>No measurements recorded.</p>;
  return (["observed", "practice"] as const).map(origin => {
    const samples = reviews.filter(review => review.origin === origin);
    const met = samples.filter(review => review.passed === review.values.length);
    return samples.length > 0 && <p key={origin}>{originName[origin]} · {met.length} of {samples.length} reviews met all targets</p>;
  });
}

function ReviewEntry({ task, review }: { task: SpecialistTask; review: SpecialistReview }) {
  const when = new Date(review.at);
  return <li>
    <strong>{originName[review.origin]} · {review.passed}/{review.values.length} targets met</strong>
    <time className={styles.citation} dateTime={when.toISOString()}>{when.toLocaleString()}</time>
    <p>{rubrics[task].fields.map(([name], index) => name + ": " + review.values[index]).join(" · ")}</p>
    <p><strong>Next:</strong> {review.next}</p>
    <p className={styles.citation}>Review ID <code>{review.episodeId}</code></p>
  </li>;
}

export function ReviewHistory({ task, plan, memory }: TaskPlan) {
  const baseline = memory.find(item => item.sourceId === plan.sourceId);
  const later = memory.find(item => item.sourceId === plan.rerun?.sourceId);
  const peers = memory.filter(item => item.check === baseline?.check && item.sourceId !== plan.sourceId);
  const reviews = plan.reviews ?? [];
  return <div className={styles.history}>
    <strong>Verified project checks</strong>
    {baseline && <p>Baseline · {new Date(baseline.at).toLocaleString()} · {baseline.passedAssertions} passed</p>}
    {plan.rerun && later ? <>
      <p>Most recent rerun · {later.passedAssertions} passed
        {" "}({plan.rerun.delta > 0 ? "+" : ""}{plan.rerun.delta} vs baseline).</p>
      <p>{plan.rerun.delta < 0 ? "Check for missing coverage." : "Compare assertion names before assuming equal coverage."}</p>
    </> : <p>No later measured run of this check is available.</p>}
    {peers.length > 0 && <>
      <p>Other passing runs of the same check · newest {Math.min(5, peers.length)} of {peers.length}</p>
      <ul>{peers.slice(0, 5).map(item => <li key={item.sourceId}>
        <time dateTime={item.at}>{new Date(item.at).toLocaleString()} · {item.passedAssertions} passed</time>
        <p className={styles.citation}>Source <code>{item.sourceId}</code> · Report <code>{item.reportId}</code></p>
      </li>)}</ul>
    </>}
    {reviews.length > 0 && <>
      <strong>Manual reviews · newest first</strong>
      <ul>{[...reviews].reverse().map(review => <ReviewEntry key={review.episodeId} task={task} review={review} />)}</ul>
    </>}
  </div>;
}

export function ReviewEditor({ task, plan, memory, saving, submit }: TaskPlan & {
  saving: boolean; submit: (sample: Measurements) => void;
}) {
  const [origin, setOrigin] = useState<Measurements["origin"]>("practice");
  const fields = rubrics[task].fields;
  const [inputs, setInputs] = useState(() => fields.map(() => ""));
  const values = inputs.map(v => /^\d+$/u.test(v) ? Number(v) : NaN);
  const full = (plan.reviews?.length ?? 0) >= maxReviews;
  return <section aria-labelledby="measure-heading" className={styles.history}>
    <h3 id="measure-heading" tabIndex={-1}>Review the saved plan</h3>
    <ReviewHistory task={task} plan={plan} memory={memory} />
    {full ? <p>Review history full. Choose another measured run for a new plan.</p> :
      <form aria-label="Measure follow-up" className={styles.form} aria-busy={saving} onSubmit={event => {
        event.preventDefault();
        if (!saving && validMeasurements(task, origin, values)) submit({ origin, values });
      }}>
        <p>Enter counts only after checking the example yourself. Leave unknowns blank. Saving records a manual review, not a verified test.</p>
        {task === "work-assistant" ? <p>Practice only. Use a fictional handoff without any personal information.</p> :
          <label className={styles.full}>Review type
            <select disabled={saving} value={origin} onChange={event => {
              setOrigin(event.target.value === "observed" ? "observed" : "practice");
              setInputs(fields.map(() => ""));
            }}>
              <option value="practice">Practice with an example</option>
              <option value="observed">Operator-reported observation</option>
            </select>
          </label>}
        {fields.map(([name, min, max], i) => <label key={name}>{name}
          <input required type="number" inputMode="numeric" min={0} max={maxMeasurement} step={1}
            value={inputs[i]} disabled={saving} onChange={event => {
              const next = [...inputs];
              next[i] = event.target.value;
              setInputs(next);
            }} />
          <span className={styles.citation}>Target: {min === max ? min : max === maxMeasurement ? "at least " + min : "at most " + max}</span>
        </label>)}
        <button className={styles.primary} type="submit" disabled={saving || !validMeasurements(task, origin, values)}>
          {saving ? "Saving review…" : "Assess and save review"}
        </button>
      </form>}
  </section>;
}
