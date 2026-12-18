import "server-only";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { CODEXFORGE_PROJECT_ROOT } from "../server-safe-paths";
import { loadCreatorNativeFilesystem } from "../creator/creator-native-filesystem.server";
import { JarvisChatPolicyError } from "../jarvis-chat/jarvis-chat-policy";
import { SELECTED_EDIT_MAX_CHARS, SELECTED_FILE_MAX_BYTES, selectedFileEligible, type CodingTrial, type SelectedFileEdit } from "./coding-trial";

const invalid = (message: string) => new JarvisChatPolicyError(400, "selected_file_invalid", message);
export const fileDigest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

/** Anchor both the proposal and its source to one non-reparse native handle so each can fence the other. */
export function openTrialWorkspace(write: boolean) {
  const parent = path.dirname(CODEXFORGE_PROJECT_ROOT);
  const anchor = path.dirname(parent);
  const segments = [path.basename(parent), path.basename(CODEXFORGE_PROJECT_ROOT)];
  const { Root } = loadCreatorNativeFilesystem();
  // The root comes exclusively from the installed workspace. Pin it without creating any directory.
  const pin = new Root(anchor, segments, "existing");
  if (!write) return pin;
  try { return new Root(anchor, segments, "persistent"); }
  finally { pin.close(); }
}

function isText(value: string) {
  // Encode/decode preserves valid Unicode and rejects unpaired surrogates in a supplied edit.
  return Buffer.from(value).toString("utf8") === value && !Array.from(value).some(char => {
    const point = char.charCodeAt(0);
    return point < 32 && point !== 9 && point !== 10 && point !== 13;
  });
}

export function validateSelection(value: SelectedFileEdit) {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 4 || !selectedFileEligible(value.path) || typeof value.sourceDigest !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.sourceDigest) || typeof value.beforeText !== "string" ||
      typeof value.afterText !== "string" || !value.beforeText.length ||
      value.beforeText.length > SELECTED_EDIT_MAX_CHARS || value.afterText.length > SELECTED_EDIT_MAX_CHARS ||
      !isText(value.beforeText) || !isText(value.afterText)) {
    throw invalid("Choose a supported project file and a short, exact text replacement.");
  }
}

export function readSelectedFileForReview(file: string) {
  if (!selectedFileEligible(file)) throw invalid("The selected path is outside the supported project files.");
  const root = openTrialWorkspace(false);
  try {
    const bytes = root.readFile(file.split("/"), SELECTED_FILE_MAX_BYTES);
    const content = bytes.toString("utf8");
    if (!Buffer.from(content).equals(bytes) || !isText(content)) throw invalid("Choose a UTF-8 text file.");
    return { path: file, content, sourceDigest: fileDigest(bytes) };
  } catch (error) {
    if (error instanceof JarvisChatPolicyError) throw error;
    throw new JarvisChatPolicyError(422, "selected_file_invalid", "The selected file could not be opened as a small, regular local file.");
  } finally { root.close(); }
}

/** Textareas normalize line endings. Map that selection back to its original byte-preserving text. */
export function replaceSelectedText(source: string, selection: SelectedFileEdit) {
  const needle = selection.beforeText.replace(/\r\n?/g, "\n");
  const normalized = source.replace(/\r\n?/g, "\n");
  const index = normalized.indexOf(needle);
  if (index < 0 || normalized.indexOf(needle, index + 1) !== -1) {
    throw invalid("The original text must occur exactly once in the selected revision.");
  }
  function originalOffset(wanted: number) {
    let original = 0;
    for (let count = 0; count < wanted; count++) {
      original += source.startsWith("\r\n", original) ? 2 : 1;
    }
    return original;
  }
  const from = originalOffset(index), to = originalOffset(index + needle.length);
  const newline = source.slice(from, to).match(/\r\n|\r|\n/)?.[0] ?? source.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const replacement = selection.afterText.replace(/\r\n?|\n/g, newline);
  const after = source.slice(0, from) + replacement + source.slice(to);
  if (after === source) throw invalid("The replacement must change the selected text.");
  if (Buffer.byteLength(after) > SELECTED_FILE_MAX_BYTES) throw invalid("The proposed file exceeds the review size limit.");
  return after;
}

export function selectedCheckLabel(file: string) {
  if (/\.json$/i.test(file)) return "Verify the reviewed text replacement and parse JSON";
  if (/\.(?:tsx?|jsx)$/i.test(file)) return "Verify the reviewed text replacement and check " + path.extname(file).slice(1).toUpperCase() + " syntax";
  if (/\.[mc]?js$/i.test(file)) return "Verify the reviewed text replacement and check JavaScript syntax";
  return "Verify UTF-8 and the exact reviewed text replacement";
}

// Read one source from stdin. Supplying the script kind directly avoids project and plugin discovery.
const TYPESCRIPT_SYNTAX_CHECK = [
  'const fs = require("node:fs");',
  'let ts;',
  'try { ts = require(process.argv[1]); } catch { process.exit(2); }',
  'const kind = process.argv[2];',
  'const unit = ts.createSourceFile("selected." + kind.toLowerCase(), fs.readFileSync(0, "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind[kind]);',
  'for (const diagnostic of unit.parseDiagnostics.slice(0, 3)) {',
  '  const loc = unit.getLineAndCharacterOfPosition(diagnostic.start ?? 0);',
  '  console.error("Line " + (loc.line + 1) + ", column " + (loc.character + 1) + ": " + ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));',
  '}',
  'process.exitCode = unit.parseDiagnostics.length ? 1 : 0;',
].join("\n");

const REVIEWED_TEXT_CHECK = [
  'const bytes = require("node:fs").readFileSync(0);',
  'const hash = require("node:crypto").createHash("sha256").update(bytes).digest("hex");',
  'if (hash !== process.argv[1]) {',
  '  console.error("Revision check failed. The file differs from the exact reviewed replacement.");',
  '  process.exitCode = 1;',
  '} else {',
  '  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);',
  '  if (process.argv[2] === "json") {',
  '    try { JSON.parse(text); console.log("JSON syntax passed."); }',
  '    catch { console.error("The reviewed change is present. JSON syntax failed."); process.exitCode = 1; }',
  '  }',
  '}',
].join("\n");

function runParser(args: string[], bytes: Buffer) {
  const child = spawnSync(process.execPath, args, { input: bytes, encoding: "utf8", shell: false,
    timeout: 5000, windowsHide: true, maxBuffer: 64 * 1024, env: { SystemRoot: process.env.SystemRoot, NODE_ENV: "test" } });
  if (child.error || child.status === null) {
    throw new JarvisChatPolicyError(503, "check_unavailable", "The local file check could not finish. You can retry it.");
  }
  return { exitCode: child.status, output: (child.stdout + child.stderr).trim().slice(0, 1200) };
}

function checkSyntax(file: string, bytes: Buffer) {
  const tsFamily = /\.(?:tsx?|jsx)$/i.test(file);
  const language = tsFamily ? path.extname(file).slice(1).toUpperCase() : "JavaScript";
  let args: string[];
  if (tsFamily) {
    const parser = path.join(CODEXFORGE_PROJECT_ROOT, "node_modules", "typescript", "lib", "typescript.js");
    args = ["--input-type=commonjs", "--eval", TYPESCRIPT_SYNTAX_CHECK, parser, language];
  } else {
    args = ["--check"];
    if (/\.mjs$/i.test(file)) args.push("--input-type=module");
    if (/\.cjs$/i.test(file)) args.push("--input-type=commonjs");
    args.push("-");
  }
  const syntax = runParser(args, bytes);
  if (tsFamily && syntax.exitCode === 2) {
    throw new JarvisChatPolicyError(503, "check_unavailable", "The installed TypeScript parser is unavailable. Restore it and retry the check.");
  }
  return { exitCode: syntax.exitCode, output: syntax.exitCode === 0 ? language + " syntax passed." :
    language + " syntax failed.\n" + syntax.output };
}

export function checkSelectedSource(trial: Extract<CodingTrial, { version: 2 }>, bytes: Buffer): NonNullable<CodingTrial["result"]> {
  const checkedAt = new Date().toISOString(), sourceDigest = fileDigest(bytes);
  const { path: file } = trial.selection;
  const expected = fileDigest(replaceSelectedText(trial.before, trial.selection));
  let check = runParser(["--input-type=commonjs", "--eval", REVIEWED_TEXT_CHECK, expected, /\.json$/i.test(file) ? "json" : "text"], bytes);
  if (check.exitCode === 0 && /\.(?:[mc]?js|jsx|tsx?)$/i.test(file)) check = checkSyntax(file, bytes);
  const passed = check.exitCode === 0;
  let output = check.output;
  if (passed) {
    const detail = file + " matches the reviewed UTF-8 file, including the exact text replacement.";
    output = output ? detail + "\n" + output : detail;
  }
  return { checkedAt, sourceDigest, passed, ran: true, exitCode: check.exitCode, output };
}
