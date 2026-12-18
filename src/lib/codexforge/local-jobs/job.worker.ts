import { analyse, readSource, type JobInput, type Reply } from "./analysis";

async function renderChart(values: number[]) {
  if (typeof OffscreenCanvas === "undefined") throw Error("This browser can’t render charts in a worker.");
  const canvas = new OffscreenCanvas(1200, 630);
  const c = canvas.getContext("2d");
  if (!c) throw Error("Chart drawing isn’t available in this browser.");
  c.fillStyle = "#19191e";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = "#f3f2ef";
  c.font = "bold 34px sans-serif";
  c.fillText("Values in input order", 40, 60);
  const scale = Math.max(...values.map(Math.abs)) || 1;
  const normal = values.map(v => v / scale);
  const high = Math.max(0, ...normal), low = Math.min(0, ...normal);
  const y = (n: number) => 530 - (n - low) / (high - low || 1) * 420;
  const zero = y(0);
  const step = 1010 / values.length;
  c.textAlign = "right";
  c.font = "22px sans-serif";
  for (const n of new Set([low, high, 0])) {
    if (n && Math.abs(y(n) - zero) < 26) continue;
    c.fillText(String(Number((n * scale).toPrecision(4))), 135, y(n) + 7, 120);
  }
  c.fillRect(150, zero - 1, 1010, 2);
  c.textAlign = "center";
  values.forEach((value, i) => {
    const x = 150 + step * (i + 0.5);
    const width = Math.min(step * 0.74, 125);
    c.fillStyle = value < 0 ? "#eee0bc" : "#b7a1ff";
    c.fillRect(x - width / 2, zero, width, y(normal[i]) - zero);
    if (i % Math.ceil(values.length / 16) === 0) {
      c.fillStyle = "#f3f2ef";
      c.fillText(String(i + 1), x, 576);
    }
  });
  return canvas.convertToBlob({ type: "image/png" });
}

// One request per dedicated worker. No code, URLs or commands are read from the input.
self.onmessage = async ({ data }: MessageEvent<JobInput>) => {
  let reply: Reply;
  try {
    const { text, summary, values } = analyse(data.kind, await readSource(data.source), data.search);
    reply = { result: { text, summary, image: values ? await renderChart(values) : undefined } };
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : "Could not process this input." };
  }
  self.postMessage(reply);
};
