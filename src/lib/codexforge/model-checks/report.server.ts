import "server-only";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { models, validObservation, version, type Observation } from "./samples";

export function reportDirectory() {
  const parent = process.env.LOCALAPPDATA;
  if (!parent || !path.isAbsolute(parent)) throw new Error("Local report folder unavailable.");
  return path.join(parent, "Vivienne", "model-checks");
}

function validBatch(rows: unknown): rows is Observation[] {
  return Array.isArray(rows) && rows.length > 0 && rows.length <= models.length &&
    rows.every(validObservation) && rows[0].model === models[0] && rows.every((row, i) =>
      row.batch === rows[0].batch && (!i || models.indexOf(row.model) > models.indexOf(rows[i - 1].model)));
}

export async function readReport(directory = reportDirectory()): Promise<Observation[]> {
  let raw: string;
  try {
    raw = await readFile(path.join(directory, version + ".json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const rows: unknown = JSON.parse(raw);
  if (!validBatch(rows)) {
    throw new Error("Invalid comparison report.");
  }
  return rows;
}

export async function saveReport(rows: Observation[], directory = reportDirectory()) {
  if (!validBatch(rows)) throw new Error("Invalid comparison.");
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, randomUUID() + ".tmp");
  const file = await open(temporary, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(rows));
    await file.sync();
  } finally { await file.close(); }
  await rename(temporary, path.join(directory, version + ".json"));
}
