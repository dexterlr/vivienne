import "server-only";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const studioPage = "http://127.0.0.1:3379/animation-studio";
const title = /<title>\s*Animation Studio - CodexForge\s*<\/title>/i;
const headLimit = 64 * 1024;

export type StudioAvailability =
  | { state: "missing" | "installed" | "stopped" | "unconfirmed" }
  | { state: "ready"; href: string };

export async function readStudioAvailability(
  checkRunning: boolean,
  launcher = path.join(homedir(), "Documents", "CodexForge", "Animation Studio", "Start Studio.cmd"),
  request = fetch,
): Promise<StudioAvailability> {
  try {
    if (!(await stat(launcher)).isFile()) return { state: "missing" };
  } catch (error) {
    return { state: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unconfirmed" };
  }
  if (!checkRunning) return { state: "installed" };

  try {
    // Read only enough of the known local page to recognize the editor.
    const response = await request(studioPage, {
      cache: "no-store", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(3000),
    });
    if (response.status !== 200 || !/^text\/html\b/i.test(response.headers.get("content-type") ?? "") || !response.body) {
      await response.body?.cancel();
      return { state: "unconfirmed" };
    }
    const reader = response.body.getReader();
    let head = "";
    let remaining = headLimit;
    const decoder = new TextDecoder();
    try {
      while (remaining > 0) {
        const { done, value } = await reader.read();
        if (done) break;
        const bytes = value.subarray(0, remaining);
        remaining -= bytes.length;
        head += decoder.decode(bytes, { stream: true });
        const headEnd = head.search(/<\/head\s*>/i);
        if (title.test(headEnd < 0 ? head : head.slice(0, headEnd))) return { state: "ready", href: studioPage };
        if (headEnd >= 0) break;
      }
    } finally {
      await reader.cancel();
    }
  } catch (error) {
    const cause = (error as Error).cause as NodeJS.ErrnoException | undefined;
    if (cause?.code === "ECONNREFUSED") return { state: "stopped" };
  }
  return { state: "unconfirmed" };
}
