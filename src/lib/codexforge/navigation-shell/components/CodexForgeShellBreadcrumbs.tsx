import Link from "@/LocalLink";
import type { CSSProperties } from "react";
import type { CodexForgeRouteBreadcrumb } from "../navigation-shell-types";

export function CodexForgeShellBreadcrumbs({
  breadcrumbs,
}: {
  breadcrumbs: readonly CodexForgeRouteBreadcrumb[];
}) {
  return (
    <nav
      aria-label="Vivienne shell breadcrumbs"
      data-codexforge-shell-breadcrumbs="CodexForgeShellBreadcrumbs renders breadcrumbs are deterministic"
      style={wrap}
    >
      {breadcrumbs.map((item, index) => (
        <span key={`${item.href}-${index}-${item.label}`} style={crumbWrap}>
          {index > 0 ? <span aria-hidden="true" style={separator}>/</span> : null}
          {index === breadcrumbs.length - 1 ? (
            <span aria-current="page" style={currentCrumb}>{item.label}</span>
          ) : (
            <Link href={item.href} style={crumb}>{item.label}</Link>
          )}
        </span>
      ))}
    </nav>
  );
}

const wrap: CSSProperties = {
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: "4px 8px",
  minWidth: 0,
};

const crumbWrap: CSSProperties = {
  alignItems: "center",
  display: "inline-flex",
  gap: 8,
  minWidth: 0,
};

const crumb: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
  fontWeight: 550,
  lineHeight: 1.4,
  overflowWrap: "anywhere",
  textDecoration: "underline",
  textUnderlineOffset: "0.2em",
};

const currentCrumb: CSSProperties = {
  ...crumb,
  color: "var(--shell-ink)",
  fontWeight: 650,
  textDecoration: "none",
};

const separator: CSSProperties = {
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
};
