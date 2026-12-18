/** Only the identity and subject of a completed check reach the message classifier.
 * Commands, arguments and tool output are never copied into project memory. */
export type ChatCheckRun = Readonly<{ id: string; terms: string[]; passed: boolean; exitCode?: number }>;

/** A bounded check name from the executable target, without paths, arguments or output. */
export function isExitReportSubject(value: unknown, text: unknown, passed: boolean): value is string {
  const code = typeof text === "string" ? reportedCheckExitCode(text) : undefined;
  return code !== undefined && (code === 0) === passed && typeof value === "string" &&
    value.length <= 96 && /^[a-z0-9]{2,24}(?: [a-z0-9]{2,24}){0,9}$/u.test(value);
}

const runId = /^[A-Za-z0-9._-]{1,160}$/u;
const generic = /^(?:node|scripts?|smoke|codexforge|tests?|checks?|spec|regression|suite|cjs|mjs|js|ts|tsx|ps1|py|exe|cmd|json|sh)$/u;
const shell = /^(?:.*[\\/])?(?:pwsh|powershell|bash|sh|zsh)(?:\.exe)?$/iu;

export function completedChatCheck(id: unknown, command: unknown, status: unknown, exitCode: unknown): ChatCheckRun | null {
  if (typeof id !== "string" || !runId.test(id) || (status !== "completed" && status !== "failed") ||
      typeof exitCode !== "number" || !Number.isInteger(exitCode) || exitCode < 0) return null;
  // The rollout provides argv; the SQLite projection renders the same argv as a shell command.
  let line: string;
  if (Array.isArray(command) && command.every(arg => typeof arg === "string")) {
    const shellFlag = command.findIndex(arg => /^(?:-command|-c|-lc)$/iu.test(arg));
    line = shell.test(command[0]) && shellFlag >= 0 && shellFlag === command.length - 2 ? command[shellFlag + 1] : command.join(" ");
  } else if (typeof command === "string") {
    const wrapper = /^("[^"]+"|\S+)\s+-(?:command|lc|c)\s+(['"])([\s\S]+)\2$/iu.exec(command);
    line = wrapper && shell.test(wrapper[1].replace(/^"|"$/gu, "")) ? wrapper[3] : command;
  } else return null;
  // A compound shell script has one exit code for several operations.
  if (line.length > 2048 || /[\r\n;&|<>$(){}]/u.test(line)) return null;
  const words = line.trim().toLowerCase().replaceAll("\\", "/").split(/\s+/u).map(word => word.replace(/^['"]|['"]$/gu, ""));
  if (words.some(word => /^(?:--(?:version|help|dry-run|if-present|showconfig|print-config|listtests|listfilesonly|collect-only)|-h)$/u.test(word))) return null;
  const exe = words[0].split("/").pop()?.replace(/\.(?:exe|cmd)$/u, "");
  let subject: string | undefined;
  if (exe === "node") {
    let i = 1;
    while (words[i] === "--test" || words[i] === "--no-warnings" || words[i] === "-r" || words[i] === "--require") {
      i += words[i] === "-r" || words[i] === "--require" ? 2 : 1;
    }
    const file = words[i]?.split("/").pop();
    if (file && /(?:^|[-_.])(?:smoke|test|tests|check|spec)(?:[-_.]|$)/u.test(file) && /\.[cm]?[jt]sx?$/u.test(file)) subject = file;
    else if (file === "tsc" && !words.includes("--version")) subject = "typescript";
  } else if (exe && /^(?:python(?:3(?:\.\d+)?)?|py)$/u.test(exe)) {
    let i = 1;
    while (words[i] === "-b" || words[i] === "-u" || words[i] === "-3") i++;
    const file = words[i]?.split("/").pop();
    if (file && /^(?:test_[\w.-]+|[\w.-]+_test)\.py$/u.test(file)) subject = file;
  } else if (exe === "pwsh" || exe === "powershell" || words[0].endsWith(".ps1")) {
    const file = words[0].endsWith(".ps1") ? words[0] : words[1] === "-file" ? words[2] : undefined;
    if (file && /(?:^|[/_.-])(?:smoke|test|check)[-_.][\w.-]*\.ps1$/u.test(file)) subject = file.split("/").pop();
  } else if (exe === "npm" || exe === "pnpm" || exe === "yarn") {
    const script = words[1] === "run" ? words[2] : words[1];
    if (script && /(?:^|[:-])(?:smoke|test|check|lint|typecheck)(?:$|[:-])/u.test(script)) subject = script;
  } else if (exe === "tsc") subject = "typescript";
  else if (exe && /^(?:pytest|jest|vitest|eslint)$/u.test(exe)) {
    subject = words.find((word, i) => i > 0 && !word.startsWith("-") && /[./]/u.test(word))?.split("/").pop() ?? exe;
  }
  if (!subject) return null;
  const terms = [...new Set((subject.match(/[a-z0-9]+/gu) ?? []).filter(word => word.length > 1 && !generic.test(word)))];
  return terms.length ? { id, terms, passed: exitCode === 0, exitCode } : null;
}

function reportedCheckExitCode(text: string): number | undefined {
  const match = /^(?:the |this )?(?:(?:(?:test|check|smoke) )?(?:suite|command|process)|test|check) (?:exited|finished) with (?:exit )?(?:code|status) (\d{1,10})[.!]?$/iu.exec(text);
  return match ? Number(match[1]) : undefined;
}

/** An unspecific exit-code report can refer to one uniquely identified test process in this turn. */
export function checkForExitReport(runs: readonly ChatCheckRun[], text: string): ChatCheckRun | undefined {
  const code = reportedCheckExitCode(text);
  if (code === undefined) return undefined;
  const matches = runs.filter(run => run.exitCode === code);
  return matches.length === 1 ? matches[0] : undefined;
}

/** The note is the source of the claim, as opposed to the subject of a new test. */
export function citesProjectNote(text: string): boolean {
  return /\b(?:project|the|this|that|our) notes?\s+(?:says?|said|gives?|gave|(?:show|report|record|link|list|document|confirm|mention)(?:s|ed)?|(?:state|note|date|tie|describe|attribute)[sd]?|identif(?:y|ies|ied)|establish(?:es|ed)?)\b/iu.test(text) ||
    /(?:^(?:[-*#]+\s*)?(?:from|per)|\b(?:according to|as (?:recorded|stated|documented|noted|described|reported) in|(?:comes?|came|quoted|copied|taken|drawn) from|repeat(?:s|ed|ing)?|restat(?:e[sd]?|ing)|recap(?:s|ped|ping)?))\s+(?:(?:the|our|a|that|this|saved)\s+)*(?:project )?notes?(?=\s*(?:[.!?,:;)—–]|$)|\s+(?:in|on|that|which|about|for|the|our|all|both|it)\b)/iu.test(text) ||
    /^(?:(?:the|our|saved)\s+)?(?:project )?notes?\s*:/iu.test(text);
}

// "I reran it yesterday" can be the first report of a real trial. Historical attribution
// prevents re-crediting a trial without using the age of the report as its identity.
export function historicalOutcome(text: string): boolean {
  return !!savedResultRetellingClaim(text) || citesProjectNote(text) || /\b(?:according to (?:the |our )?(?:archive|project memory|saved (?:notes|results))|(?:the |our )?(?:archive|project memory|startup notes|earlier (?:chat|report)) (?:says?|shows?|records?|reported|recorded)|(?:as |already )(?:previously )?(?:reported|recorded|noted)|(?:from|in) (?:the |our |an? )?(?:old|previous|earlier|original) (?:chat|report|run)|(?:recap|previous result|historical result|old result)\s*:)/iu.test(text);
}

export function savedResultRetellingClaim(text: string): string | undefined {
  const reported = /^(?:(?:the|our)\s+)?(?:(?:updated|saved|earlier|prior)\s+)?(?:project memory|chat reports?|test reports?)\s+(?:confirms?|confirmed|records?|shows?|states?|says?)\s+(?:that\s+)?(.+)$/iu;
  const attributed = /^(?:according to|per|as (?:recorded|reported|noted) in)\s+(?:(?:the|our)\s+)?(?:(?:updated|saved|earlier|prior)\s+)?(?:project memory|chat reports?|test reports?)\s*[:,]\s*(.+)$/iu;
  const claim = reported.exec(text)?.[1] ?? attributed.exec(text)?.[1];
  return claim && /\b(?:passed|failed|succeeded)\b/iu.test(claim) ? claim : undefined;
}

/** Explicitly relaying an already-saved report cannot establish another observation. */
export function repeatsSavedReport(text: string): boolean {
  return citesProjectNote(text) || /\b(?:from|according to|as (?:recorded|shown|noted) in)\s+(?:the |our )?(?:project memory|brain memory|startup (?:notes|briefing)|(?:previous|earlier|prior|other|another) chat)\b|\b(?:i(?:'m| am) (?:just )?(?:repeating|restating|recapping)|(?:just )?(?:repeating|restating|recapping) (?:the |an? )?(?:old|prior|earlier|saved|previous) (?:result|outcome|report)|(?:project memory|the archive|the earlier chat) (?:says?|records?|showed|shows?|reported|recorded))\b/iu.test(text);
}

/** A statement about an actual rerun, including a first-person external test report. */
export function reportsRerun(text: string): boolean {
  if (historicalOutcome(text) || /\b(?:if|whether|might|would|could|should|will|did not|didn't|never|not|did you|please|failed to (?:start|launch|create|spawn))\b|[?]/iu.test(text)) return false;
  return /\b(?:i|we)\s+(?:(?:have|just|also|actually|then)\s+)*(?:re-?ran|retested|ran\s+\S[^.!?;]*?\bagain\b)|\b(?:on|in|during|after)\s+(?:this|the new|the fresh|a fresh|my|our)\s+(?:re-?run|retest)\b/iu.test(text);
}

export function matchingCheckRun(runs: readonly ChatCheckRun[], text: string, passed: boolean): string | undefined {
  if (historicalOutcome(text)) return undefined;
  const words = new Set(text.toLowerCase().match(/[a-z0-9]+/gu));
  if (words.has("tsc") || words.has("typecheck")) words.add("typescript");
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    if (run.passed !== passed || !run.terms.every(term => words.has(term))) continue;
    // A single check cannot attest to a list of separate suites in the same sentence.
    if (text.split(/,\s*|\s+and\s+/iu).some(part =>
      /\b(?:tests?|checks?|suites?|typescript|eslint)\b/iu.test(part) &&
      !run.terms.some(term => part.toLowerCase().includes(term)))) continue;
    return run.id;
  }
  return undefined;
}
