"use client";

import { Component, type CSSProperties, type ReactNode } from "react";

type BrainGraph3DErrorBoundaryProps = {
  fallback: ReactNode;
  children: ReactNode;
};

type BrainGraph3DErrorBoundaryState = {
  failed: boolean;
};

export class BrainGraph3DErrorBoundary extends Component<
  BrainGraph3DErrorBoundaryProps,
  BrainGraph3DErrorBoundaryState
> {
  state: BrainGraph3DErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): BrainGraph3DErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(): void {
    this.setState({ failed: true });
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const safeWrapStyle: CSSProperties = {
  minWidth: 0,
  maxWidth: "100%",
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

export function BrainGraph3DFallback(props: { onSwitchTo2D: () => void }) {
  return (
    <div
      data-codexforge-brain-graph-3d-fallback="true"
      style={{
        minHeight: 520,
        display: "grid",
        placeItems: "center",
        padding: 24,
        color: "var(--shell-ink)",
        background: "var(--shell-sunken)",
      }}
    >
      <div style={{ display: "grid", gap: 12, maxWidth: 520, textAlign: "center", ...safeWrapStyle }}>
        <p style={{ margin: 0, fontSize: 12, fontWeight: 900, letterSpacing: 0, textTransform: "uppercase", color: "var(--shell-accent)" }}>
          3D renderer unavailable
        </p>
        <h3 style={{ margin: 0, fontSize: 24, lineHeight: 1.1 }}>WebGL graph fell back safely</h3>
        <p style={{ margin: 0, color: "var(--shell-muted)", lineHeight: 1.5 }}>
          The SVG graph remains available with the same selected-node inspector and graph actions.
        </p>
        <button
          type="button"
          onClick={props.onSwitchTo2D}
          style={{
            justifySelf: "center",
            border: "1px solid var(--shell-control-edge)",
            background: "var(--shell-surface-raised)",
            color: "inherit",
            borderRadius: 10,
            padding: "10px 14px",
            cursor: "pointer",
            fontWeight: 760,
          }}
        >
          Open 2D graph
        </button>
      </div>
    </div>
  );
}
