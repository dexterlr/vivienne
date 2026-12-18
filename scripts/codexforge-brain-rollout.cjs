"use strict";

const fs = require("node:fs");
const path = require("node:path");
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const itemId = /^[A-Za-z0-9._-]{1,160}$/u;
const maxLine = 256 * 1024;

// Rollouts interleave visible events with potentially very large tool outputs.
// Keep at most one bounded line, even when an unrelated event is many megabytes.
function* records(fd, offset = 0) {
  const chunk = Buffer.allocUnsafe(64 * 1024);
  const line = Buffer.allocUnsafe(maxLine);
  let length = 0;
  let position = offset;
  let count;
  while ((count = fs.readSync(fd, chunk, 0, chunk.length, position))) {
    position += count;
    let start = 0;
    while (start < count) {
      const next = chunk.subarray(start, count).indexOf(10);
      const bytes = next === -1 ? count - start : next;
      if (length + bytes <= maxLine) chunk.copy(line, length, start, start + bytes);
      length += bytes;
      if (next !== -1) {
        yield length > maxLine || !length ? null : JSON.parse(line.toString("utf8", 0, length));
        length = 0;
      }
      start += bytes + 1;
    }
  }
  if (length > 0 && length <= maxLine) {
    let tail;
    try { tail = JSON.parse(line.toString("utf8", 0, length)); } catch { return; }
    yield tail;
  }
}

function openRollout(filename, home, sessionId, { comparablePath }) {
  if (!uuid.test(sessionId) || typeof filename !== "string" || !path.isAbsolute(filename)) return null;
  const relative = path.relative(comparablePath(home), comparablePath(filename)).split(path.sep);
  const basename = relative.at(-1);
  const sessionDirectory = relative.length === 5 && relative[0] === "sessions" &&
    /^\d{4}$/u.test(relative[1]) && /^\d{2}$/u.test(relative[2]) && /^\d{2}$/u.test(relative[3]);
  const archiveDirectory = relative.length === 2 && relative[0] === "archived_sessions";
  if ((!sessionDirectory && !archiveDirectory) ||
      !basename.endsWith("-" + sessionId + ".jsonl") ||
      !/^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-/iu.test(basename)) return null;
  const before = fs.lstatSync(filename, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || comparablePath(fs.realpathSync.native(filename)) !== comparablePath(filename)) return null;
  const fd = fs.openSync(filename, "r");
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (opened.ino === before.ino && opened.dev === before.dev && opened.nlink === 1n) return fd;
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
  fs.closeSync(fd);
  return null;
}

function headerMatches(header, sessionId, workspace, { comparablePath }) {
  return header?.type === "session_meta" && header.payload?.id === sessionId &&
    (header.payload.session_id == null || header.payload.session_id === sessionId) &&
    typeof header.payload.cwd === "string" && comparablePath(header.payload.cwd) === comparablePath(workspace);
}

function rolloutMatches(fd, sessionId, workspace, history, qualifies = () => true) {
  const header = records(fd).next().value;
  return headerMatches(header, sessionId, workspace, history) && qualifies(header);
}

// Desktop supplies a chat created from another chat with this tool result on its opening turn.
// Only use that opening request. Ordinary tool outputs and later turns are not recall prompts.
function openingDelegation(fd, sessionId, workspace, history) {
  const stream = records(fd);
  const header = stream.next();
  if (header.done) return undefined;
  if (!headerMatches(header.value, sessionId, workspace, history)) return null;
  let turnId;
  let opening;
  for (const record of stream) {
    const item = record?.payload;
    if (record?.type === "event_msg" && item.type === "task_started") {
      if (turnId || !uuid.test(item.turn_id)) return null;
      turnId = item.turn_id;
    }
    if (record?.type === "event_msg" && ["task_complete", "turn_aborted", "task_aborted", "thread_rolled_back"].includes(item.type)) return null;
    if (record?.type === "event_msg" && item.type === "item_completed" && item.item?.type === "AgentMessage" &&
        item.item.phase === "final_answer") return null;
    if (record?.type === "response_item" && item.type === "message" && item.role === "assistant" &&
        item.phase === "final_answer") return null;
    if (opening) continue;
    if (record?.type !== "response_item" || item.type !== "function_call_output") continue;
    if (!turnId || item.namespace !== "codex_app" || item.name !== "create_thread" ||
        item.internal_chat_message_metadata_passthrough?.turn_id !== turnId || typeof item.output !== "string") return null;
    const task = history.delegatedTask(item.output, sessionId);
    if (!task) return null;
    opening = { ...task, turn_id: turnId };
  }
  // An incomplete opening can still arrive. Reading through the current tail prevents
  // a later lookup from claiming a delivery for a turn that has already ended.
  return opening;
}

// The projected user item and rollout can arrive at different times. Track each
// new turn independently so an earlier prompt cannot stand in for the current one.
function submittedTurn(fd, sessionId, workspace, history) {
  const stream = records(fd);
  const header = stream.next();
  if (header.done) return undefined;
  if (!headerMatches(header.value, sessionId, workspace, history)) return null;
  let turn;
  for (const record of stream) {
    const event = record?.payload;
    if (record?.type === "response_item" && event.type === "message" && event.role === "assistant" && event.phase === "final_answer") turn = null;
    if (record?.type !== "event_msg") continue;
    if (event.type === "task_started") {
      turn = uuid.test(event.turn_id) ? { turn_id: event.turn_id, prompt: undefined } : null;
    } else if (["thread_rolled_back", "task_complete", "turn_aborted", "task_aborted"].includes(event.type)) {
      turn = null;
    } else if (turn && event.type === "item_completed" && event.turn_id === turn.turn_id && event.thread_id === sessionId) {
      if (event.item?.type === "AgentMessage" && event.item.phase === "final_answer") turn = null;
      if (event.item?.type === "UserMessage") {
        const prompt = history.submittedUserText(event.item.content);
        if (!itemId.test(event.item.id ?? "") || !prompt) turn = null;
        else turn.prompt = prompt;
      }
    }
  }
  return turn;
}

// Re-read from offset zero so a descriptor retained before deletion includes late appends.
function readRollout(fd, sessionId, workspace, history) {
  const stream = records(fd);
  const header = stream.next().value;
  if (!headerMatches(header, sessionId, workspace, history)) return null;
  const delegated = history.isDelegatedDesktopChat(header.payload);
  let firstTurn;
  let firstItemSeen = false;
  const turns = new Map();
  for (const record of stream) {
    if (record?.type !== "event_msg") continue;
    const event = record.payload;
    if (event?.type === "thread_rolled_back" && Number.isSafeInteger(event.num_turns) && event.num_turns > 0) {
      for (const turnId of [...turns.keys()].slice(-event.num_turns)) turns.delete(turnId);
      continue;
    }
    if (!event || typeof event.turn_id !== "string" || !uuid.test(event.turn_id)) continue;
    if (event.type === "task_started" && !turns.has(event.turn_id)) {
      firstTurn ??= event.turn_id;
      turns.set(event.turn_id, { messages: [], final: null, checks: [], counted: [] });
    }
    const turn = turns.get(event.turn_id);
    if (!turn) continue;
    if (event.type === "task_complete" && turn.final && event.last_agent_message === turn.final.text) {
      turn.messages.push(turn.final);
      turn.final = null;
    }
    if (event.type !== "item_completed" || event.thread_id !== sessionId) continue;
    const isOpening = !firstItemSeen && event.turn_id === firstTurn;
    firstItemSeen = true;
    if (!Number.isSafeInteger(event.started_at_ms)) continue;
    const item = event.item;
    const date = new Date(event.started_at_ms);
    if (!Number.isFinite(date.getTime()) || typeof item?.id !== "string" || !itemId.test(item.id)) continue;
    if (item.type === "CommandExecution") {
      const counted = history.workspaceCountedRun?.(workspace, record);
      if (counted) turn.counted.push(counted);
      const check = history.workspaceCheck(workspace, item.cwd, item.id, item.command, item.status, item.exit_code);
      if (check) turn.checks.push(check);
      continue;
    }
    if (isOpening && delegated && item.type === "FunctionCallOutput" && item.namespace === "codex_app" && item.name === "create_thread") {
      const text = history.delegatedTaskInput(item.output, sessionId);
      if (text) turn.messages.push({ id: item.id, turnId: event.turn_id, role: "user", origin: "delegated-task", at: date.toISOString(), text });
      continue;
    }
    const user = item?.type === "UserMessage";
    if ((!user && !(item?.type === "AgentMessage" && item.phase === "final_answer")) ||
        !Array.isArray(item.content)) continue;
    const text = item.content.filter(block => block?.type === (user ? "text" : "Text") && typeof block.text === "string")
      .map(block => block.text).join("\n");
    if (!history.isVisibleCodexMessageText(text, user)) continue;
    const message = { id: item.id, turnId: event.turn_id, role: user ? "user" : "assistant", at: date.toISOString(), text,
      ...(!user && turn.checks.length ? { checkRuns: [...turn.checks] } : {}),
      ...(!user && turn.counted.length ? { countedRuns: [...turn.counted] } : {}) };
    if (user) turn.messages.push(message);
    else turn.final = message;
  }
  const messages = [...turns.values()].flatMap(turn => turn.messages);
  const counted = new Map();
  for (const [id, turn] of turns) {
    if (turn.counted.length) counted.set(id, turn.counted);
  }
  return counted.size ? history.withUnreportedCommands(messages, counted) : messages;
}

module.exports = { openRollout, openingDelegation, readRollout, rolloutMatches, records, submittedTurn };

