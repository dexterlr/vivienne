import "server-only";

import { creatorNativeRootExists } from "@/lib/codexforge/creator/creator-native-filesystem.server";
import { CREATOR_PRODUCTION_DATA_ROOT_LABEL } from "@/lib/codexforge/creator/creator-policy";
import type { CreatorAuditEvent, CreatorProjectState } from "@/lib/codexforge/creator/creator-types";
import { resolveJarvisCreatorRuntimeIdentity } from "@/lib/codexforge/jarvis-chat/jarvis-creator-runtime-identity.server";
import { extractConversationMemory, type ProjectMemoryEntry } from "./project-learning";
import { readCachedJarvisMemory } from "./jarvis-memory-cache.server";
import { readVerifiedLessons } from "./verified-lesson.server";
import { linkProjectNoteReports, linkVerifiedNoteRepairs, readProjectNoteMemory } from "./project-note-memory.server";
import type { ProjectMemoryFeed } from "./development-chat.server";
import { readAllRetainedChatMemory } from "./retained-chat-memory.server";
import { withDecisionSupersessions } from "./decision-supersession.server";
import { projectCaptureSince } from "./project-capture-policy.server";
import { isChatDecisionChange, reconcileChatDecisions } from "./chat-decision-history.server";
import { withProjectMemoryWriter } from "./project-memory-writer.server";
import { filterProjectEvidence, recallableProjectEntries } from "./chat-table-evidence";
import type { RepeatedOutcome } from "./outcome-identity";
import { linkFailureRepairs } from "./outcome-repair";

function creatorEvidence(
  project: CreatorProjectState,
  event: CreatorAuditEvent
): Pick<ProjectMemoryEntry, "kind" | "text"> | null {
  const binding = project.runBindings.find((run) => run.sourceRunId === event.sourceRunId);
  const purpose = binding?.purpose;
  const operation = purpose ?? "website creation";
  const responseContract = binding?.responseContractVersion === "server-owned-page-v1"
    ? "the server-owned page contract"
    : "the artifact bundle contract";
  switch (event.eventType) {
    case "approval.recorded":
      return { kind: "decision", text: `The operator approved the ${operation} run.` };
    case "topology.repair_requested":
      return { kind: "decision", text: "The operator authorized rebuilding the document structure locally." };
    case "revision.materialized": {
      const repaired = project.auditEvents.some((other) =>
        other.stateRevision === event.stateRevision && other.eventType === "topology.repair_completed"
      );
      const runLabel = binding ? `The ${operation} run using ${responseContract}` : "The website creation run";
      const approach = repaired ? "Rebuilding the document structure locally" : runLabel;
      return {
        kind: "worked",
        text: `${approach} produced artifact revision ${event.artifactRevision} that passed Creator validation and was saved locally.`,
      };
    }
    case "output.rejected":
      return {
        kind: "did-not-work",
        text: event.summary === "The returned output was rejected before materialization." && binding
          ? `The ${operation} output did not match ${responseContract} and could not be published.`
          : `Blocking Creator checks prevented publishing the ${operation} output.`,
      };
    case "repair.result_rejected":
      return { kind: "did-not-work", text: "The repair attempt did not produce a publishable replacement." };
    case "topology.repair_rejected":
      return { kind: "did-not-work", text: "Rebuilding the document structure locally did not produce an accepted repair." };
    case "failure.recorded": {
      // A rejected repair and its terminal failure describe a single outcome.
      const rejectionAlreadyRecorded = project.auditEvents.some((other) =>
        other.stateRevision === event.stateRevision &&
        ["output.rejected", "repair.result_rejected", "topology.repair_rejected"].includes(other.eventType)
      );
      if (rejectionAlreadyRecorded) return null;
      return {
        kind: "did-not-work",
        text: purpose ? `Creator recorded a failure during ${purpose}.` : "Creator recorded a project operation failure.",
      };
    }
    default:
      return null;
  }
}

function extractCreatorMemory(project: CreatorProjectState): ProjectMemoryEntry[] {
  const entries: ProjectMemoryEntry[] = [];
  const decisionsByRun = new Map<string, string>();
  for (const event of project.auditEvents) {
    const evidence = creatorEvidence(project, event);
    if (!evidence) continue;
    const id = `creator:${project.identity.projectId}:${event.eventId}`;
    const runId = event.sourceRunId;
    entries.push({
      ...evidence,
      id,
      at: event.occurredAt,
      sourceType: "creator",
      sourceId: project.identity.projectId,
      sourceLabel: project.identity.projectTitle,
      relatedDecisionId: evidence.kind !== "decision" && runId ? decisionsByRun.get(runId) ?? null : null,
    });
    if (evidence.kind === "decision" && runId) decisionsByRun.set(runId, id);
  }
  return entries;
}

async function readCreatorMemory(testSuffix: string | null) {
  if (!testSuffix && process.platform === "win32" && !creatorNativeRootExists(CREATOR_PRODUCTION_DATA_ROOT_LABEL.split("/"))) return [];
  const { getCreatorRuntimePersistence } = await import("@/lib/codexforge/creator/creator-runtime.server");
  const { projectCreatorCatalogue } = await import("@/lib/codexforge/creator/creator-persistence.server");
  return projectCreatorCatalogue(getCreatorRuntimePersistence(), extractCreatorMemory);
}

async function readApplicationMemory(): Promise<ProjectMemoryEntry[]> {
  const { testSuffix } = resolveJarvisCreatorRuntimeIdentity();
  const readChat = async () => {
    const { createJarvisChatPersistence, createJarvisChatPersistenceForTesting } =
      await import("@/lib/codexforge/jarvis-chat/jarvis-chat-persistence.server");
    const chat = testSuffix ? createJarvisChatPersistenceForTesting(testSuffix) : createJarvisChatPersistence();
    return chat.projectLiveConversations(extractConversationMemory);
  };
  const [fromChat, fromCreator, fromNotes] = await Promise.all([
    testSuffix ? readChat() : readCachedJarvisMemory(readChat),
    readCreatorMemory(testSuffix),
    testSuffix ? [] : readProjectNoteMemory(),
  ]);
  return [...fromChat, ...fromCreator, ...fromNotes, ...readVerifiedLessons()];
}

function projectLinkedMemory(reconciled: ProjectMemoryEntry[], sourceEntries: ProjectMemoryEntry[], repeats?: RepeatedOutcome[]) {
  // Resolve current note citations after deduplication, even when an older decision snapshot exists.
  const entries = linkProjectNoteReports(recallableProjectEntries(reconciled, repeats), sourceEntries);
  return linkVerifiedNoteRepairs(linkFailureRepairs(entries));
}

type ReadMemory<T> = (entries: ProjectMemoryEntry[], repeats: readonly RepeatedOutcome[]) => T;

async function savedProjectSources() {
  return filterProjectEvidence([...await readApplicationMemory(), ...readAllRetainedChatMemory()]);
}

async function reconcileSavedMemory<T>(consume: ReadMemory<T>) {
  const repeats: RepeatedOutcome[] = [];
  const entries = await savedProjectSources();
  return consume(projectLinkedMemory(reconcileChatDecisions(entries), entries, repeats), repeats);
}

// The snapshot, any new supersession links, and publication share one project lock.
export async function withSavedProjectMemory<T>(consume: ReadMemory<T>, waitMs?: number): Promise<T> {
  if (resolveJarvisCreatorRuntimeIdentity().testSuffix) return consume([], []);
  return withProjectMemoryWriter(() => reconcileSavedMemory(consume), waitMs);
}

/** Readers of committed links need not wait behind a worker publishing the startup briefing. */
export async function withCommittedProjectMemory<T>(consume: ReadMemory<T>, waitMs?: number | null): Promise<T> {
  if (resolveJarvisCreatorRuntimeIdentity().testSuffix) return consume([], []);
  const repeats: RepeatedOutcome[] = [];
  const entries = await savedProjectSources();
  const pending = new Set<string>();
  const committed = reconcileChatDecisions(entries, pending);
  const readCommitted = () => consume(projectLinkedMemory(committed, entries, repeats), repeats);
  // A deadline-limited background read must never start a decision write.
  if (!pending.size || waitMs === null) return readCommitted();
  // Recheck sources before writing a pending link. If the writer is busy,
  // use the unaffected part of the same read without another catalogue scan.
  return withProjectMemoryWriter(() => reconcileSavedMemory(consume), waitMs, readCommitted);
}

export async function readSavedProjectMemory(): Promise<ProjectMemoryEntry[]> {
  return withSavedProjectMemory(entries => entries);
}

async function readSourceSnapshot(): Promise<ProjectMemoryFeed> {
  const { readDevelopmentChatMemory } = await import("./development-chat.server");
  const [application, development] = await Promise.all([readApplicationMemory(), readDevelopmentChatMemory()]);
  return { ...development, result: filterProjectEvidence([...application, ...development.result]) };
}

async function loadProjectMemoryFeed(): Promise<ProjectMemoryFeed> {
  function linkedFeed(snapshot: ProjectMemoryFeed, decisions: ProjectMemoryEntry[]): ProjectMemoryFeed {
    const ordered = decisions.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
    const repeats: RepeatedOutcome[] = [];
    const result = projectLinkedMemory(ordered, snapshot.result, repeats);
    return { ...snapshot, result, ...(repeats.length > 0 && { repeats }) };
  }
  let feed = await readSourceSnapshot();
  const pending = new Set<string>();
  const committed = feed.developmentChatStatus === "storage-error"
    ? withDecisionSupersessions(feed.result) : reconcileChatDecisions(feed.result, pending);
  const committedFeed = () => linkedFeed(feed, committed);
  if (pending.size) {
    feed = await withProjectMemoryWriter(async () => {
      // Recheck all sources under the lock before persisting a new link.
      const fresh = await readSourceSnapshot();
      const reconciled = fresh.developmentChatStatus === "storage-error"
        ? withDecisionSupersessions(fresh.result) : reconcileChatDecisions(fresh.result);
      return linkedFeed(fresh, reconciled);
    }, 0, committedFeed);
  } else {
    feed = committedFeed();
  }
  if (!resolveJarvisCreatorRuntimeIdentity().testSuffix) {
    try {
      if (projectCaptureSince() !== null) feed.projectCaptureEnabled = true;
    } catch {
      // A policy that cannot be verified must not hide the independently readable project records.
    }
  }
  return feed;
}

// Multiple tabs may poll while a slow catalogue read is still running. Release
// the promise after every read, including failures, so later polls see changes.
const pendingFeeds = new Map<string, Promise<ProjectMemoryFeed>>();

export function readProjectMemoryFeed(): Promise<ProjectMemoryFeed> {
  const { key } = resolveJarvisCreatorRuntimeIdentity();
  const pending = pendingFeeds.get(key);
  if (pending) return pending;
  const load = loadProjectMemoryFeed().finally(() => pendingFeeds.delete(key));
  pendingFeeds.set(key, load);
  return load;
}

export async function readCodexProjectMemoryFeed(): Promise<ProjectMemoryFeed> {
  const { readDevelopmentChatMemory } = await import("./development-chat.server");
  const development = await readDevelopmentChatMemory();
  const projected = withDecisionSupersessions(development.result);
  if (!projected.some(isChatDecisionChange)) {
    const chat = projected.filter(entry => entry.sourceType === "codex-chat");
    // Resolve copies against their original notes before limiting the response to chat evidence.
    const needsNotes = chat.some(entry => entry.kind !== "decision" && !entry.outcomeRunId);
    const notes = needsNotes && !resolveJarvisCreatorRuntimeIdentity().testSuffix ? await readProjectNoteMemory() : [];
    const codex = recallableProjectEntries([...notes, ...chat]).filter(entry => entry.sourceType === "codex-chat");
    if (!linkFailureRepairs(codex).some(entry => entry.repair)) return { ...development, result: codex };
  }
  const feed = await readProjectMemoryFeed();
  const chatEntries = feed.result.filter(entry => entry.sourceType === "codex-chat");
  const visibleIds = new Set(chatEntries.map(entry => entry.id));
  const repeats = feed.repeats?.filter(pair => visibleIds.has(pair.original.id) && pair.repeat.sourceType === "codex-chat");
  return { ...feed, repeats, result: chatEntries.map(entry => {
    if (!entry.repair || (visibleIds.has(entry.repair.fixId) && visibleIds.has(entry.repair.rerunId))) return entry;
    const original = { ...entry };
    delete original.repair;
    return original;
  }) };
}

export async function readProjectMemory(): Promise<ProjectMemoryEntry[]> {
  return (await readProjectMemoryFeed()).result;
}
