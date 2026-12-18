"use client";

import Link from "@/LocalLink";
import styles from "./ProductBoundary.module.css";
import { CodexForgeBoundaryShell as CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeBoundaryShell";

export default function ProductError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <CodexForgeAppShell workspaceLabel="CodexForge" focusMode contentMaxWidth="wide" pageChrome="minimal" showRightRail={false} showSidebarSafetyNotice={false}>
      <section aria-labelledby="product-error-title" role="alert" className={styles.panel}>
        <h1 id="product-error-title">This product view could not be loaded</h1>
        <p>The action did not complete. No success is assumed and no provider retry, fallback, file write, or paid reroute was started.</p>
        <div aria-label="Error recovery actions" className={styles.actions}>
          <button type="button" onClick={reset} className={styles.primaryAction}>Try this view again</button>
          <Link href="/jarvis" className={styles.secondaryAction}>Return to Vivienne</Link>
          <Link href="/" className={styles.secondaryAction}>Go to Home</Link>
        </div>
      </section>
    </CodexForgeAppShell>
  );
}
