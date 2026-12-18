"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { matchesCodexForgeProductNavigationPath } from "../navigation-product-route-registry";
import type { CodexForgeAppShellProps } from "../navigation-shell-types";
import { CodexForgeAppShell as ShellAtPath } from "./CodexForgeAppShell";

export function CodexForgeAppShell(props: CodexForgeAppShellProps) {
  const pathname = usePathname();
  const activePath = props.activePath ?? pathname ?? "/";
  const { focusMode, pageChrome, routeAvailability, showRightRail, showRouteTray } = props;
  const railVisible = showRightRail ?? (!focusMode && pageChrome !== "minimal");
  const productPath = matchesCodexForgeProductNavigationPath(activePath);
  const needsFullCatalog = Boolean(showRouteTray || railVisible || !productPath);
  const [catalog, setCatalog] = useState<typeof import("../navigation-route-registry") | null>();

  useEffect(() => {
    if (!needsFullCatalog || catalog !== undefined) return;
    let active = true;
    void import("../navigation-route-registry").then((loaded) => {
      if (active) setCatalog(loaded);
    }, () => {
      // The compact shell still provides navigation if the diagnostic catalog failed to load.
      if (active) setCatalog(null);
    });
    return () => { active = false; };
  }, [catalog, needsFullCatalog]);

  const expandedRoutes = useMemo(
    () => needsFullCatalog ? catalog?.buildCodexForgeNavigationRoutes(routeAvailability) : undefined,
    [catalog, needsFullCatalog, routeAvailability],
  );
  return (
    <ShellAtPath
      {...props}
      activePath={activePath}
      expandedRoutes={expandedRoutes}
      routeDetailsLoading={!productPath && catalog === undefined}
    />
  );
}

export const UnifiedCodexForgeShell = CodexForgeAppShell;
