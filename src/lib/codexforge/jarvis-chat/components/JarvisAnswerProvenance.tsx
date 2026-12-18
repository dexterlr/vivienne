import type { JarvisChatBrainDecision, JarvisChatTurn } from "../jarvis-chat-types";
import styles from "./JarvisChatPanel.module.css";

function CloudUsage({ decision }: { decision: JarvisChatBrainDecision }) {
  const direct = decision.route === "plan";
  const provider = direct ? "ChatGPT" : decision.route !== "teacher" ? "Cloud" : decision.teacherProvider === "anthropic" ? "Claude" : "ChatGPT";
  return (
    <dl className={styles.teacherUsage} aria-label={direct ? "ChatGPT reply usage" : `${provider} consultation`}>
      {direct && <div><dt>Model requested</dt><dd>{decision.requestedModel}</dd></div>}
      {direct && <div><dt>Model reported by OpenAI</dt><dd>{decision.responseModel ?? "Unknown"}</dd></div>}
      {!direct && decision.teacherModel && <div><dt>{provider} model</dt><dd>{decision.teacherModel}</dd></div>}
      <div><dt>Input tokens</dt><dd>{decision.inputTokens?.toLocaleString() ?? "Unknown"}</dd></div>
      <div><dt>Output tokens</dt><dd>{decision.outputTokens?.toLocaleString() ?? "Unknown"}</dd></div>
    </dl>
  );
}

export function JarvisAnswerProvenance({ turn, compact = false }: { turn: JarvisChatTurn; compact?: boolean }) {
  const decision = turn.brainRouting?.decision;
  // Before Brain routing, ordinary completed replies were bound directly to Ollama.
  const legacyLocal = !turn.brainRouting && turn.assistantMessage && turn.state === "succeeded" &&
    turn.runBinding?.providerKey === "ollama-local";
  if (!decision && !legacyLocal) return null;
  const origin = legacyLocal ? "ollama-local" : turn.assistantMessage && turn.brainRouting?.resultOrigin;
  const localModel = turn.runBinding?.runtimeModel;
  const route = decision?.route;
  const teacher = decision?.teacherProvider === "anthropic" ? "Claude" : "ChatGPT";
  const source = origin === "local-clock" ? "On-device clock calculation"
    : origin === "brain-memory" ? "Brain memory"
    : origin === "chatgpt-plan" ? `ChatGPT · ${decision?.responseModel ?? decision?.requestedModel ?? "plan reply"}`
    : origin === "brain-teacher-guided-local" ? `Local model with ${teacher} guidance`
    : origin === "ollama-local" ? "Local model"
    : route === "memory" ? "Brain memory selected"
    : route === "teacher" ? `${teacher} guidance selected`
    : route === "plan" ? "ChatGPT reply selected"
    : "Local model selected";
  const zeroCloud = !decision || (route !== "teacher" && route !== "plan" && decision.inputTokens === 0 && decision.outputTokens === 0);
  const hasCloudCounts = decision && (decision.inputTokens !== null || decision.outputTokens !== null);
  const cloudUsage = decision && !zeroCloud && (route === "teacher" || route === "plan" || hasCloudCounts) ? <CloudUsage decision={decision} /> : null;
  const noModel = (origin === "brain-memory" || origin === "local-clock") && zeroCloud;
  const compactLocal = compact && origin === "ollama-local" && route !== "teacher";
  return (
    <div className={styles.answerProvenance} data-compact={compactLocal || undefined} role="group" aria-label={origin ? "Answer provenance" : "Routing decision"}>
      <strong>{source}</strong>
      {!compactLocal && decision?.reason && <p className={styles.provenanceReason}>{decision.reason}</p>}
      {noModel && <span>Answered without a model call</span>}
      {decision && route !== "memory" && route !== "plan" && localModel && (
        <span>{origin ? "Local reply model" : "Selected local model"} · {localModel}</span>
      )}
      {!origin && (zeroCloud ? <span>Teacher tokens used · 0</span> : cloudUsage)}
      {decision?.teacherReceiptId && <p className={styles.provenanceReason}>Teacher receipt · <code>{decision.teacherReceiptId}</code></p>}
      {decision?.guidance && (
        <details className={styles.answerGuidance}>
          <summary>{origin ? "Guidance used" : "Guidance for this turn"}</summary>
          <p>{decision.guidance}</p>
        </details>
      )}
      {origin && (
        <details className={styles.answerGuidance} open={route === "teacher"}>
          <summary>Model usage</summary>
          {compactLocal && decision?.reason && <p>{decision.reason}</p>}
          {noModel ? <p>0 model calls · 0 tokens</p> : route === "plan" ? cloudUsage : (
            <>
              <dl className={styles.teacherUsage}>
                <div><dt>Ollama tokens</dt><dd>{origin === "brain-memory" ? "0" : "Unknown"}</dd></div>
                {!cloudUsage && <div><dt>Cloud tokens</dt><dd>{zeroCloud ? "0" : "Unknown"}</dd></div>}
              </dl>
              {cloudUsage}
              {origin !== "brain-memory" && <p>This saved reply does not include Ollama’s token counts.</p>}
            </>
          )}
        </details>
      )}
    </div>
  );
}
