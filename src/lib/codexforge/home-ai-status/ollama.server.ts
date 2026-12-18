import "server-only";
import { PRIVATE_ALPHA_OLLAMA_ORIGIN, PRIVATE_ALPHA_OLLAMA_TAGS_PATH } from "../private-alpha/private-alpha-ollama.server";
import type { LocalStatus } from "./types";

const maxBytes = 512 * 1024;
type Inventory = { state: "ok"; models: Map<string, string> } | { state: "refused" | "unknown" };
const other = "Other local models";

// Local aliases can contain operator or project names. Only public family labels leave this module.
const families: [RegExp, string][] = [
  [/^deepseek(?:$|[-_.0-9])/, "DeepSeek"], [/^qwen(?:$|[-_.0-9])/, "Qwen"],
  [/^gpt[-_]?oss(?:$|[-_.0-9])/, "GPT OSS"], [/^(?:code)?llama(?:$|[-_.0-9])/, "Llama"],
  [/^(?:mistral|mixtral)(?:$|[-_.0-9])/, "Mistral"], [/^gemma(?:$|[-_.0-9])/, "Gemma"],
  [/^phi(?:$|[-_.0-9])/, "Phi"], [/^nomic(?:$|[-_.0-9])/, "Nomic"],
  [/^granite(?:$|[-_.0-9])/, "Granite"], [/^glm(?:$|[-_.0-9])/, "GLM"],
];
function family(name: string, architecture: unknown) {
  const base = name.split("/").at(-1)?.split(":")[0] ?? "";
  return families.find(([pattern]) => pattern.test(base))?.[1] ??
    (typeof architecture === "string" ? families.find(([pattern]) => pattern.test(architecture.toLowerCase()))?.[1] : null) ??
    other;
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    void response.body?.cancel().catch(() => {});
    throw Error("No inventory");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "", size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return JSON.parse(body + decoder.decode());
      size += part.value.byteLength;
      if (size > maxBytes) throw Error("Inventory too large");
      body += decoder.decode(part.value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}

async function inventory(fetcher: typeof fetch, path: string, signal: AbortSignal): Promise<Inventory> {
  try {
    const response = await fetcher(PRIVATE_ALPHA_OLLAMA_ORIGIN + path, {
      method: "GET", signal, redirect: "error", credentials: "omit", cache: "no-store", headers: { Accept: "application/json" },
    });
    const data = await boundedJson(response);
    if (!data || typeof data !== "object" || !("models" in data) || !Array.isArray(data.models) || data.models.length > 4096) return { state: "unknown" };
    const result = new Map<string, string>();
    for (const model of data.models) {
      if (!model || typeof model !== "object") return { state: "unknown" };
      const name = model.name ?? model.model;
      if (typeof name !== "string" || !name.trim() || name.length > 512) return { state: "unknown" };
      const tag = name.toLowerCase();
      // Ollama may list cloud-backed tags alongside downloaded weights.
      if (model.remote_host || model.remote_model || /(?:^|[-:])cloud(?:$|[-:])/.test(tag)) continue;
      const label = family(tag, model.details?.family);
      result.set(tag, label);
    }
    return { state: "ok", models: result };
  } catch (error) {
    const code = (error as { cause?: { code?: string } } | null)?.cause?.code;
    return { state: code === "ECONNREFUSED" ? "refused" : "unknown" };
  }
}

export async function readOllamaStatus(fetcher: typeof fetch, timeoutMs = 900): Promise<LocalStatus[]> {
  const signal = AbortSignal.timeout(timeoutMs);
  const [tags, ps] = await Promise.all([
    inventory(fetcher, PRIVATE_ALPHA_OLLAMA_TAGS_PATH, signal), inventory(fetcher, "/api/ps", signal),
  ]);
  if (tags.state !== "ok" && ps.state !== "ok") {
    const offline = tags.state === "refused" && ps.state === "refused";
    return [{ name: "Ollama", status: offline ? "offline" : "unknown",
      detail: offline ? "The local service refused the connection." : "Couldn’t confirm the local service status." }];
  }
  const installed = tags.state === "ok" ? tags.models : null;
  const running = ps.state === "ok" ? ps.models : null;
  const local: LocalStatus[] = [{ name: "Ollama", status: "connected",
    detail: !installed ? "Connected. Installed models could not be checked." : !running ? "Connected. Loaded models could not be checked."
      : !installed.size && !running.size ? "Connected. No local models reported."
      : !running.size ? "Connected. No models currently loaded." : "Connected. Models are loaded on this device." }];
  const groups = new Map<string, { installed: number; loaded: number }>();
  for (const tag of new Set([...(installed?.keys() ?? []), ...(running?.keys() ?? [])])) {
    const label = installed?.get(tag);
    const name = label && label !== other ? label : running?.get(tag) ?? other;
    const group = groups.get(name) ?? { installed: 0, loaded: 0 };
    if (installed?.has(tag)) group.installed++;
    if (running?.has(tag)) group.loaded++;
    groups.set(name, group);
  }
  for (const name of [...groups.keys()].sort()) {
    const group = groups.get(name)!;
    const counts = [installed ? group.installed + " installed" : "Installed count unknown",
      running ? group.loaded + " loaded" : "Loaded count unknown"];
    local.push({ name, status: group.loaded ? "running" : "installed", detail: counts.join(" · ") });
  }
  return local;
}
