import "server-only";

import { closeSync, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openRollout, records } from "../../../../../scripts/codexforge-brain-rollout.cjs";
import { countedCheckRun, hasTerminalAssertionTotal, isCountedCheckRun, type CountedCheckRun } from "./counted-check-run";
import { comparablePath, type SqliteReader } from "./codex-history.server";
import { CODEXFORGE_PROJECT_ROOT } from "../../server-safe-paths";

type Source = { id: string; cwd: string; filename: string; parentId?: string };

/** Both the catalogue spawn edge and the child's runtime metadata must agree on its parent. */
export function countedCommandSources(catalogue: SqliteReader, owner: string, workspace: string): Source[] {
  const columns = catalogue.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('threads') WHERE name IN ('rollout_path','agent_path','source','thread_source')").get();
  if (columns?.n !== 4) return [];
  const root = catalogue.prepare("SELECT rollout_path, agent_path, source, thread_source FROM threads WHERE id=?").get(owner);
  if (typeof root?.rollout_path !== "string" || root.agent_path != null ||
      !["vscode", "cli", "exec"].includes(String(root.source)) ||
      (root.thread_source != null && !["user", "agent_created_thread", "chatgpt_handoff"].includes(String(root.thread_source))) ||
      (root.source === "exec" && root.thread_source !== "user")) return [];
  const sources: Source[] = [{ id: owner, cwd: workspace, filename: root.rollout_path }];
  if (!catalogue.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='thread_spawn_edges'").get()) return sources;
  const children = catalogue.prepare(`SELECT t.id, t.cwd, t.rollout_path, t.agent_path,
    json_extract(t.source, '$.subagent.thread_spawn.parent_thread_id') AS declared_parent,
    json_extract(t.source, '$.subagent.thread_spawn.agent_path') AS declared_path
    FROM thread_spawn_edges s JOIN threads t ON t.id = s.child_thread_id
    WHERE s.parent_thread_id=? AND t.thread_source='subagent' AND t.history_mode='paginated' AND json_valid(t.source)`);
  const visited = new Set([owner]);
  for (const parent of sources) {
    for (const row of children.iterate(parent.id)) {
      if (typeof row.id !== "string" || visited.has(row.id) || row.declared_parent !== parent.id ||
          !row.agent_path || row.declared_path !== row.agent_path || typeof row.rollout_path !== "string" ||
          typeof row.cwd !== "string" || projectPrefix(workspace, row.cwd) === null) continue;
      visited.add(row.id);
      sources.push({ id: row.id, cwd: row.cwd, filename: row.rollout_path, parentId: parent.id });
    }
  }
  return sources;
}

function projectPrefix(workspace: string, directory: string): string | null {
  if (!path.isAbsolute(directory)) return null;
  const commandDir = comparablePath(directory);
  const relative = path.relative(comparablePath(workspace), commandDir);
  if (path.isAbsolute(relative) || relative.split(path.sep).includes("..")) return null;
  // Chat capture admits project subdirectories. Use one project-relative identity for the same check.
  const project = comparablePath(CODEXFORGE_PROJECT_ROOT);
  const chatLocation = path.relative(project, comparablePath(workspace));
  const root = path.isAbsolute(chatLocation) || chatLocation.split(path.sep).includes("..") ? comparablePath(workspace) : project;
  const prefix = path.relative(root, commandDir);
  if (!prefix) return "";
  if (prefix.split(path.sep).some(part => [".git", ".codex", ".codexforge", ".next", "node_modules"].includes(part))) return null;
  try {
    if (comparablePath(realpathSync.native(directory)) !== commandDir) return null;
    for (let dir = commandDir; dir !== root; dir = path.dirname(dir)) {
      if (existsSync(path.join(dir, ".git")) || existsSync(path.join(dir, ".codex", "config.toml"))) return null;
    }
  } catch { return null; }
  return prefix.split(path.sep).join("/");
}

/** Raw desktop command events use a file URL, while older rollouts use a native path. */
export function workspaceCountedRun(workspace: string, record: unknown): CountedCheckRun | null {
  const cwd = (record as { payload?: { item?: { cwd?: unknown } } } | null)?.payload?.item?.cwd;
  if (typeof cwd !== "string") return null;
  let directory = cwd;
  if (cwd.startsWith("file:")) {
    try { directory = fileURLToPath(cwd); } catch { return null; }
  }
  const run = countedCheckRun(record);
  if (!run) return null;
  const prefix = projectPrefix(workspace, directory);
  if (prefix === null) return null;
  if (!prefix) return run;
  const rebased = { ...run, check: prefix + "/" + run.check };
  return isCountedCheckRun(rebased) ? rebased : null;
}

/** Fetch raw argv only for indexed completed commands whose own output mentions assertions.
 * Seek from the authenticated turn's byte offset; never parse a whole project's rollouts for a page read. */
export function readCountedCommands(home: string, workspace: string, owner: string, history: SqliteReader, sources: Source[]) {
  const byTurn = new Map<string, CountedCheckRun[]>();
  if (!sources.length || history.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('thread_turns') WHERE name IN ('root_turn_id','rollout_byte_offset')").get()?.n !== 2) return byTurn;
  const candidates = history.prepare(`SELECT i.turn_id, i.item_id, t.root_turn_id, t.rollout_byte_offset AS offset,
    t.rollout_ordinal AS first, i.updated_at_ordinal AS last,
    substr(rtrim(json_extract(i.item_json, '$.aggregatedOutput'), char(9,10,13,32)), -256) AS tail
    FROM thread_items i JOIN thread_turns t USING (thread_id, turn_id)
    WHERE i.thread_id=? AND i.item_type='commandExecution' AND octet_length(i.item_json)<=262144 AND json_valid(i.item_json)
      AND json_extract(i.item_json, '$.status')='completed' AND json_extract(i.item_json, '$.exitCode')=0
      AND instr(lower(json_extract(i.item_json, '$.aggregatedOutput')), 'assertion')>0
    ORDER BY t.rollout_ordinal, i.updated_at_ordinal`);
  const wholeOutput = history.prepare("SELECT json_extract(item_json, '$.aggregatedOutput') AS output FROM thread_items WHERE thread_id=? AND item_id=? AND octet_length(item_json)<=262144");
  for (const source of sources) {
    let fd: number | null = null;
    try {
      let turn: unknown, reader: ReturnType<typeof records> | undefined, ordinal = 0;
      for (const row of candidates.iterate(source.id)) {
        if (typeof row.tail !== "string" || typeof row.item_id !== "string") continue;
        // A very long final line might have whitespace or padding before its count.
        const tail = row.tail.length === 256 && !row.tail.includes("\n")
          ? wholeOutput.get(source.id, row.item_id)?.output : row.tail;
        if (typeof tail !== "string" || !hasTerminalAssertionTotal(tail)) continue;
        const target = source.parentId ? row.root_turn_id : row.turn_id;
        if (typeof target !== "string" || typeof row.offset !== "number" || !Number.isSafeInteger(row.offset) || row.offset < 0 ||
            typeof row.first !== "number" || !Number.isSafeInteger(row.first) || typeof row.last !== "number" ||
            !Number.isSafeInteger(row.last) || row.last <= row.first) continue;
        if (fd === null) {
          fd = openRollout(source.filename, home, source.id, { comparablePath });
          if (fd === null) break;
          const header = records(fd).next().value;
          const meta = header?.payload;
          if (header?.type !== "session_meta" || meta?.id !== source.id || typeof meta.cwd !== "string" ||
              comparablePath(meta.cwd) !== comparablePath(source.cwd) ||
              (source.parentId ? meta.session_id !== owner || meta.source?.subagent?.thread_spawn?.parent_thread_id !== source.parentId
                : meta.session_id != null && meta.session_id !== owner)) break;
        }
        if (turn !== row.turn_id) {
          turn = row.turn_id;
          reader = records(fd, row.offset);
          const first = reader.next().value;
          if (first?.type !== "event_msg" || first.payload?.type !== "task_started" || first.payload.turn_id !== turn ||
              (source.parentId && first.payload.root_turn_id !== target)) reader = undefined;
          ordinal = row.first;
        }
        if (!reader || ordinal >= row.last) continue;
        let record;
        while (ordinal < row.last) {
          const next = reader.next();
          if (next.done) break;
          ordinal++;
          record = next.value;
        }
        if (ordinal !== row.last || record?.payload?.thread_id !== source.id || record.payload.turn_id !== turn ||
            record.payload.item?.id !== row.item_id) continue;
        const run = workspaceCountedRun(workspace, record);
        if (run) {
          const runs = byTurn.get(target) ?? [];
          runs.push(run);
          byTurn.set(target, runs);
        }
      }
    } catch {
      // A missing or rotating transcript cannot invalidate independently readable chat messages.
    } finally { if (fd !== null) closeSync(fd); }
  }
  return byTurn;
}
