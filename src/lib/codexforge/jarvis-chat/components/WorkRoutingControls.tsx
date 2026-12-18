"use client";

import { LocalAnchor } from "@/LocalLink";
import { useId } from "react";
import { ChatRoutingSettings } from "./JarvisBrainRoutingSetting";
import type { useJarvisBrainRouting } from "./useJarvisBrainRouting";
import styles from "./JarvisBrainRoutingSetting.module.css";

type Routing = ReturnType<typeof useJarvisBrainRouting>;

export function workTurnMode(routing: Routing, local: boolean) {
  if (local) return "local-only";
  if (routing.loading || routing.saving) return undefined;
  if (!routing.planError && routing.plan?.available && routing.plan.enabled) return "on";
  if (!routing.sendReady) return undefined;
  return !routing.planError && routing.policy?.available && routing.policy.enabled ? "on" : "local-only";
}

export function workPlanProfile(routing: Routing, mode: ReturnType<typeof workTurnMode>) {
  return mode === "on" && routing.plan?.available && routing.plan.enabled ? routing.plan.profileId ?? undefined : undefined;
}

export function WorkRoutingControls({ routing, keepLocal, emailLocal, disabled, onLocalChange }: {
  routing: Routing;
  keepLocal: boolean;
  emailLocal: boolean;
  disabled: boolean;
  onLocalChange: (value: boolean) => void;
}) {
  const hintId = useId();
  return <div className={styles.workControls}>
    <p id={hintId} className={styles.note}>Replies stay on this PC. <LocalAnchor href="/model-checks">Check local models</LocalAnchor></p>
  </div>;
}
