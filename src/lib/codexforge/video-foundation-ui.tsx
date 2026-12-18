"use client";

import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import type { CSSProperties, ReactNode } from "react";

export type CodexForgePreviewLink = {
  href: string;
  label: string;
  primary?: boolean;
};

export function buildPreviewFoundationStableKey(...parts: Array<string | number | null | undefined>): string {
  return parts
    .map((part) =>
      String(part ?? "empty")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, "-")
    )
    .filter(Boolean)
    .join(":");
}

export function PreviewFoundationHero({
  phase,
  title,
  subtitle,
  primary,
  links,
  headingLevel = "h1",
}: {
  phase: string;
  title: string;
  subtitle: string;
  primary: CodexForgePreviewLink;
  links: CodexForgePreviewLink[];
  headingLevel?: "h1" | "h2";
}) {
  const Heading = headingLevel;

  return (
    <section style={previewStyles.hero}>
      <div>
        <span style={previewStyles.eyebrow}>{phase}</span>
        <Heading style={previewStyles.headline}>{title}</Heading>
        <p style={previewStyles.lede}>{subtitle}</p>
      </div>
      <div style={previewStyles.linkRow}>
        <PreviewFoundationLink link={{ ...primary, primary: true }} />
        {links.map((link, index) => (
          <PreviewFoundationLink key={buildPreviewFoundationStableKey("hero-link", index, link.href, link.label)} link={link} />
        ))}
      </div>
    </section>
  );
}

function PreviewFoundationLink({ link }: { link: CodexForgePreviewLink }) {
  const style = link.primary ? previewStyles.primaryLink : previewStyles.link;
  if (link.href.startsWith("#")) {
    return (
      <LocalAnchor href={link.href} style={style}>
        {link.label}
      </LocalAnchor>
    );
  }

  return (
    <Link href={link.href} style={style}>
      {link.label}
    </Link>
  );
}

export function PreviewFoundationCard({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <article style={previewStyles.card}>
      <h2 style={previewStyles.title}>{title}</h2>
      {children}
    </article>
  );
}

export function PreviewFoundationSafetyStrip({ items }: { items: string[] }) {
  return (
    <section style={previewStyles.safetyStrip}>
      {items.map((item, index) => (
        <span key={buildPreviewFoundationStableKey("safety", index, item)} style={previewStyles.safetyPill}>
          {item}
        </span>
      ))}
    </section>
  );
}

export function PreviewFoundationEmptyState({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <section style={previewStyles.empty}>
      <h2 style={previewStyles.title}>{title}</h2>
      <p style={previewStyles.copy}>{message}</p>
    </section>
  );
}

export function PreviewFoundationPillList({ items }: { items: string[] }) {
  return (
    <div style={previewStyles.pillList}>
      {items.map((item, index) => (
        <span key={buildPreviewFoundationStableKey("pill", index, item)} style={previewStyles.pill}>
          {item}
        </span>
      ))}
    </div>
  );
}

export function PreviewFoundationCopy({ children }: { children: ReactNode }) {
  return <p style={previewStyles.copy}>{children}</p>;
}

export function PreviewFoundationDetail({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  return (
    <details style={previewStyles.advanced}>
      <summary>{summary}</summary>
      <div style={previewStyles.detailBody}>{children}</div>
    </details>
  );
}

export const previewStyles: Record<string, CSSProperties> = {
  shell: {
    color: "var(--shell-ink)",
    display: "grid",
    gap: 16,
    minWidth: 0,
    width: "100%",
  },
  hero: {
    background: "var(--shell-surface)",
    border: "1px solid var(--shell-edge)",
    borderRadius: 18,
    display: "flex",
    flexWrap: "wrap",
    gap: 16,
    justifyContent: "space-between",
    padding: 22,
  },
  eyebrow: {
    color: "var(--shell-accent)",
    fontSize: 11,
    fontWeight: 900,
  },
  headline: {
    fontSize: "var(--shell-title-size)",
    letterSpacing: 0,
    lineHeight: 1.1,
    margin: "8px 0",
    overflowWrap: "normal",
    whiteSpace: "normal",
  },
  lede: {
    color: "var(--shell-muted)",
    fontSize: 14,
    lineHeight: 1.55,
    margin: 0,
    maxWidth: 760,
  },
  linkRow: {
    alignContent: "flex-start",
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
  },
  link: {
    border: "1px solid var(--shell-control-edge)",
    borderRadius: 12,
    color: "var(--shell-accent)",
    fontSize: 12,
    fontWeight: 900,
    padding: "9px 11px",
    textDecoration: "none",
  },
  primaryLink: {
    background: "var(--shell-accent)",
    border: "1px solid var(--shell-accent)",
    borderRadius: 999,
    color: "var(--shell-accent-ink)",
    fontSize: 12,
    fontWeight: 900,
    padding: "9px 11px",
    textDecoration: "none",
  },
  grid: {
    display: "grid",
    gap: 12,
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))",
  },
  card: {
    background: "var(--shell-surface)",
    border: "1px solid var(--shell-edge)",
    borderRadius: 16,
    display: "grid",
    gap: 10,
    padding: 14,
  },
  title: {
    fontSize: 18,
    letterSpacing: 0,
    margin: 0,
  },
  copy: {
    color: "var(--shell-muted)",
    fontSize: 13,
    lineHeight: 1.5,
    margin: 0,
  },
  safetyStrip: {
    background: "var(--shell-surface)",
    border: "1px solid var(--shell-edge)",
    borderRadius: 16,
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    padding: 12,
  },
  safetyPill: {
    background: "var(--shell-surface-raised)",
    border: "1px solid var(--shell-edge)",
    borderRadius: 999,
    color: "var(--shell-success)",
    fontSize: 12,
    fontWeight: 900,
    padding: "7px 9px",
  },
  empty: {
    background: "var(--shell-surface)",
    border: "1px dashed var(--shell-edge)",
    borderRadius: 16,
    display: "grid",
    gap: 8,
    padding: 14,
  },
  pillList: {
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
  },
  pill: {
    background: "var(--shell-surface-raised)",
    border: "1px solid var(--shell-edge)",
    borderRadius: 999,
    color: "var(--shell-ink)",
    fontSize: 12,
    fontWeight: 800,
    padding: "7px 9px",
  },
  advanced: {
    border: "1px solid var(--shell-edge)",
    borderRadius: 16,
    color: "var(--shell-ink)",
    padding: 12,
  },
  detailBody: {
    display: "grid",
    gap: 8,
    marginTop: 10,
  },
};
