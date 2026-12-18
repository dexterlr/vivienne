import type { JobInput } from "./analysis";

export type Gpu = { percent: number | null; usedMiB: number | null; totalMiB: number | null };
export type Snapshot = {
  sampledAt: number;
  cpuPercent: number | null;
  freeBytes: number | null;
  totalBytes: number | null;
  gpus: Gpu[];
  creativeLocked: boolean | null;
  aiRunLocked: boolean | null;
};

const percent = (v: unknown) => v === null || (typeof v === "number" && v >= 0 && v <= 100);
const amount = (v: number | null) => v === null || (Number.isSafeInteger(v) && v >= 0);
const memory = (used: number | null, total: number | null) =>
  amount(used) && amount(total) && total !== 0 && (used === null || total === null || used <= total);
const signal = (v: unknown) => v === null || typeof v === "boolean";

export function readSnapshot(value: unknown, now = Date.now()): Snapshot | null {
  if (!value || typeof value !== "object") return null;
  const s = value as Snapshot;
  if (!Number.isSafeInteger(s.sampledAt) || now - s.sampledAt > 15000 || s.sampledAt > now + 1000 ||
    !percent(s.cpuPercent) || !memory(s.freeBytes, s.totalBytes) ||
    !signal(s.creativeLocked) || !signal(s.aiRunLocked) || !Array.isArray(s.gpus) || s.gpus.length > 16 ||
    !s.gpus.every(g => g && percent(g.percent) && memory(g.usedMiB, g.totalMiB))) return null;
  return s;
}

export function heavy({ kind, source }: JobInput) {
  if (kind === "chart" || kind === "research" || kind === "csv") return true;
  return (typeof source === "string" ? new TextEncoder().encode(source).length : source.size) >= 128 * 1024;
}

export function pressure(s: Snapshot | null): string | null {
  if (!s) return "PC readings unavailable";
  if (s.creativeLocked) return "Creative renderer reserved";
  if (s.aiRunLocked) return "AI run lock detected";
  if (s.cpuPercent !== null && s.cpuPercent >= 85) return "High CPU use";
  if (s.freeBytes !== null && s.freeBytes < Math.max(2 * 1024 ** 3, (s.totalBytes ?? 0) * 0.1)) return "Low available memory";
  for (const gpu of s.gpus) {
    if (gpu.percent !== null && gpu.percent >= 90) return "High GPU use";
    if (gpu.usedMiB !== null && gpu.totalMiB && gpu.usedMiB / gpu.totalMiB >= 0.9) return "High GPU memory use";
  }
  if (s.cpuPercent === null || s.freeBytes === null || s.totalBytes === null) return "CPU or memory unavailable";
  return null;
}

export async function requestResources(signal: AbortSignal) {
  const reply = await fetch("/api/codexforge/local-jobs/resources", {
    mode: "same-origin", cache: "no-store", credentials: "omit", redirect: "error", signal,
  });
  if (!reply.ok) return null;
  return readSnapshot(await reply.json());
}
