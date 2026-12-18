"use client";

import { LocalAnchor } from "@/LocalLink";
import { useState } from "react";
import type { LibraryKind } from "@/lib/codexforge/social-library/types";
import { libraryHref } from "../studio-client";
import { LookShelf } from "./LookShelf";
import styles from "./lookbook.module.css";

export default function Looks({ clipId, onSeek }: { clipId: string; onSeek: (seconds: number) => void }) {
  const [kind, setKind] = useState<LibraryKind>("character");
  return <section className={styles.workspace} aria-label="Clip lookbook">
    <div className={styles.actions} role="group" aria-label="Lookbook library">
      <button type="button" aria-pressed={kind === "character"} onClick={() => setKind("character")}>Characters</button>
      <button type="button" aria-pressed={kind === "scene"} onClick={() => setKind("scene")}>Scenes</button>
    </div>
    {(["character", "scene"] as const).map(category => <div key={category + clipId} hidden={kind !== category}>
      <LookShelf kind={category} clip={{ clipId, onSeek }} />
    </div>)}
    <LocalAnchor href={libraryHref(kind)}>Browse banked {kind} versions</LocalAnchor>
  </section>;
}
