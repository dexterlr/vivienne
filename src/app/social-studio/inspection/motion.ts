import type { Point, Zones } from "./analysis";

type Pair = { x: number[]; y: number };
type Sample = { luma: Uint8Array; time: number };
const names = ["Hand", "Tool"] as const;
type Region = typeof names[number];
const windowSize = 64;
const minPairs = 12;
export const box = { x: .13, y: .1 };

// Online ridge regression: predict the worst quadrant's motion-compensated error
// from scene motion, the surrounding ring, translation and prior patch texture.
// The newest transition and the preceding one (shared frame) never enter this fit.
export function predict(train: Pair[], x: number[]) {
  const n = x.length;
  const matrix = Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(n + 1);
    if (i !== 0) row[i] = 1; // ridge penalty, except for the intercept
    for (const pair of train) {
      for (let j = 0; j < n; j++) row[j] += pair.x[i] * pair.x[j];
      row[n] += pair.x[i] * pair.y;
    }
    return row;
  });
  // Solve the positive-definite normal equations (5 predictors).
  for (let i = 0; i < n; i++) {
    const pivot = matrix[i][i];
    for (let j = i; j <= n; j++) matrix[i][j] /= pivot;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const factor = matrix[k][i];
      for (let j = i; j <= n; j++) matrix[k][j] -= factor * matrix[i][j];
    }
  }
  const estimate = (v: number[]) => Math.max(0, v.reduce((sum, value, i) => sum + value * matrix[i][n], 0));
  const errors = train.map(row => Math.abs(row.y - estimate(row.x))).sort((a, b) => a - b);
  const typical = errors[Math.floor(errors.length / 2)];
  return { expected: estimate(x), margin: Math.max(7, 6 * typical) };
}

function observe(before: Uint8Array, after: Uint8Array, w: number, h: number, point: Point, scene: number) {
  const rx = Math.floor(w * box.x), ry = Math.floor(h * box.y);
  if (Math.min(rx, ry) < 4) return;
  const cx = Math.round(point.x * w), cy = Math.round(point.y * h);
  const inside = (x: number, y: number) => x >= rx && x <= w - rx && y >= ry && y <= h - ry;
  if (!inside(cx, cy)) return;
  let sum = 0, squares = 0, count = 0;
  for (let y = -ry; y < ry; y += 2) for (let x = -rx; x < rx; x += 2) {
    const v = before[(cy + y) * w + cx + x];
    sum += v;
    squares += v * v;
    count++;
  }
  const texture = Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2));
  if (texture < 5) return; // Flat pixels cannot anchor a track.
  let best = Infinity, u = 0, v = 0;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    if (!inside(cx + dx, cy + dy)) continue;
    let cost = .25 * (Math.abs(dx) + Math.abs(dy));
    for (let y = -ry; y < ry; y += 2) for (let x = -rx; x < rx; x += 2) {
      const i = (cy + y) * w + cx + x;
      cost += Math.abs(before[i] - after[i + dy * w + dx]) / count;
    }
    if (cost < best) { best = cost; u = dx; v = dy; }
  }
  const delta = [0, 0, 0, 0, 0], sizes = [0, 0, 0, 0, 0];
  for (let y = -ry - 4; y < ry + 4; y++) for (let x = -rx - 4; x < rx + 4; x++) {
    const px = cx + x, py = cy + y;
    if (px < 0 || px >= w || py < 0 || py >= h ||
      px + u < 0 || px + u >= w || py + v < 0 || py + v >= h) continue;
    const ring = x < -rx || x >= rx || y < -ry || y >= ry;
    const part = ring ? 4 : Number(x >= 0) + 2 * Number(y >= 0);
    const i = py * w + px;
    delta[part] += Math.abs(before[i] - after[i + v * w + u]);
    sizes[part]++;
  }
  const means = delta.map((value, i) => value / Math.max(1, sizes[i]));
  const pair = {
    x: [1, scene / 10, means[4] / 10, Math.hypot(u, v) / 3, texture / 32],
    y: Math.max(...means.slice(0, 4)),
  };
  return { pair, point: { x: (cx + u) / w, y: (cy + v) / h }, lost: best > Math.max(18, texture * .8) };
}

export function motionReview(w: number, h: number, zones: Zones) {
  const history: Record<Region, Pair[]> = { Hand: [], Tool: [] };
  const checked = { Hand: 0, Tool: 0 };
  const positions = { Hand: zones.Hand, Tool: zones.Tool };
  const tracks: Partial<Record<Region, Point>> = {};
  function reset(name: Region) {
    history[name] = [];
    positions[name] = zones[name];
    delete tracks[name];
  }
  function step(before: Sample, after: Sample, scene: number, boundary: boolean,
    alert: (name: Region, observed: number, expected: number) => void) {
    for (const name of names) {
      if (boundary) { reset(name); continue; }
      const patch = observe(before.luma, after.luma, w, h, positions[name], scene);
      if (!patch) { reset(name); continue; }
      const pairs = history[name];
      if (pairs.length > minPairs) {
        const fit = predict(pairs.slice(0, -1), patch.pair.x);
        checked[name]++;
        if (patch.pair.y > fit.expected + fit.margin && patch.pair.y > scene * 2) {
          alert(name, patch.pair.y, fit.expected);
        }
      }
      if (patch.lost) { reset(name); continue; }
      positions[name] = patch.point;
      tracks[name] = patch.point;
      pairs.push(patch.pair);
      if (pairs.length > windowSize + 1) pairs.shift();
    }
  }
  return { step, checked, tracks };
}
