export const maxBytes = 1024 * 1024;
export const jobs = {
  research: "Research text",
  csv: "Summarise CSV",
  document: "Clean a document",
  calculate: "Calculate statistics",
  chart: "Render a chart",
};
export type Kind = keyof typeof jobs;
export type JobInput = { kind: Kind; source: File | string; search: string };
export type Output = { summary: string; text: string; image?: Blob };
export type Reply = { result: Output } | { error: string };

export async function readSource(source: JobInput["source"]) {
  const limit = "Choose up to 1 MiB of UTF-8 text.";
  let text: string;
  if (typeof source === "string") {
    if (source.length > maxBytes || new TextEncoder().encode(source).length > maxBytes) throw Error(limit);
    text = source;
  } else {
    if (source.size > maxBytes) throw Error(limit);
    if (!/\.(?:md|txt|csv)$/i.test(source.name)) throw Error("Choose a .txt, .md or .csv file.");
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(await source.arrayBuffer());
    } catch {
      throw Error("Could not read this file. Choose a UTF-8 text file again.");
    }
  }
  if (text.includes("\0") || !text.trim()) throw Error("Choose non-empty text, not binary data.");
  return text;
}

function research(text: string, search: string) {
  const frequencies = new Map<string, number>();
  let words = 0;
  for (const [word] of text.toLowerCase().matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu)) {
    frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
    words++;
  }
  const top = [...frequencies].sort((a,b) => b[1] - a[1]).slice(0, 10)
    .map(([word, count]) => word.slice(0, 80) + (word.length > 80 ? "…" : "") + ": " + count);
  const query = search.trim().toLowerCase();
  const snippets: string[] = [];
  let matched = 0;
  const lines = text.split("\n");
  if (query) {
    lines.forEach((line, i) => {
      const at = line.toLowerCase().indexOf(query);
      if (at < 0) return;
      matched++;
      if (matched <= 10) {
        const start = Math.max(0, at - 45);
        snippets.push((i + 1) + ": " + (start ? "…" : "") + line.slice(start, start + 220)
          + (line.length > start + 220 ? "…" : ""));
      }
    });
  }
  return {
    summary: words + " words · " + frequencies.size + " distinct",
    text: [
      "Most frequent words", ...top,
      ...(query ? ["", "Search: " + search.trim(), "Matching lines: " + matched, ...snippets] : []),
    ].join("\n"),
  };
}

function decimal(raw: string) {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || (n === 0 && /[1-9]/.test(raw.split(/e/i)[0]))) {
    throw Error("A number is outside the supported range.");
  }
  return n;
}

const show = (value: number) => String(Number(value.toPrecision(12)));

function stats(numbers: number[]) {
  const sorted = [...numbers].sort((a, b) => a - b);
  let sum = 0, correction = 0;
  for (const n of numbers) {
    const next = sum + n;
    correction += Math.abs(sum) >= Math.abs(n) ? (sum - next) + n : (n - next) + sum;
    sum = next;
  }
  sum += correction;
  if (!Number.isFinite(sum)) throw Error("Total outside the supported range.");
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : sorted[mid - 1] / 2 + sorted[mid] / 2;
  return ["Sum: " + show(sum), "Mean: " + show(sum / numbers.length), "Median: " + show(median),
    "Min: " + show(sorted[0]), "Max: " + show(sorted[sorted.length - 1])];
}

// Scan once; a physical newline inside quotes is part of the field, not a new record.
function csvReport(text: string) {
  const columns: { label: string; missing: number; other: number; numbers: number[] }[] = [];
  let row: string[] = [], field = "", quoted = false, closed = false, rows = 0;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? "\n";
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
      continue;
    }
    if (ch !== "," && ch !== "\n") {
      if (closed || (ch === '"' && field)) throw Error("Check the CSV quotes near record " + (rows + 1) + ".");
      if (ch === '"') quoted = true;
      else field += ch;
      continue;
    }
    if (ch === "\n" && !row.length && !field && !closed) continue;
    row.push(field.trim());
    if (row.length > 64) throw Error("Choose a CSV with up to 64 columns.");
    field = "";
    closed = false;
    if (ch === ",") continue;
    if (!columns.length) {
      for (const label of row) columns.push({ label, numbers: [], missing: 0, other: 0 });
    } else {
      if (columns.length !== row.length) throw Error("CSV record " + (rows + 1) + " has a different number of columns.");
      row.forEach((cell, j) => {
        const column = columns[j];
        if (!cell) { column.missing++; return; }
        const value = decimal(cell);
        if (value === null) column.other++;
        else column.numbers.push(value);
      });
    }
    row = [];
    if (++rows > 50001) throw Error("Choose a CSV with up to 50,000 data rows.");
  }
  if (quoted || rows < 2) throw Error("Use a CSV header, at least one data row and matching quotes.");
  return {
    summary: (rows - 1) + " rows · " + columns.length + " columns",
    text: columns.map(({ label, numbers, missing, other }, i) => {
      const counts = numbers.length + (numbers.length === 1 ? " number" : " numbers")
        + ", " + missing + " missing, " + other + " text";
      return (i + 1) + ". " + (label || "Untitled") + ": " + counts
        + (numbers.length ? "\n" + stats(numbers).join(" · ") : "");
    }).join("\n\n"),
  };
}

export function analyse(kind: Kind, source: string, search = ""): Output & { values?: number[] } {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  switch (kind) {
    case "research": return research(text, search);
    case "csv": return csvReport(text);
    case "document": {
      const cleaned = text.split("\n").map(line => line.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n");
      return { summary: (text.length - cleaned.length) + " extra spaces or line breaks removed", text: cleaned };
    }
    case "chart":
    case "calculate": {
      const parts = text.trim().split(/[,\n]/);
      if (kind === "chart" && parts.length > 60) throw Error("Use at most 60 numbers for a chart.");
      if (parts.length > 100000) throw Error("Use up to 100,000 numbers.");
      const values = parts.map((part, index) => {
        const n = decimal(part.trim());
        if (n === null) throw Error("Check value " + (index + 1) + ". Enter only numbers separated by commas or new lines.");
        return n;
      });
      const summary = values.length + (values.length === 1 ? " value" : " values");
      return kind === "chart"
        ? { summary, text: values.map((v,i) => (i + 1) + ": " + v).join("\n"), values }
        : { summary, text: stats(values).join("\n") };
    }
    default: throw Error("Choose a supported local job.");
  }
}
