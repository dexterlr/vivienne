import "server-only";

import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import type { CodexHistoryRecord, CodexLearningMessage } from "./project-learning";
import { isSensitiveCodexMessage, type ProjectMemoryEntry } from "./project-learning";
import { outcomeReportId } from "./outcome-identity";
import { completedChatCheck, type ChatCheckRun } from "./chat-outcome-run";
import { countedCommandSources, readCountedCommands } from "./codex-counted-history.server";
import type { CountedCheckRun } from "./counted-check-run";
export { workspaceCountedRun } from "./codex-counted-history.server";

// node:sqlite ships with the desktop Node runtime. The project's Node 20 type
// definitions predate this module; this is the read-only subset used here.
type SqlRow = Record<string, unknown>;
export type SqliteReader = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...parameters: (string | number)[]): SqlRow | undefined;
    iterate(...parameters: (string | number)[]): Iterable<SqlRow>;
  };
  close(): void;
};
type SqliteModule = { DatabaseSync: new (filename: string, options: { readOnly: true }) => SqliteReader };

const THREAD_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;
const MAX_ITEM_BYTES = 256 * 1024;
const MAX_MESSAGE_BYTES = 64 * 1024;
const DELEGATION = /^<codex_delegation>\s*<source_thread_id>([^<>]+)<\/source_thread_id>\s*<input>([\s\S]+)<\/input>\s*<\/codex_delegation>$/u;
const DESKTOP_ENVELOPE = /^\s*(?:<\/?(?:environment_context|turn_aborted|subagent_notification|permissions\b|collaboration_mode|system[-_]reminder|developer_message|system_message|INSTRUCTIONS)(?:[\s>])|# AGENTS\.md instructions for\b)/imu;

export function comparablePath(value: string): string {
  if (process.platform !== "win32") return path.resolve(value);
  const normal = value.replace(/^\\\\\?\\UNC\\/iu, "\\\\").replace(/^\\\\\?\\/u, "");
  return path.resolve(normal).toLowerCase();
}

/** Project chat capture and report reopening share this directory boundary. */
export function isCodexProjectCwd(workspace: string, cwd: unknown): boolean {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return false;
  try {
    const root = comparablePath(realpathSync.native(workspace));
    const leaf = comparablePath(cwd);
    if (leaf === root) return true;
    const relative = path.relative(root, leaf);
    if (path.isAbsolute(relative) || relative.split(path.sep).some(part =>
      ["..", ".git", ".codex", ".codexforge", "node_modules", ".next"].includes(part))) return false;
    if (comparablePath(realpathSync.native(cwd)) !== leaf || !lstatSync(cwd).isDirectory()) return false;
    for (let dir = leaf; dir !== root; dir = path.dirname(dir)) {
      if (lstatSync(path.join(dir, ".git"), { throwIfNoEntry: false }) ||
          lstatSync(path.join(dir, ".codex", "config.toml"), { throwIfNoEntry: false })) return false;
    }
    return true;
  } catch { return false; }
}

export function databaseFile(home: string, fileName: "state_5.sqlite" | "thread_history_1.sqlite"): string {
  const absolute = path.join(home, fileName);
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const file = absolute + suffix;
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info && suffix) continue;
    if (!info?.isFile() || info.nlink !== 1 || comparablePath(realpathSync.native(file)) !== comparablePath(file)) {
      throw new Error("The connected Codex history database is unavailable or has an unexpected file identity.");
    }
  }
  return absolute;
}

const VISIBLE_MESSAGES = `
  SELECT i.turn_id, i.item_id, i.created_at_ms, i.item_type,
    CASE WHEN i.item_type = 'commandExecution' THEN json_extract(i.item_json, '$.status') END AS run_status,
    CASE WHEN i.item_type = 'commandExecution' THEN json_extract(i.item_json, '$.exitCode') END AS exit_code,
    CASE WHEN i.item_type = 'commandExecution' THEN json_extract(i.item_json, '$.cwd') END AS run_cwd,
    CASE i.item_type
      WHEN 'agentMessage' THEN json_extract(i.item_json, '$.text')
      WHEN 'commandExecution' THEN json_extract(i.item_json, '$.command')
      ELSE (
        SELECT group_concat(json_extract(block.value, '$.text'), char(10) ORDER BY CAST(block.key AS INTEGER))
        FROM json_each(i.item_json, '$.content') AS block
        WHERE block.type = 'object' AND json_extract(block.value, '$.type') = 'text'
          AND json_type(block.value, '$.text') = 'text'
      )
    END AS message_text
  FROM thread_items AS i
  JOIN thread_turns AS t ON t.thread_id = i.thread_id AND t.turn_id = i.turn_id
  WHERE i.thread_id = ? AND i.item_type IN ('userMessage', 'agentMessage', 'commandExecution')
    AND octet_length(i.item_json) <= ?
    AND json_valid(i.item_json)
    AND json_extract(i.item_json, '$.id') = i.item_id
    AND json_extract(i.item_json, '$.type') = i.item_type
    AND (
      (i.item_type = 'userMessage' AND json_type(i.item_json, '$.content') = 'array')
      OR (i.item_type = 'commandExecution' AND json_type(i.item_json, '$.exitCode') = 'integer')
      OR (i.item_type = 'agentMessage' AND i.item_id = t.final_agent_item_id
        AND json_extract(i.item_json, '$.phase') = 'final_answer')
    )
`;

/** Resolve a saved citation to its exact visible message in the owning workspace. */
export function readCodexReportSource(home: string, workspace: string, entry: ProjectMemoryEntry) {
  if (entry.kind === "decision" || entry.sourceType !== "codex-chat") return null;
  const report = outcomeReportId(entry);
  const prefix = "codex-chat:" + entry.sourceId + ":";
  if (!report.startsWith(prefix)) return null;
  const match = /^(assistant|user|confirmation):([\w.-]{1,160})$/u.exec(report.slice(prefix.length));
  if (!match) return null;
  return withThreadHistory(home, entry.sourceId, workspace, history => {
    const row = history.prepare(VISIBLE_MESSAGES + " AND i.item_id = ?").get(entry.sourceId, MAX_ITEM_BYTES, match[2]);
    const user = match[1] === "user";
    if (row?.item_type !== (user ? "userMessage" : "agentMessage") || row.created_at_ms !== Date.parse(entry.at)) return null;
    const text = row.message_text;
    return isVisibleCodexMessageText(text, user) && !isSensitiveCodexMessage(text) && text.includes(entry.text) ? text : null;
  }, isCodexProjectCwd);
}

// The desktop represents the opening prompt of a delegated chat as a typed delivery
// before the assistant answers. Later tool results cannot supply an opening prompt.
const OPENING_DELIVERY = `
  WITH first_turn AS (
    SELECT thread_id, turn_id FROM thread_turns WHERE thread_id = ? ORDER BY rollout_ordinal LIMIT 1
  ), opening AS (
    SELECT i.* FROM thread_items i JOIN first_turn t USING (thread_id, turn_id)
    ORDER BY i.rollout_ordinal LIMIT 1
  )
  SELECT turn_id, item_id, created_at_ms, updated_at_ordinal, json_extract(item_json, '$.output') AS output
  FROM opening WHERE item_type = 'functionCallOutput' AND octet_length(item_json) <= ? AND json_valid(item_json)
    AND json_extract(item_json, '$.id') = item_id AND json_extract(item_json, '$.type') = item_type
    AND json_extract(item_json, '$.namespace') = 'codex_app' AND json_extract(item_json, '$.name') = 'create_thread'
`;

export function isDelegatedDesktopChat(thread: SqlRow): boolean {
  return thread.thread_source === "agent_created_thread" && thread.source === "vscode" && thread.agent_path == null;
}

export function delegatedTask(output: unknown, threadId: string) {
  if (typeof output !== "string" || Buffer.byteLength(output, "utf8") > MAX_ITEM_BYTES) return null;
  const match = DELEGATION.exec(output);
  if (!match || !THREAD_ID.test(match[1]) || match[1].toLowerCase() === threadId.toLowerCase() ||
      /<\/?(?:codex_delegation|source_thread_id|input)(?=[\s/>])/iu.test(match[2])) return null;
  return isVisibleCodexMessageText(match[2], true) ? { sourceThreadId: match[1], prompt: match[2] } : null;
}

export function delegatedTaskInput(output: unknown, threadId: string): string | null {
  const text = delegatedTask(output, threadId)?.prompt;
  // Long-term capture accepts plain task prose. An opening lookup may also mention code such as x < 10.
  return text && !/[<>]/u.test(text) ? text : null;
}

/** Only a recorded first-party user item can supply a submitted recall prompt. */
export function submittedUserText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const text = content.filter(block => block?.type === "text" && typeof block.text === "string")
    .map(block => block.text as string).join("\n");
  return isVisibleCodexMessageText(text, true) ? text : undefined;
}

function exactChatCwd(workspace: string, cwd: unknown): boolean {
  return typeof cwd === "string" && comparablePath(cwd) === comparablePath(realpathSync.native(workspace));
}

function withThreadHistory<T>(codexHome: string, threadId: string, workspace: string,
  read: (history: SqliteReader, opening: SqlRow | undefined, catalogue: SqliteReader) => T,
  acceptsCwd = exactChatCwd): T | null {
  if (!THREAD_ID.test(threadId) || !path.isAbsolute(codexHome) || !path.isAbsolute(workspace)) {
    throw new Error("The Codex chat connection is invalid.");
  }
  const home = realpathSync.native(codexHome);
  if (comparablePath(codexHome) !== comparablePath(home)) {
    throw new Error("The connected Codex home has an unexpected location.");
  }
  const sqlite = process.getBuiltinModule?.("node:sqlite") as SqliteModule | undefined;
  if (!sqlite) throw new Error("The local Node runtime cannot read Codex history.");
  const catalogue = new sqlite.DatabaseSync(databaseFile(home, "state_5.sqlite"), { readOnly: true });
  try {
    catalogue.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;");
    // Older paginated catalogues lack source metadata. Their ordinary chat messages remain readable.
    const metadata = catalogue.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('threads') WHERE name IN ('source','thread_source','agent_path')").get();
    const columns = metadata?.n === 3 ? "cwd, history_mode, source, thread_source, agent_path" : "cwd, history_mode";
    const thread = catalogue.prepare("SELECT " + columns + " FROM threads WHERE id = ?").get(threadId);
    if (!thread) return null;
    if (!acceptsCwd(workspace, thread.cwd)) {
      throw new Error("The connected Codex chat belongs to a different workspace.");
    }
    if (thread.history_mode !== "paginated") throw new Error("The connected chat history format is unsupported.");

    const history = new sqlite.DatabaseSync(databaseFile(home, "thread_history_1.sqlite"), { readOnly: true });
    try {
      history.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; BEGIN;");
      const opening = isDelegatedDesktopChat(thread) ? history.prepare(OPENING_DELIVERY).get(threadId, MAX_ITEM_BYTES) : undefined;
      return read(history, opening, catalogue);
    } finally {
      history.close();
    }
  } finally {
    catalogue.close();
  }
}

/** Identify changes to the desktop's opening task, visible user messages and final answers. */
export function codexHistoryRevision(home: string, threadId: string, workspace: string): string | null {
  return withThreadHistory(home, threadId, workspace, (history, opening, catalogue) => {
    const digest = createHash("sha256").update(threadId);
    if (opening) digest.update(JSON.stringify([opening.turn_id, opening.item_id, opening.updated_at_ordinal]));
    const items = history.prepare(`
      SELECT i.turn_id, i.item_id, i.rollout_ordinal, i.updated_at_ordinal
      FROM thread_items AS i
      JOIN thread_turns AS t ON t.thread_id = i.thread_id AND t.turn_id = i.turn_id
      WHERE i.thread_id = ? AND (i.item_type IN ('userMessage','commandExecution') OR
        (i.item_type = 'agentMessage' AND i.item_id = t.final_agent_item_id))
      ORDER BY i.rollout_ordinal, i.item_id
    `);
    for (const item of items.iterate(threadId)) digest.update(JSON.stringify(item));
    try {
      const children = countedCommandSources(catalogue, threadId, workspace).slice(1);
      if (children.length) {
        const revision = history.prepare("SELECT next_rollout_ordinal FROM thread_history_projection_state WHERE thread_id=?");
        for (const child of children) digest.update(JSON.stringify([child.id, revision.get(child.id)?.next_rollout_ordinal]));
      }
    } catch { /* Older desktop projections may expose only visible-message history. */ }
    return digest.digest("hex");
  });
}

export function isVisibleCodexMessageText(text: unknown, userMessage: boolean): text is string {
  return typeof text === "string" && !!text.trim() && Buffer.byteLength(text, "utf8") <= MAX_MESSAGE_BYTES &&
    !(userMessage && DESKTOP_ENVELOPE.test(text));
}

export function workspaceCheck(workspace: string, cwd: unknown, id: unknown, command: unknown, status: unknown, exitCode: unknown) {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return null;
  const relative = path.relative(comparablePath(workspace), comparablePath(cwd));
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return null;
  return completedChatCheck(id, command, status, exitCode);
}

function delegatedOpeningMessage(opening: SqlRow | undefined, threadId: string): CodexLearningMessage | null {
  if (!opening || typeof opening.item_id !== "string" || typeof opening.turn_id !== "string" ||
      typeof opening.created_at_ms !== "number" || !Number.isSafeInteger(opening.created_at_ms)) return null;
  const text = delegatedTaskInput(opening.output, threadId);
  const at = new Date(opening.created_at_ms);
  if (!text || !Number.isFinite(at.getTime())) return null;
  return { id: opening.item_id, turnId: opening.turn_id, role: "user", origin: "delegated-task", text, at: at.toISOString() };
}

/** The indexed opening item can be visible before the rollout file contains the request. */
export function readCodexDelegatedOpening(codexHome: string, threadId: string, workspace: string) {
  return withThreadHistory(codexHome, threadId, workspace, (history, opening) => {
    const [turn, laterTurn] = history.prepare(`SELECT turn_id, status, final_agent_item_id FROM thread_turns
      WHERE thread_id = ? ORDER BY rollout_ordinal LIMIT 2`).iterate(threadId);
    if (!turn) return undefined; // The rollout can arrive before its projection.
    if (laterTurn || turn.status !== "inProgress" || turn.final_agent_item_id != null) return null;
    if (!opening) return undefined;
    if (opening.turn_id !== turn.turn_id || typeof turn.turn_id !== "string" || !THREAD_ID.test(turn.turn_id)) return null;
    const task = delegatedTask(opening.output, threadId);
    return task ? { ...task, turn_id: turn.turn_id } : null;
  });
}

/** Completed commands can be observed before a turn has a final reply, or after a chat is interrupted. */
export function withUnreportedCommands(messages: CodexLearningMessage[], byTurn?: ReadonlyMap<string, readonly CountedCheckRun[]>): CodexHistoryRecord[] {
  if (!byTurn?.size) return messages;
  const reported = new Set(messages.flatMap(message => message.countedRuns?.map(run => run.executionId) ?? []));
  const records: CodexHistoryRecord[] = [...messages];
  for (const [turnId, runs] of byTurn) {
    for (const run of runs) {
      if (reported.has(run.executionId)) continue;
      records.push({ role: "command", id: run.executionId, turnId, at: run.at, run });
      reported.add(run.executionId);
    }
  }
  return records;
}

/** Inspect only the latest turn and its latest actual user item, never an earlier question. */
export function readSubmittedTurn(home: string, threadId: string, workspace: string) {
  return withThreadHistory(home, threadId, workspace, history => {
    const turn = history.prepare(`SELECT turn_id, status, final_agent_item_id FROM thread_turns
      WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1`).get(threadId);
    if (!turn) return undefined;
    const id = turn.turn_id;
    if (typeof id !== "string" || !THREAD_ID.test(id) || turn.status !== "inProgress" || turn.final_agent_item_id != null) return null;
    const item = history.prepare(`SELECT item_type, item_id, CASE WHEN octet_length(item_json) <= ? THEN item_json END AS body
      FROM thread_items WHERE thread_id=? AND turn_id=? AND (item_type='userMessage' OR
        (item_type='agentMessage' AND json_valid(item_json) AND json_extract(item_json,'$.phase')='final_answer'))
      ORDER BY rollout_ordinal DESC LIMIT 1`)
      .get(MAX_ITEM_BYTES, threadId, id);
    if (!item) return { turn_id: id, prompt: undefined };
    if (item.item_type !== "userMessage" || typeof item.body !== "string" || typeof item.item_id !== "string") return null;
    const message = JSON.parse(item.body);
    if (message?.type !== "userMessage" || message.id !== item.item_id) return null;
    const prompt = submittedUserText(message.content);
    return prompt ? { turn_id: id, prompt } : null;
  });
}

/** Read the retained visible history for one server-bound thread and workspace. */
export function readCodexHistory(codexHome: string, threadId: string, workspace: string): CodexHistoryRecord[] | null {
  return withThreadHistory(codexHome, threadId, workspace, (history, opening, catalogue) => {
    const messages: CodexLearningMessage[] = [];
    const checks = new Map<string, ChatCheckRun[]>();
    let counted: Map<string, CountedCheckRun[]> | undefined;
    try {
      counted = readCountedCommands(codexHome, workspace, threadId, history, countedCommandSources(catalogue, threadId, workspace));
    } catch { /* Optional command provenance can be unavailable while messages remain readable. */ }
    const delegated = delegatedOpeningMessage(opening, threadId);
    if (delegated) messages.push(delegated);
    for (const row of history.prepare(VISIBLE_MESSAGES + " ORDER BY i.rollout_ordinal").iterate(threadId, MAX_ITEM_BYTES)) {
      if (row.item_type === "commandExecution" && typeof row.turn_id === "string") {
        const run = workspaceCheck(workspace, row.run_cwd, row.item_id, row.message_text, row.run_status, row.exit_code);
        if (run) {
          const inTurn = checks.get(row.turn_id) ?? [];
          inTurn.push(run);
          checks.set(row.turn_id, inTurn);
        }
        continue;
      }
      if (!isVisibleCodexMessageText(row.message_text, row.item_type === "userMessage")) continue;
      if (typeof row.item_id !== "string" || typeof row.turn_id !== "string" ||
        typeof row.created_at_ms !== "number" || !Number.isSafeInteger(row.created_at_ms)) continue;
      const date = new Date(row.created_at_ms);
      if (!Number.isFinite(date.getTime())) continue;
      const countedRuns = row.item_type === "agentMessage" ? counted?.get(row.turn_id)?.filter(run => run.at <= date.toISOString()) : undefined;
      messages.push({
        id: row.item_id, turnId: row.turn_id, role: row.item_type === "userMessage" ? "user" : "assistant",
        at: date.toISOString(), text: row.message_text,
        ...(row.item_type === "agentMessage" && checks.has(row.turn_id) ? { checkRuns: checks.get(row.turn_id) } : {}),
        ...(countedRuns?.length ? { countedRuns } : {}),
      });
    }
    return withUnreportedCommands(messages, counted);
  });
}
