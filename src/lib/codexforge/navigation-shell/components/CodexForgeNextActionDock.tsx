import Link from "@/LocalLink";
import type { CSSProperties } from "react";
import type { CodexForgeShellNextAction } from "../navigation-shell-types";

export function CodexForgeNextActionDock({
  action,
}: {
  action: CodexForgeShellNextAction;
}) {
  return (
    <aside
      aria-label="Vivienne next safe action"
      data-codexforge-next-action-dock="CodexForgeNextActionDock renders next action can route to /stabilization next action can recommend commit clean checkpoint"
      style={dock}
    >
      <span style={eyebrow}>Next safe action</span>
      <strong style={title}>{action.label}</strong>
      <p style={body}>{action.description}</p>
      {action.href ? (
        <Link href={action.href} style={link}>
          Open {action.href}
        </Link>
      ) : (
        <span style={notice}>Review before checkpoint or phase transition.</span>
      )}
    </aside>
  );
}

const dock: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
  borderRadius: 8,
  display: "grid",
  gap: 8,
  minWidth: 0,
  padding: 12,
};

const eyebrow: CSSProperties = {
  color: "var(--shell-ink)",
  fontSize: 11,
  fontWeight: 900,
  lineHeight: 1.2,
  textTransform: "uppercase",
};

const title: CSSProperties = {
  color: "var(--shell-ink)",
  fontSize: 15,
  lineHeight: 1.25,
  overflowWrap: "anywhere",
};

const body: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: 12,
  lineHeight: 1.45,
  margin: 0,
  overflowWrap: "anywhere",
};

const link: CSSProperties = {
  border: "1px solid var(--shell-active-edge)",
  background: "var(--shell-active)",
  borderRadius: 8,
  color: "var(--shell-ink)",
  fontSize: 12,
  fontWeight: 900,
  lineHeight: 1.2,
  padding: "8px 10px",
  textDecoration: "none",
  width: "fit-content",
};

const notice: CSSProperties = {
  color: "var(--shell-warning)",
  fontSize: 12,
  fontWeight: 760,
  lineHeight: 1.35,
};

