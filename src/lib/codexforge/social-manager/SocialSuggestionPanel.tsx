"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MANAGER_PLATFORMS } from "./payload";
import type {
  SocialSuggestion, SocialSuggestionPanelProps, SuggestionMetrics, SuggestionMode,
  SuggestionPlatform, SuggestionRequest, SuggestionSource, SuggestionTarget,
} from "./suggestion-types";
import styles from "./SocialSuggestionPanel.module.css";

const platforms: Record<SuggestionPlatform, string> = {
  instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook",
  linkedin: "LinkedIn", x: "X",
};
const modes: { value: SuggestionMode; label: string; help: string }[] = [
  { value: "draft", label: "Draft", help: "Turn your idea or brief into a hook and caption." },
  { value: "fresh-take", label: "Fresh take", help: "Try a different angle on one of your own posts." },
  { value: "experiment", label: "Experiment", help: "Test one change against your measured results." },
];
const metricNames: SuggestionMetrics["metric"][] = ["saves", "clicks", "shares", "comments", "likes"];
type Inputs = Omit<SuggestionRequest, "platform"> & { platform: SuggestionPlatform | "" };
type Destination = Pick<SocialSuggestionPanelProps, "target" | "onAccept">;

function measured(metrics: SuggestionMetrics) {
  return Number.isSafeInteger(metrics.posts) && metrics.posts > 0 &&
    Number.isSafeInteger(metrics.views) && metrics.views > 0 &&
    Number.isSafeInteger(metrics.events) && metrics.events >= 0 && metricNames.includes(metrics.metric);
}

function inputProblem({ platform, audience, idea, source, mode }: Inputs) {
  if (!idea.trim() && !source?.text.trim()) return "Enter an idea or select one of your posts or briefs.";
  if (source && (source.title.length > 160 || source.text.length > 2200)) {
    return "Choose a source with up to 160 characters in its title and 2,200 in its text.";
  }
  if (mode === "fresh-take" && (source?.kind !== "post" || !source.text.trim())) return "Select one of your own posts for a fresh take.";
  if (!platform) return "Choose a platform.";
  if (!audience.trim()) return "Describe the audience for this post.";
  return "";
}

export function SocialSuggestionPanel({ target, source, onAccept }: SocialSuggestionPanelProps) {
  const id = useId();
  const [origin, setOrigin] = useState<"selected" | "idea">(source ? "selected" : "idea");
  const [idea, setIdea] = useState("");
  const [audience, setAudience] = useState("");
  const [platformChoice, setPlatformChoice] = useState<SuggestionPlatform | "">("");
  const [mode, setMode] = useState<SuggestionMode>("draft");
  const selected = origin === "selected" ? source : undefined;
  const platform = platformChoice || selected?.platform || "";
  const inputs: Inputs = { mode, platform, idea, audience, source: selected };
  const sourceKey = [source?.kind, source?.title, source?.text, source?.platform,
    source?.metrics?.posts, source?.metrics?.views, source?.metrics?.metric, source?.metrics?.events];

  return <section className={styles.panel} aria-labelledby={id}>
    <header className={styles.header}>
      <h2 id={id}>Post suggestions</h2>
      <p>Choose a starting point. You can edit the suggestion before adding it to your draft.</p>
    </header>
    {source && <label className={styles.field}>Start from
      <select value={origin} onChange={e => setOrigin(e.target.value === "selected" ? "selected" : "idea")}>
        <option value="idea">My idea</option>
        <option value="selected">Selected {source.kind}</option>
      </select>
    </label>}
    {selected && <details className={styles.source}>
      <summary>{selected.title || "Selected " + selected.kind}</summary>
      <p>{selected.text}</p>
    </details>}
    <label className={styles.field}>Idea
      <textarea rows={2} maxLength={600} placeholder={selected ? "Add a direction for this suggestion (optional)" : "What would you like to post about?"}
        value={idea} onChange={e => setIdea(e.target.value)} />
    </label>
    <div className={styles.columns}>
      <label className={styles.field}>Audience
        <input maxLength={160} placeholder="Who is this for?" value={audience} onChange={e => setAudience(e.target.value)} />
      </label>
      <label className={styles.field}>Platform
        <select value={platform} onChange={e => setPlatformChoice(e.target.value as SuggestionPlatform)}>
          <option value="" disabled>Choose a platform</option>
          {MANAGER_PLATFORMS.map(value => <option key={value} value={value}>{platforms[value]}</option>)}
        </select>
      </label>
    </div>
    <fieldset className={styles.modes}>
      <legend>Suggestion mode</legend>
      <div className={styles.choices}>{modes.map(option =>
        <label key={option.value}>
          <input type="radio" name={id + "-mode"} value={option.value} checked={mode === option.value} onChange={() => setMode(option.value)} />
          {option.label}
        </label>)}</div>
      <p className={styles.help}>{modes.find(option => option.value === mode)?.help}</p>
    </fieldset>
    <MeasuredSuggestion key={JSON.stringify([platform, origin, sourceKey])} inputs={inputs} target={target} onAccept={onAccept} />
  </section>;
}

function MeasuredSuggestion({ inputs, target, onAccept }: Destination & { inputs: Inputs }) {
  const saved = inputs.source?.platform === inputs.platform ? inputs.source?.metrics : undefined;
  const haveSaved = saved !== undefined && measured(saved);
  const [include, setInclude] = useState(haveSaved);
  const [posts, setPosts] = useState("");
  const [views, setViews] = useState("");
  const [metric, setMetric] = useState<SuggestionMetrics["metric"]>("saves");
  const [events, setEvents] = useState("");
  const manual = { posts: Number(posts), views: Number(views), metric, events: Number(events) };
  const manualComplete = [posts, views, events].every(value => /^\d+$/.test(value)) && measured(manual);
  const metrics = include ? (haveSaved ? saved : manualComplete ? manual : undefined) : undefined;
  let problem = inputProblem(inputs);
  if (!problem && include && !metrics) problem = "Enter positive post and view totals and an event count of zero or more.";
  if (!problem && inputs.mode === "experiment" && !metrics) problem = "Add measured results to plan an experiment.";
  const requestSource: SuggestionSource | undefined = inputs.source && {
    kind: inputs.source.kind, title: inputs.source.title, text: inputs.source.text, platform: inputs.source.platform,
    ...(include && haveSaved && { metrics: saved }),
  };
  const request: SuggestionRequest | null = !problem && inputs.platform ? {
    mode: inputs.mode, platform: inputs.platform, idea: inputs.idea, audience: inputs.audience,
    ...(requestSource && { source: requestSource }), ...(metrics && !haveSaved && { metrics }),
  } : null;
  // Remounting the preview retires its request, edits and captured destination even if the user switches back.
  const previewKey = JSON.stringify([target?.id, target?.revision, inputs.mode, inputs.audience, inputs.idea,
    include, posts, views, metric, events]);

  return <>
    <div className={styles.measurements}>
      <label className={styles.checkbox}><input type="checkbox" checked={include} onChange={e => setInclude(e.target.checked)} />
        {haveSaved ? "Include saved results" : "Add measured results"}
      </label>
      {include && haveSaved && <p className={styles.help}>
        {inputs.source?.title} · {platforms[inputs.platform as SuggestionPlatform]} · {saved.posts} posts, {saved.views} views, {saved.events} {saved.metric}
      </p>}
      {include && !haveSaved && <>
        <p className={styles.help}>Use totals from the same posts and time period{inputs.platform ? " on " + platforms[inputs.platform] : ""}.</p>
        <div className={styles.metrics}>
          <label className={styles.field}>Posts measured<input type="number" min="1" step="1" inputMode="numeric" value={posts} onChange={e => setPosts(e.target.value)} /></label>
          <label className={styles.field}>Total views<input type="number" min="1" step="1" inputMode="numeric" value={views} onChange={e => setViews(e.target.value)} /></label>
          <label className={styles.field}>Metric<select value={metric} onChange={e => setMetric(e.target.value as SuggestionMetrics["metric"])}>
            {metricNames.map(name => <option key={name} value={name}>{name[0].toUpperCase() + name.slice(1)}</option>)}
          </select></label>
          <label className={styles.field}>Total events<input type="number" min="0" step="1" inputMode="numeric" value={events} onChange={e => setEvents(e.target.value)} /></label>
        </div>
      </>}
    </div>
    <SuggestionPreview key={previewKey} request={request} problem={problem} target={target} onAccept={onAccept} />
  </>;
}

type Preview = { suggestion: SocialSuggestion; platform: SuggestionPlatform; target: SuggestionTarget | null };

function isSuggestion(value: unknown): value is SocialSuggestion {
  const record = (item: unknown): item is Record<string, unknown> =>
    item !== null && typeof item === "object" && !Array.isArray(item);
  const text = (item: unknown): item is string => typeof item === "string" && item.trim().length > 0;
  if (!record(value) || !text(value.hook) || !text(value.caption) || !Array.isArray(value.hashtags)) return false;
  if (!value.hashtags.every(item => record(item) && text(item.tag) && text(item.why))) return false;
  const test = value.experiment;
  return test === null || (record(test) && text(test.change) && text(test.measurement) && text(test.baseline));
}

function SuggestionPreview({ request, problem, target, onAccept }: Destination & { request: SuggestionRequest | null; problem: string }) {
  const id = useId();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [acceptance, setAcceptance] = useState<"ready" | "pending" | "done">("ready");
  const [acceptError, setAcceptError] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  const used = useRef(false);
  useEffect(() => () => inFlight.current?.abort(), []);

  async function generate() {
    if (!request || inFlight.current || acceptance === "pending") return;
    const controller = new AbortController();
    const destination = target && { id: target.id, revision: target.revision };
    inFlight.current = controller;
    setGenerating(true);
    setGenerationError("");
    try {
      const response = await fetch("/api/codexforge/social-manager/suggest", {
        method: "POST", mode: "same-origin", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(request), signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok || result?.ok !== true || !isSuggestion(result.suggestion)) {
        throw new Error(typeof result?.error?.message === "string" ? result.error.message : "Vivienne could not generate this suggestion.");
      }
      if (controller.signal.aborted) return;
      setPreview({ target: destination, platform: request.platform, suggestion: result.suggestion });
      used.current = false;
      setAcceptance("ready");
      setAcceptError("");
    } catch (error) {
      if (!controller.signal.aborted) setGenerationError(error instanceof Error ? error.message : "Could not reach Vivienne.");
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setGenerating(false);
    }
  }

  const suggestion = preview?.suggestion;
  const sameTarget = preview?.target && target && preview.target.id === target.id && preview.target.revision === target.revision;
  const canUse = sameTarget && suggestion?.hook.trim() && suggestion.caption.trim();
  async function accept() {
    if (!preview?.target || !canUse || inFlight.current || used.current) return;
    used.current = true;
    setAcceptance("pending");
    setAcceptError("");
    try {
      await onAccept({ target: { ...preview.target }, platform: preview.platform, suggestion: preview.suggestion });
      setAcceptance("done");
    } catch (error) {
      used.current = false;
      setAcceptance("ready");
      setAcceptError(error instanceof Error && error.message ? error.message : "Could not add the suggestion. Your edits are still here.");
    }
  }

  function edit(field: "hook" | "caption", value: string) {
    setPreview(old => old && { ...old, suggestion: { ...old.suggestion, [field]: value } });
    setAcceptError("");
  }
  return <>
    <div className={styles.actions}>
      <button type="button" className={styles.primary} onClick={generate} disabled={!request || generating || acceptance === "pending"} aria-describedby={problem ? id : undefined}>
        {generating ? "Generating…" : generationError ? "Retry suggestion" : "Generate suggestion"}
      </button>
      {problem && <p id={id} className={styles.help}>{problem}</p>}
    </div>
    {generationError && <p role="alert" className={styles.error}>{generationError}</p>}
    {suggestion && <section className={styles.result} aria-label="Suggested post">
      <h3>Suggested post</h3>
      <label className={styles.field}>Hook
        <textarea rows={2} value={suggestion.hook} disabled={generating || acceptance !== "ready"} onChange={e => edit("hook", e.target.value)} />
      </label>
      <label className={styles.field}>Caption
        <textarea rows={4} value={suggestion.caption} disabled={generating || acceptance !== "ready"} onChange={e => edit("caption", e.target.value)} />
      </label>
      <div><h4>Hashtags</h4>
        <dl className={styles.tags}>{suggestion.hashtags.map(({ tag, why }, i) => <div key={tag + i}><dt>{tag}</dt><dd>{why}</dd></div>)}</dl>
      </div>
      <div><h4>Experiment</h4>
        {suggestion.experiment ? <dl className={styles.plan}>
          <div><dt>Baseline</dt><dd>{suggestion.experiment.baseline}</dd></div>
          <div><dt>Change to test</dt><dd>{suggestion.experiment.change}</dd></div>
          <div><dt>How to measure</dt><dd>{suggestion.experiment.measurement}</dd></div>
        </dl> : <p className={styles.help}>Add measured post totals and choose Experiment to plan a comparison.</p>}
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={accept} disabled={!canUse || generating || acceptance !== "ready"}>
          {acceptance === "pending" ? "Adding…" : "Use in draft"}
        </button>
        {!sameTarget && <p className={styles.help}>Open an editable draft and generate a suggestion for it.</p>}
        {sameTarget && (!suggestion.hook.trim() || !suggestion.caption.trim()) && <p className={styles.help}>Enter a hook and caption to use this suggestion.</p>}
        {acceptance === "done" && <p role="status">Suggestion added to the draft.</p>}
      </div>
      {acceptError && <p role="alert" className={styles.error}>{acceptError}</p>}
    </section>}
  </>;
}
