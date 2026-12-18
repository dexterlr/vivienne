"use client";

import { lazy, Suspense } from "react";
import type { CodexForgeAppShellProps } from "../navigation-shell-types";

const AppShell = lazy(() =>
  import("./CodexForgeClientAppShell").then(module => ({ default: module.CodexForgeAppShell }))
);

export function CodexForgeBoundaryShell(props: CodexForgeAppShellProps) {
  return (
    <Suspense fallback={<main>{props.children}</main>}>
      <AppShell {...props} />
    </Suspense>
  );
}
