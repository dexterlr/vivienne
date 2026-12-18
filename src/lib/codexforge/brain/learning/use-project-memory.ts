"use client";

import { useEffect, useState } from "react";
import type { ProjectMemoryFeed } from "./development-chat.server";
import { fetchProjectMemoryFeed } from "./project-learning-client";

const EMPTY_FEED: ProjectMemoryFeed = { result: [], developmentChatStatus: "unconfigured" };

export function useProjectMemory() {
  const [feed, setFeed] = useState(EMPTY_FEED);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;

    async function loadFeed(initial = false) {
      if (signal.aborted || pending || (!initial && document.visibilityState === "hidden")) return;
      pending = true;
      try {
        const update = await fetchProjectMemoryFeed(signal);
        if (signal.aborted) return;
        setStatus("ready");
        setFeed(previous => {
          if (update.developmentChatStatus !== "storage-error") return update;
          const entries = new Map(previous.result.filter(entry => entry.sourceType === "codex-chat")
            .map(entry => [entry.id, entry]));
          for (const entry of update.result) entries.set(entry.id, entry);
          return {
            ...update,
            result: [...entries.values()].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)),
          };
        });
      } catch {
        // A transport failure supplies no evidence that a saved memory was removed.
        if (!signal.aborted) {
          setStatus(previous => previous === "ready" ? previous : "error");
          setFeed(previous => ({ ...previous, developmentChatStatus: "unavailable" }));
        }
      } finally {
        pending = false;
      }
    }

    const refreshVisibleFeed = () => { void loadFeed(); };
    void loadFeed(true);
    const polling = setInterval(refreshVisibleFeed, 15_000);
    document.addEventListener("visibilitychange", refreshVisibleFeed);
    return () => {
      controller.abort();
      clearInterval(polling);
      document.removeEventListener("visibilitychange", refreshVisibleFeed);
    };
  }, [revision]);

  function refresh() {
    setStatus("loading");
    setRevision(value => value + 1);
  }
  return { entries: feed.result, repeats: feed.repeats, developmentChatStatus: feed.developmentChatStatus, projectCaptureEnabled: feed.projectCaptureEnabled, status, refresh };
}
