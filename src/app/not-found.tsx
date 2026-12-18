import Link from "@/LocalLink";
import styles from "./ProductBoundary.module.css";
import { CodexForgeBoundaryShell as CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeBoundaryShell";

export default function ProductNotFound() {
  return (
    <CodexForgeAppShell workspaceLabel="Page not found" focusMode contentMaxWidth="wide" pageChrome="minimal" showRightRail={false} showSidebarSafetyNotice={false}>
      <section aria-labelledby="product-not-found-title" className={styles.panel}>
        <h1 id="product-not-found-title">Page not found</h1>
        <p>The link may be historical or unavailable. Continue from the canonical product Home or Vivienne workspace.</p>
        <div aria-label="Page recovery actions" className={styles.actions}>
          <Link href="/jarvis" className={styles.primaryAction}>Build with Vivienne</Link>
          <Link href="/" className={styles.secondaryAction}>Open CodexForge Home</Link>
          <Link href="/developer-diagnostics-hub-preview" className={styles.secondaryAction}>Developer Diagnostics</Link>
        </div>
      </section>
    </CodexForgeAppShell>
  );
}
