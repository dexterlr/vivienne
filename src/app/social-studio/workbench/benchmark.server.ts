import "server-only";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";

export type Benchmark = { serial: number; dual: number; equal: boolean; frames: number; width: number; height: number };

export function parseBenchmark(input: string): Benchmark | null {
  try {
    const r = JSON.parse(input);
    const serial = r.runs.serial.wall_s, dual = r.runs.dual.wall_s;
    const [width, height] = r.resolution;
    const ids = Object.keys(r.tasks);
    if (![serial, dual].every(x => Number.isFinite(x) && x > 0) ||
        ![r.frames,width,height].every(x => Number.isSafeInteger(x) && x > 0) ||
        ids.length !== 2 || !ids.every(id => typeof r.byte_equal[id] === "boolean")) return null;
    return { serial, dual, equal: ids.every(id => r.byte_equal[id]), frames: r.frames, width, height };
  } catch { return null; }
}

// Read only a bounded summary of locally completed runs. Never send paths, prompts or GPU identifiers.
export async function latestBenchmark(): Promise<Benchmark | null> {
  const base = path.join(process.cwd(), ".codexforge", "creative-reviews", "gpu-benchmark");
  try {
    const dirs = (await readdir(base, {withFileTypes:true})).filter(d => d.isDirectory() && /^[0-9a-f]{32}$/.test(d.name));
    let newest = 0, result: Benchmark | null = null;
    for (const folder of dirs.slice(-100)) {
      try {
        const file = path.join(base,folder.name,"report.json");
        const info = await lstat(file);
        if (!info.isFile() || info.size > 256000 || info.mtimeMs <= newest) continue;
        const run = parseBenchmark(await readFile(file, "utf8"));
        if (run) { result = run; newest = info.mtimeMs; }
      } catch { /* Incomplete worker run. */ }
    }
    return result;
  } catch { return null; }
}
