import { LocalAnchor } from "@/LocalLink";
import { useId, useState } from "react";
import type { AgentProgress } from "@/lib/codexforge/agents/runtime/agent-progress";
import { resultHash } from "@/lib/codexforge/agents/runtime/verified-results";
import type { SpecialistTask } from "@/lib/codexforge/agents/runtime/specialist-tasks";
import { matchingTasks, suggestedCheck, suggestLead, taskTopic } from "@/lib/codexforge/agents/runtime/specialist-selection";
import { teamRoles, teamTasks, validGoal, type TeamCommand, type Workflow } from "@/lib/codexforge/agents/runtime/team-workflow";
import styles from "./progress.module.css";

type Props = { progress: AgentProgress; saving: boolean; send: (command: TeamCommand) => Promise<boolean> };
const names = { ready: "Ready", review: "Awaiting review", paused: "Paused", completed: "Reviewed", cancelled: "Cancelled" };
const purpose = {
  trading: "paper risk card", creative: "12-second storyboard", coding: "regression specification",
  research: "evidence note", "work-assistant": "internal handoff",
};
const signature = (w: Workflow) => w.order.map(t => teamRoles[t]).join(" → ");

function newWorkflowId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Offline embedded documents may expose Web Crypto without randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function NewTeam({ progress, saving, send, brief }: Props & { brief?: { id: string; message: string } }) {
  const hintId = useId();
  const reasonId = useId();
  const minimum = brief ? 1 : 2;
  const initial = brief?.message.trim().replace(/[!:]+/gu, " ").replace(/\s+/gu, " ").trim();
  const [goal, setGoal] = useState(validGoal(initial) ? initial : "");
  const [selected, setSelected] = useState(() => brief ? suggestedCheck(progress.memory, goal) : "");
  const [customTeam, setMembers] = useState<SpecialistTask[] | null>(null);
  const [lead, setLead] = useState<SpecialistTask | null>(null);
  const source = progress.memory.find(m => m.revision === selected);
  const valid = validGoal(goal.trim());
  const matches = matchingTasks(goal);
  // Offer a task-specific starting team, but never undo a membership edit.
  const members: SpecialistTask[] = customTeam ?? (brief || matches.length > 1 ? matches
    : ["research", matches.find(t => t !== "research") ?? "coding"]);
  const suggested = valid && source && members.length >= minimum
    ? suggestLead(progress, source.sourceId, members, goal.trim()) : null;
  const first = lead ?? suggested?.task;
  const order = first ? [first, ...members.filter(t => t !== first)] : members;
  const destination = brief ? "/agent-progress" : "";
  const disabled = saving || !source || !valid || members.length < minimum || !first;
  function submit() {
    if (disabled || !source || !first) return;
    void send({ action: "team_start", id: brief?.id ?? newWorkflowId(), goal: goal.trim(),
      sourceId: source.sourceId, revision: source.revision, members, lead,
      ...(!lead && { expectedLead: first }), ...(brief && { startFirst: true as const }) });
  }
  const decision = suggested && <div role="status" id={reasonId}>
    <strong>{lead ? "Your choice: " + teamRoles[lead] : suggested.task ? "Automatic lead" : "Choose a lead"}</strong>
    <p>{suggested.reason}</p>
  </div>;
  return <form aria-label={brief ? "Specialist proposal" : "New team brief"} className={styles.form} onSubmit={e => {
    e.preventDefault();
    if (!brief) submit();
  }}>
    {brief && <div className={styles.proposal}>
      <strong>{!members.length ? "Choose a specialist" : members.length === 1
        ? "One specialist · " + teamRoles[members[0]] : "Proposed team · " + members.length + " specialists"}</strong>
      {decision}
      {order.map(task => {
        const score = suggested?.scores.find(s => s.task === task);
        return <p key={task}><strong>{teamRoles[task]}</strong> · {purpose[task]}
          {matches.includes(task) ? " for “" + taskTopic(goal, task) + "”" : " · added by you"}
          {score && task !== suggested?.task && (score.total
            ? " · " + score.wins + "/" + score.total + " reviewed runs passed" : " · no reviewed runs yet")}</p>;
      })}
      <p>Only the short goal and selected check go into the local brief. No model or external action.</p>
    </div>}
    <label className={styles.full}>Team goal
      <input disabled={saving} value={goal} maxLength={100} placeholder="Explain the regression to the project team"
        required onChange={e => {
          setGoal(e.target.value);
          setLead(null);
          if (brief) setSelected(suggestedCheck(progress.memory, e.target.value));
        }} aria-describedby={hintId} />
    </label>
    <p id={hintId}>{brief && !goal && "Summarise the request first. "}Use a short, non-private topic (5–100 characters). It stays in this project. No names, messages, links or secrets.</p>
    {goal && !valid && <p role="status">Use ordinary words and simple punctuation only.</p>}
    <label className={styles.full}>Shared project check
      <select required disabled={saving} value={selected} onChange={e => { setSelected(e.target.value); setLead(null); }}>
        <option value="">Select a measured result</option>
        {progress.memory.map(item => <option key={item.revision} value={item.revision}>
          {item.check} · {item.passedAssertions} passed · {new Date(item.at).toLocaleString()} · {item.sourceId}
        </option>)}
      </select>
    </label>
    {brief && <p>{!progress.memory.length ? "No verified project checks are available. A local brief needs one before it can start."
      : source ? <>Check: <LocalAnchor href={"/agent-progress" + resultHash(source.revision)}>{source.check}</LocalAnchor> · Confirm this is relevant. The filename isn’t proof.</>
        : "I couldn’t identify one clear project check. Choose the relevant result above."}</p>}
    <fieldset className={styles.members} disabled={saving}>
      <legend>{brief ? "Change specialists · choose one or more" : "Choose at least two specialists in handoff order"}</legend>
      {teamTasks.map(task => <label key={task}>
        <input type="checkbox" checked={members.includes(task)} onChange={e => {
          setLead(null);
          setMembers(e.target.checked ? [...members, task] : members.filter(m => m !== task));
        }} />
        <span>{teamRoles[task]} · {purpose[task]}</span>
      </label>)}
    </fieldset>
    {members.length >= minimum && <>
      {suggested && <div className={styles.proposal}>
        {!brief && decision}
        <details>
          <summary>How Vivienne compares specialists</summary>
          <p>Only team members matching the goal qualify. They need at least two wins and a pass rate of at least two-thirds.
            The highest qualifying rate wins unless tied.</p>
          <p>Each run of this project check counts once per specialist. All their accepted outputs for it must pass.
            Pending and cancelled work, ratings and practice don’t count.</p>
          {suggested.scores.map(score => <p key={score.task}>
            <LocalAnchor href={destination + "#specialist-performance-" + score.task}>{teamRoles[score.task]} performance</LocalAnchor>
            {" · "}{score.total ? score.wins + " of " + score.total + " runs passed" : "No reviewed runs for this check"}
          </p>)}
        </details>
      </div>}
      <label className={styles.full}>Team lead
        <select disabled={saving || !suggested} required={!suggested?.task} aria-describedby={suggested ? reasonId : undefined}
          value={lead ?? ""} onChange={e => setLead(members.find(m => m === e.target.value) ?? null)}>
          <option value="">{suggested?.task ? "Automatic · " + teamRoles[suggested.task] : "Choose a lead"}</option>
          {members.map(t => <option key={t} value={t}>{teamRoles[t]}</option>)}
        </select>
      </label>
      {first && <p><strong>Order:</strong> {order.map(t => teamRoles[t]).join(" → ")}</p>}
    </>}
    {brief ? <button type="button" className={styles.primary} disabled={disabled} onClick={submit}>
      {first ? "Start " + teamRoles[first] + " · prepare for review" : "Start selected specialist"}</button>
      : <button type="submit" disabled={disabled} className={styles.primary}>Save team workflow</button>}
  </form>;
}

export function SavedTeam({ progress, saving, send, team, destination = "" }: Props & { team: Workflow; destination?: string }) {
  const [confirm, setConfirm] = useState(false);
  const { status, steps, order } = team;
  const next = order[steps.length];
  const active = status !== "completed" && status !== "cancelled";
  const action = (name: Exclude<TeamCommand, { action: "team_start" }>["action"]) =>
    void send({ action: name, id: team.id, expectedRevision: team.revision });
  const source = progress.memory.find(m => m.revision === team.sourceRevision);
  const earlier = progress.memory.find(m => m.revision === team.comparison);
  return <div className={styles.history}>
    <h3>{team.goal}</h3>
    <p>{signature(team)}</p>
    <p>{team.reason}{" "}<LocalAnchor href={destination + "#specialist-performance-" + order[0]}>View current {teamRoles[order[0]]} performance</LocalAnchor></p>
    <details>
      <summary>Shared evidence · {source?.check} · {source?.passedAssertions} passed</summary>
      {[source, earlier].map(item => item && <p key={item.revision} className={styles.citation}>
        {item === source ? "Selected" : "Earlier"} · {new Date(item.at).toLocaleString()} · {item.passedAssertions} passed
        {" "}· Source <code>{item.sourceId}</code> · Report <code>{item.reportId}</code>
        {" "}· <LocalAnchor href={destination + resultHash(item.revision)}>View measured evidence</LocalAnchor>
      </p>)}
      <p>The counts describe the check, not the quality of the team’s work.</p>
    </details>
    <ol className={styles.outputs}>{steps.map((step, i) => <li key={step.episodeId}>
      <strong>{i + 1}. {teamRoles[step.task]} · {purpose[step.task]}</strong>
      {step.receipt ? <p>
        <LocalAnchor href={destination + "#specialist-performance-" + step.task}>Produced by {teamRoles[step.task]}</LocalAnchor>
        {" · "}{step.receipt.checks.filter(check => check.passed).length}/{step.receipt.checks.length} local checks passed
      </p> : <p>Assignment only · no verified producer receipt</p>}
      <p>{step.output}</p>
      <p><strong>Handoff:</strong> {step.handoff}</p>
      <p><strong>Next:</strong> {step.next}</p>
      <details>
        <summary>{step.acceptedAt ? "Accepted " + new Date(step.acceptedAt).toLocaleString() : "Not accepted"} · Step record</summary>
        <p className={styles.citation}>Created {new Date(step.at).toLocaleString()} · <code>{step.episodeId}</code></p>
        {step.from && <p className={styles.citation}>Received from {teamRoles[steps[i - 1].task]} · <code>{step.from}</code></p>}
      </details>
    </li>)}</ol>
    <p role="status"><strong>{names[status]} · {steps.filter(s => s.acceptedAt).length} of {order.length} accepted.</strong>{" "}
      {status === "ready" && "Next: " + teamRoles[next] + " · " + purpose[next] + "."}
      {status === "review" && "Check the output and handoff. Acceptance only moves this local brief forward."}
      {status === "paused" && "Resume to continue at this step."}
      {status === "completed" && "Local brief complete. No external work was performed."}
      {status === "cancelled" && "Saved outputs are kept for reference."}
    </p>
    {active && !confirm && <div className={styles.tasks}>
      {status === "ready" && <button type="button" className={styles.primary} disabled={saving}
        onClick={() => action("team_produce")}>Produce {teamRoles[next]} output</button>}
      {status === "review" && <button type="button" className={styles.primary} disabled={saving}
        onClick={() => action("team_accept")}>{next ? "Accept and hand to " + teamRoles[next] : "Accept final output"}</button>}
      <button type="button" disabled={saving} onClick={() => action(status === "paused" ? "team_resume" : "team_pause")}>
        {status === "paused" ? "Resume workflow" : "Pause workflow"}</button>
      <button type="button" disabled={saving} onClick={() => setConfirm(true)}>Cancel workflow</button>
    </div>}
    {active && confirm && <>
      <p>Stop this workflow permanently? Its existing outputs stay in the history.</p>
      <div className={styles.tasks}>
        <button type="button" disabled={saving} onClick={() => action("team_cancel")}>Confirm cancellation</button>
        <button type="button" disabled={saving} onClick={() => setConfirm(false)}>Keep workflow</button>
      </div>
    </>}
  </div>;
}

export function TeamPanel({ progress, saving, send }: Props) {
  const [selection, setSelection] = useState("");
  const selected = progress.teams.find(t => t.id === selection) ?? progress.teams[0];
  const creating = selection === "new";
  const submit = async (command: TeamCommand) => {
    const ok = await send(command);
    if (ok) setSelection(command.id);
    return ok;
  };
  return <section id="team-workflows" className={styles.panel} aria-labelledby="teams-heading" aria-busy={saving}>
    <h2 id="teams-heading">Team workflows</h2>
    <p>Vivienne picks a lead when verified work supports a clear choice. You can always choose instead.
      Saving only sets the order. Each specialist uses local rules and the last accepted handoff. No model, tools or outside actions.</p>
    {!progress.memory.length ? <p>A measured project check is needed to start a team.</p> : <>
      <button type="button" disabled={saving} onClick={() => setSelection(creating ? "" : "new")}>
        {creating ? "Close new brief" : "New team workflow"}</button>
      {creating ? <NewTeam progress={progress} saving={saving} send={submit} /> : selected && <>
        <label className={styles.teamPicker}>Saved workflows
          <select value={selected.id} disabled={saving} onChange={e => setSelection(e.target.value)}>
            {progress.teams.map(t => <option key={t.id} value={t.id}>{t.goal} · {names[t.status]} · {new Date(t.updatedAt).toLocaleString()}</option>)}
          </select>
        </label>
        <SavedTeam key={selected.id + ":" + selected.revision} team={selected} progress={progress} saving={saving} send={submit} />
      </>}
    </>}
  </section>;
}
