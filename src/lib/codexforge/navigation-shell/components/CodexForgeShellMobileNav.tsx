import { LocalAnchor } from "@/LocalLink";
import Link from "@/LocalLink";
import type { CSSProperties } from "react";
import type { CodexForgeNavigationRoute } from "../navigation-shell-types";
import { CODEXFORGE_PRIMARY_PRODUCT_AREAS, CODEXFORGE_PRODUCT_NAV_GROUPS, CODEXFORGE_RESUME_WORK_HREF, CODEXFORGE_WORKSPACE_SHORTCUTS, getCodexForgeShellDestinationLabel } from "../primary-product-area-model";
import styles from "./CodexForgeShell.module.css";

export function CodexForgeShellMobileNav({
  routes,
  activeHref,
}: {
  routes: readonly CodexForgeNavigationRoute[];
  activeHref: string;
}) {
  const primaryRoutes = CODEXFORGE_PRIMARY_PRODUCT_AREAS.flatMap((area) => {
    const route = routes.find((candidate) => candidate.href === area.href);
    return route ? [{ href: route.href, label: area.label }] : [];
  });
  const workspaceRoutes = [...primaryRoutes, ...CODEXFORGE_WORKSPACE_SHORTCUTS];

  return (
      <details
        className={styles.mobileNav}
        data-codexforge-shell-mobile-nav="CodexForgeShellMobileNav renders responsive command-deck navigation only on compact screens; desktop shell avoids duplicate top Routes clutter"
        style={details}
      >
        <summary style={summary}>Menu</summary>
        <nav aria-label="Vivienne mobile navigation" data-codexforge-mobile-nav-links="all canonical normal routes" style={nav}>
          {CODEXFORGE_PRODUCT_NAV_GROUPS.map(({ label, hrefs, disclosure }) => {
            const links = hrefs.flatMap(href => {
              if (href === CODEXFORGE_RESUME_WORK_HREF) {
                return primaryRoutes.some(route => route.href === "/")
                  ? [<LocalAnchor key={href} href={href} style={link}>{getCodexForgeShellDestinationLabel(href)}</LocalAnchor>]
                  : [];
              }
              const entry = workspaceRoutes.find(item => item.href === href);
              return entry ? [(
                <Link key={`mobile-${href}`} href={entry.href} aria-current={href === activeHref ? "page" : undefined}
                  style={href === activeHref ? activeLink : link}>
                  {getCodexForgeShellDestinationLabel(href) ?? entry.label}
                </Link>
              )] : [];
            });
            if (!links.length) return null;
            return disclosure ? (
              <details key={label} style={developerDetails} open={hrefs.some(href => href === activeHref) || undefined}>
                <summary style={developerSummary}>{label}</summary>
                <div style={groupLinks}>{links}</div>
              </details>
            ) : (
              <div key={label} role="group" aria-label={label} style={groupLinks}>
                <p aria-hidden="true" style={groupLabel}>{label}</p>
                {links}
              </div>
            );
          })}
          <details style={developerDetails} open={activeHref === "/developer-diagnostics-hub-preview" ? true : undefined}>
            <summary style={developerSummary}>Developer Diagnostics</summary>
            <Link
              href="/developer-diagnostics-hub-preview"
              aria-current={activeHref === "/developer-diagnostics-hub-preview" ? "page" : undefined}
              style={activeHref === "/developer-diagnostics-hub-preview" ? activeLink : link}
            >
              Open diagnostics
            </Link>
          </details>
        </nav>
      </details>
  );
}

const details: CSSProperties = {
  border: "1px solid var(--shell-edge)",
  background: "var(--shell-surface)",
  borderRadius: "var(--shell-radius)",
  color: "var(--shell-ink)",
  minWidth: 0,
};

const summary: CSSProperties = {
  cursor: "pointer",
  fontSize: "var(--shell-text-size)",
  fontWeight: 650,
  lineHeight: 1.4,
  minHeight: "var(--shell-target-size)",
  overflowWrap: "anywhere",
  padding: "11px 13px",
};

const nav: CSSProperties = {
  display: "grid",
  gap: 8,
  margin: "0 8px 8px",
  minWidth: 0,
};

const groupLinks: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: 6,
  minWidth: 0,
};

const groupLabel: CSSProperties = {
  gridColumn: "1 / -1",
  margin: "6px 3px 0",
  color: "var(--shell-muted)",
  fontSize: "var(--shell-meta-size)",
  fontWeight: 650,
};

const linkBase: CSSProperties = {
  alignItems: "center",
  borderRadius: "var(--shell-control-radius)",
  display: "flex",
  fontSize: "var(--shell-text-size)",
  fontWeight: 600,
  lineHeight: 1.35,
  maxWidth: "100%",
  minHeight: "var(--shell-target-size)",
  minWidth: 0,
  overflowWrap: "anywhere",
  padding: "8px 11px",
  textDecoration: "none",
};

const link: CSSProperties = {
  ...linkBase,
  background: "var(--shell-surface-raised)",
  border: "1px solid var(--shell-edge)",
  color: "var(--shell-ink)",
};

const activeLink: CSSProperties = {
  ...linkBase,
  background: "var(--shell-active)",
  border: "1px solid var(--shell-active-edge)",
  boxShadow: "inset 2px 0 var(--shell-accent)",
  color: "var(--shell-accent)",
};

const developerDetails: CSSProperties = {
  borderTop: "1px solid var(--shell-edge)",
  minWidth: 0,
  paddingTop: 2,
};

const developerSummary: CSSProperties = {
  ...summary,
  color: "var(--shell-muted)",
  paddingInline: 11,
};
