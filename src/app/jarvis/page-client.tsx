'use client';

import { JarvisUnifiedProductPageClientShell } from "@/lib/codexforge/jarvis-unified-product-ia-map/components";
import styles from "@/lib/codexforge/jarvis-unified-product-ia-map/components/AthenaLiveChat.module.css";

// 3914-3945 - Jarvis Unified Product IA and God-Tier UX Polish
// 4458-4489 - Athena Unified Chat Control Plane Foundation
// 4490-4521 - Athena Plugin Registry and Command Router
// 4522-4553 - Athena Approval-Gated Tool Execution Bridge
// 4554-4585 - Athena Cross-Workspace Run Timeline and Audit Memory
// 4842-4873 - Model Provider Approval Packet and Run Intent Preview
// Jarvis command center order upgraded
// normal user path is primary
export default function JarvisCommandCenterPageClient() {
  return (
    <div className={styles.route}>
      <JarvisUnifiedProductPageClientShell surfaceId="jarvis" />
    </div>
  );
}
