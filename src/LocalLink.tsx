import NextLink from "next/link";
import type { ComponentProps } from "react";
import { installedPage } from "./installed-pages";

// Check before rendering, including on first server render. Do not prefetch omitted tools.
function available(href: string | undefined) {
  if (!href) return false;
  if (/^https:\/\//i.test(href)) return true;
  if (/^(?:blob:|data:)/.test(href)) return true;
  if (href.startsWith("/api/codexforge/")) {
    return /^\/api\/codexforge\/(?:social-library|social-clips|social-previews|creator)\//.test(href);
  }
  return installedPage(href);
}
export default function LocalLink(props: ComponentProps<typeof NextLink>) {
  const href = typeof props.href === "string" ? props.href : props.href.pathname ?? undefined;
  if (!available(href)) return null;
  return <NextLink {...props} prefetch={false} />;
}
export function LocalAnchor(props: ComponentProps<"a">) {
  if (props.href !== undefined && !available(props.href)) return null;
  return <a {...props} />;
}
