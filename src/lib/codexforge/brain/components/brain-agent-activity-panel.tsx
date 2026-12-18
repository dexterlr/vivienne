import type { CSSProperties } from "react";
import { listCodexForgeAgentRuntimeProfiles } from "@/lib/codexforge/agents/runtime";
import { buildStableReactKey } from "./brain-react-key";

export function BrainAgentActivityPanel() {
  const profiles = listCodexForgeAgentRuntimeProfiles();
  const primary = profiles.filter((profile) =>
    ["PlannerAgent", "ExecutionAgent"].includes(profile.role)
  );
  const support = profiles.filter((profile) =>
    ["ResearchAgent", "MemoryCuratorAgent", "GraphOptimizerAgent"].includes(profile.role)
  );
  const reviewers = profiles.filter((profile) =>
    ["VerificationAgent", "RefactorAgent", "RiskAnalysisAgent"].includes(profile.role)
  );

  return (
    <section data-codexforge-brain-agent-activity style={panelStyle}>
      <div>
        <div style={eyebrowStyle}>Agent runtime</div>
        <h2 style={titleStyle}>Registered agent roles</h2>
      </div>
      <div style={laneGridStyle}>
        <Lane title="Primary lane" profiles={primary} />
        <Lane title="Support lane" profiles={support} />
        <Lane title="Reviewer lane" profiles={reviewers} />
      </div>
      <div style={gateStyle}>
        <strong>Review gates: </strong>
        scope clarity, write scope, approval gate visibility, validation coverage,
        schema drift, graph mutation safety, external access risk.
      </div>
      <div style={safeStyle}>
        These roles come from the local agent registry. Activity telemetry is unavailable.
      </div>
    </section>
  );
}

function Lane({
  title,
  profiles,
}: {
  title: string;
  profiles: ReturnType<typeof listCodexForgeAgentRuntimeProfiles>;
}) {
  return (
    <div style={laneStyle}>
      <div style={sectionTitleStyle}>{title}</div>
      {profiles.map((profile, index) => (
        <div
          key={buildStableReactKey("agent-profile", [title, profile.role, profile.permission], index)}
          style={agentStyle}
        >
          <strong>{profile.role}</strong>
          <span style={mutedStyle}>{profile.permission}</span>
          <span style={mutedStyle}>{profile.safeBoundaries[0]}</span>
        </div>
      ))}
    </div>
  );
}

const panelStyle: CSSProperties = {
  display: "grid",
  gap: 14,
  padding: 16,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
};

const laneGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
  gap: 10,
};

const laneStyle: CSSProperties = {
  display: "grid",
  alignContent: "start",
  gap: 8,
  padding: 11,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
};

const agentStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  padding: 9,
  borderRadius: 8,
  background: "var(--shell-surface)",
  fontSize: 12,
  lineHeight: 1.4,
};

const gateStyle: CSSProperties = {
  padding: 11,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  fontSize: 12,
  lineHeight: 1.5,
};

const safeStyle: CSSProperties = {
  padding: 11,
  borderRadius: 8,
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface-raised)",
  fontSize: 12,
  lineHeight: 1.5,
};

const mutedStyle: CSSProperties = {
  color: "var(--shell-muted)",
};

const eyebrowStyle: CSSProperties = {
  fontSize: 10,
  fontWeight: 900,
  letterSpacing: 0,
  textTransform: "uppercase",
  color: "var(--shell-ink)",
};

const sectionTitleStyle: CSSProperties = {
  ...eyebrowStyle,
  color: "var(--shell-muted)",
};

const titleStyle: CSSProperties = {
  margin: "4px 0 0",
  fontSize: 18,
  lineHeight: 1.2,
};
