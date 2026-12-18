import { completedChatCheck } from "./chat-outcome-run";
import { isStartupEvidenceText } from "./startup-evidence";

export type CountedCheckRun = Readonly<{
  executionId: string;
  threadId: string;
  turnId: string;
  at: string;
  check: string;
  passedAssertions: number;
  /** Named passing assertions printed by this execution, which can be a subset of its total. */
  passedChecks?: readonly string[];
}>;

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const executionId = /^(?:exec-|call_)[A-Za-z0-9._-]{1,150}$/u;
const testName = /(?:^|[-_.])(?:smoke|checks?|tests?|spec)(?=[-_.])/iu;
const script = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:ps1|[cm]?[jt]sx?|py)$/iu;
const fields = new Set(["executionId", "threadId", "turnId", "at", "check", "passedAssertions", "passedChecks"]);
const maxCheckLabels = 12;

function isCheckLabel(value: unknown): value is string {
  return typeof value === "string" && value.length <= 120 && /^[\p{L}\p{N}][\p{L}\p{N} ._'()-]*$/u.test(value) &&
    value === value.trim() && isStartupEvidenceText(value);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkPath(name: string) {
  const path = name.replaceAll("\\", "/").replace(/^\.\//u, "");
  return path.length <= 240 && script.test(path) && testName.test(path.slice(path.lastIndexOf("/") + 1)) &&
    isStartupEvidenceText(path) ? path : null;
}

export function isCountedCheckRun(value: unknown): value is CountedCheckRun {
  if (!record(value) || Object.keys(value).some(key => !fields.has(key)) ||
      typeof value.executionId !== "string" || !executionId.test(value.executionId) || !isStartupEvidenceText(value.executionId) ||
      typeof value.threadId !== "string" || !uuid.test(value.threadId) ||
      typeof value.turnId !== "string" || !uuid.test(value.turnId) ||
      typeof value.check !== "string" || checkPath(value.check) !== value.check ||
      typeof value.at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value.at) ||
      typeof value.passedAssertions !== "number" || !Number.isSafeInteger(value.passedAssertions) || value.passedAssertions < 0) return false;
  if (value.passedChecks !== undefined && (!Array.isArray(value.passedChecks) || value.passedChecks.length === 0 ||
      value.passedChecks.length > Math.min(maxCheckLabels, value.passedAssertions) || !value.passedChecks.every(isCheckLabel) ||
      new Set(value.passedChecks).size !== value.passedChecks.length)) return false;
  const time = Date.parse(value.at);
  return Number.isFinite(time) && new Date(time).toISOString() === value.at;
}

function directCheck(text: string, id: string) {
  const command = text.trim().replace(/^&\s+(?=[.\\/\w-]+\.ps1(?:\s|$))/iu, "");
  if (!/^[A-Za-z0-9_./\\: -]+$/u.test(command) || !completedChatCheck(id, command, "completed", 0)) return null;
  const words = command.split(/ +/u);
  const exe = words[0].split(/[/\\]/u).pop()?.toLowerCase().replace(/\.exe$/u, "");
  let argument = 0;
  if (exe === "node") {
    argument = 1;
    while (/^--(?:test|no-warnings)$/u.test(words[argument] ?? "")) argument++;
  } else if (exe && /^(?:python(?:3(?:\.\d+)?)?|py)$/iu.test(exe)) {
    argument = 1;
    while (/^-[bu3]$/iu.test(words[argument] ?? "")) argument++;
  } else if (exe === "pwsh" || exe === "powershell") {
    if (words[1]?.toLowerCase() !== "-file") return null;
    argument = 2;
  }
  const check = checkPath(words[argument] ?? "");
  // Commands naming several scripts have one exit status and may print several unrelated totals.
  return check && !words.slice(argument + 1).some(word => /\.(?:ps1|[cm]?[jt]sx?|py)$/iu.test(word)) ? check : null;
}

/** Recognise a PowerShell reporting wrapper only when the printed count is computed from the
 * same variable that captured one script invocation. Only validated assertion evidence is retained. */
function countedPowerShellCheck(command: string, id: string) {
  const statements = command.trim().split(/[;\r\n]+/u).map(line => line.trim()).filter(Boolean);
  if (!/^\$ErrorActionPreference\s*=\s*['"]Stop['"]$/iu.test(statements.shift() ?? "")) return null;
  if (/^try\s*\{$/iu.test(statements[0])) {
    const handler = statements.findIndex(line => /^\}\s*catch\s*\{$/iu.test(line));
    if (handler < 0) return null;
    const body = statements.splice(handler);
    if (body.pop() !== "}" || !/^exit\s+[1-9]\d*$/iu.test(body.pop() ?? "") ||
        !body.slice(1).every(line => /^Write-Output\s+\$_\.(?:Exception\.Message|ScriptStackTrace)$/iu.test(line))) return null;
    statements.shift();
  }
  const assignment = /^\$([a-z]\w*)\s*=\s*(@\()?\s*&\s+(.+?)\s+6>&1\s*(\))?$/iu.exec(statements.shift() ?? "");
  if (!assignment || !!assignment[2] !== !!assignment[4]) return null;
  const check = directCheck(assignment[3], id);
  if (!check || !check.toLowerCase().endsWith(".ps1")) return null;
  const variable = assignment[1].toLowerCase();
  if (statements.length === 2) {
    const preview = /^\$(\w+)\s*\|\s*Select-String\s+(?:-Pattern\s+)?'[^']*'$/iu.exec(statements.shift() ?? "");
    if (preview?.[1].toLowerCase() !== variable) return null;
  }
  if (statements.length !== 1) return null;
  const wrapped = /^Write-Output\s+\((.*)\)$/iu.exec(statements[0]);
  const count = /^(?:'Pass(?:ed)? assertions:\s*'|"Pass(?:ed)? assertions:\s*")\s*\+\s*@\(\s*\$(\w+)\s*\|\s*Select-String\s+(?:-Pattern\s+)?'\^\\\[PASS\\\]'\s*\)\.Count$/iu.exec(wrapped?.[1] ?? statements[0]);
  return count?.[1].toLowerCase() === variable ? check : null;
}

const summary = /^(?:(?:Pass(?:ed)? assertions|Assertions passed):\s*(\d+)|(?:All\s+)?(\d+)\s+assertions?\s+passed[.!]?)$/iu;

/** Cheap index filter before reading the originating command. */
export function hasTerminalAssertionTotal(output: string): boolean {
  const trimmed = output.trimEnd();
  return summary.test(trimmed.slice(trimmed.lastIndexOf("\n") + 1).trim());
}

function assertionEvidence(output: string) {
  const text = output.trimEnd();
  const last = text.lastIndexOf("\n") + 1;
  const match = summary.exec(text.slice(last).trim());
  if (!match) return null;
  const earlier = text.slice(0, last).split(/\r?\n/u);
  if (earlier.some(line => summary.test(line.trim()) || /^\s*\[FAIL\]/iu.test(line))) return null;
  const total = Number(match[1] ?? match[2]);
  if (!Number.isSafeInteger(total)) return null;
  const labels = new Set<string>();
  let printed = 0;
  for (const line of earlier) {
    const match = /^\s*\[PASS\]\s+(.+)$/u.exec(line);
    if (!match) continue;
    if (++printed > total) return null;
    const label = match[1].trim();
    if (labels.size < maxCheckLabels && isCheckLabel(label)) labels.add(label);
  }
  return labels.size ? { passedAssertions: total, passedChecks: [...labels] } : { passedAssertions: total };
}

/** Only a completed command event can attest a run. A quoted console log in a chat is ineligible. */
export function countedCheckRun(event: unknown): CountedCheckRun | null {
  if (!record(event) || event.type !== "event_msg" || !record(event.payload)) return null;
  const payload = event.payload;
  if (payload.type !== "item_completed" || !record(payload.item) || typeof payload.completed_at_ms !== "number" ||
      !Number.isSafeInteger(payload.completed_at_ms) || Math.abs(payload.completed_at_ms) > 8.64e15) return null;
  const item = payload.item;
  if (item.type !== "CommandExecution" || item.status !== "completed" || item.exit_code !== 0 ||
      typeof item.id !== "string" || !executionId.test(item.id) || typeof item.aggregated_output !== "string" ||
      item.aggregated_output.length > 1024 * 1024 || !Array.isArray(item.command) ||
      !item.command.length || item.command.length > 64 || !item.command.every(arg => typeof arg === "string" && arg.length <= 8192)) return null;
  const evidence = assertionEvidence(item.aggregated_output);
  if (!evidence) return null;
  const argv: string[] = item.command;
  const exe = argv[0].split(/[/\\]/u).pop()?.toLowerCase().replace(/\.exe$/u, "");
  const shell = exe === "pwsh" || exe === "powershell";
  let check: string | null;
  if (shell && /^-command$/iu.test(argv.at(-2) ?? "") && argv.slice(1, -2).every(arg => /^-(?:NoProfile|NonInteractive|NoLogo)$/iu.test(arg))) {
    const text = argv[argv.length - 1];
    check = directCheck(text, item.id) ?? countedPowerShellCheck(text, item.id);
  } else if (exe && /^(?:sh|bash|zsh)$/u.test(exe) && argv.length === 3 && /^-(?:c|lc)$/u.test(argv[1])) {
    check = directCheck(argv[2], item.id);
  } else {
    // Absolute interpreter paths can include spaces. Keep script paths and arguments unambiguous.
    if (argv.slice(1).some(arg => /\s/u.test(arg))) return null;
    const interpreter = exe && /^(?:node|py|python(?:3(?:\.\d+)?)?|powershell|pwsh)$/u.test(exe);
    check = directCheck([interpreter ? exe : argv[0], ...argv.slice(1)].join(" "), item.id);
  }
  const result = { executionId: item.id, threadId: payload.thread_id, turnId: payload.turn_id,
    at: new Date(payload.completed_at_ms).toISOString(), check, ...evidence };
  return isCountedCheckRun(result) ? result : null;
}
