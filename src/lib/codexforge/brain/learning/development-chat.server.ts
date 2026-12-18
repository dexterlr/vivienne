import "server-only";

import { homedir } from "node:os";
import path from "node:path";
import { openCreatorNativeRoot } from "../../creator/creator-native-filesystem.server";
import { resolveJarvisCreatorRuntimeIdentity } from "../../jarvis-chat/jarvis-creator-runtime-identity.server";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";
import { readCodexHistory, readCodexReportSource } from "./codex-history.server";
import type { CodexHistoryRecord, ProjectMemoryEntry } from "./project-learning";
import { mergeProjectedChatMemory, readAllRetainedChatMemory } from "./retained-chat-memory.server";
import { projectCaptureSince } from "./project-capture-policy.server";
import type { RepeatedOutcome } from "./outcome-identity";

export type DevelopmentChatStatus = "unconfigured" | "connected" | "unavailable" | "retained" | "storage-error" | "watching";
export type ProjectMemoryFeed = {
  result: ProjectMemoryEntry[];
  developmentChatStatus: DevelopmentChatStatus;
  projectCaptureEnabled?: boolean;
  repeats?: RepeatedOutcome[];
};

export function openCodexReport(feed: ProjectMemoryFeed, id: string) {
  if (resolveJarvisCreatorRuntimeIdentity().testSuffix) return null;
  const entry = feed.result.find(item => item.id === id) ?? feed.repeats?.find(pair => pair.repeat.id === id)?.repeat;
  if (!entry) return null;
  try {
    return readCodexReportSource(process.env.CODEX_HOME || path.join(homedir(), ".codex"), CODEXFORGE_PROJECT_ROOT, entry);
  } catch {
    return null;
  }
}

export function boundThreadId(): string | null {
  try {
    const root = openCreatorNativeRoot([".codexforge", "brain"], "existing");
    try {
      const binding = JSON.parse(root.readFile(["development-chat.json"], 1024).toString("utf8"));
      if (binding?.version !== 1 || typeof binding.threadId !== "string" ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(binding.threadId)) {
        throw new Error("Invalid development chat binding");
      }
      return binding.threadId;
    } finally {
      root.close();
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "not_found") return null;
    throw error;
  }
}

function savedFeed(fallback: "unavailable" | "unconfigured" | "storage-error"): ProjectMemoryFeed {
  try {
    const result = readAllRetainedChatMemory();
    return {
      result,
      developmentChatStatus: fallback === "storage-error" ? fallback : projectCaptureSince() !== null
        ? "watching" : result.length ? "retained" : fallback,
    };
  } catch {
    return { result: [], developmentChatStatus: "storage-error" };
  }
}

type LinkedCapture =
  | { status: "connected"; entries: ProjectMemoryEntry[] }
  | { status: "unavailable" | "storage-error" };

/** Capture this binding without scanning unrelated archived chats on the server's event loop. */
export function captureLinkedChat(threadId: string): LinkedCapture {
  if (resolveJarvisCreatorRuntimeIdentity().testSuffix) return { status: "unavailable" };
  let messages: CodexHistoryRecord[] | null;
  try {
    const home = process.env.CODEX_HOME || path.join(homedir(), ".codex");
    messages = readCodexHistory(home, threadId, CODEXFORGE_PROJECT_ROOT);
    if (!messages) return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
  try {
    return { status: "connected", entries: mergeProjectedChatMemory(threadId, messages) };
  } catch {
    return { status: "storage-error" };
  }
}

export async function readDevelopmentChatMemory(): Promise<ProjectMemoryFeed> {
  // Test workspaces must never pick up a user's desktop history.
  if (resolveJarvisCreatorRuntimeIdentity().testSuffix) return { result: [], developmentChatStatus: "unconfigured" };
  let threadId: string | null;
  try {
    threadId = boundThreadId();
  } catch {
    return savedFeed("unavailable");
  }
  if (!threadId) return savedFeed("unconfigured");
  const capture = captureLinkedChat(threadId);
  if (capture.status !== "connected") return savedFeed(capture.status);
  try {
    const previous = readAllRetainedChatMemory(undefined, threadId);
    return { result: [...capture.entries, ...previous], developmentChatStatus: "connected" };
  } catch {
    return savedFeed("storage-error");
  }
}
