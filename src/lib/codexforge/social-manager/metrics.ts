export const METRIC_NAMES = ["views", "impressions", "reach", "likes", "comments", "shares", "saves", "clicks"] as const;
export type MetricName = (typeof METRIC_NAMES)[number];
export type MetricSource = "manual" | "provider";
export type MetricValues = Partial<Record<MetricName, number>>;
export type MetricSnapshot = { source: MetricSource; observedAt: string; recordedAt: string; values: MetricValues };
export type MetricObservation = { value: number; source: MetricSource; observedAt: string; recordedAt: string };
export type MetricProjection = Partial<Record<MetricName, MetricObservation>>;
/** Snapshots must belong to this published post. An account summary is not a post measurement. */
export type MetricPost = { id: string; platform: string; accountId: string; kind: "original" | "repost"; publishedAt: string; snapshots: readonly MetricSnapshot[] };
type Evidence = MetricObservation & { postId: string; ageHours: number };
export type MetricSuggestion = { title: string; reason: string; platform: string; accountId: string; kind: MetricPost["kind"];
  metric: MetricName; source: MetricSource; ageWindowHours: number; cohortSize: number; postIds: string[]; evidence: Evidence[] };

const bad = (): never => { throw new RangeError("invalid_metrics"); };
function instant(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value)) return bad();
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : bad();
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}
function field(object: object, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(object, key);
  return d?.enumerable && "value" in d ? d.value : bad();
}
function counts(input: unknown): MetricValues {
  if (!plain(input)) return bad();
  const keys = Reflect.ownKeys(input);
  if (!keys.length || keys.length > METRIC_NAMES.length) return bad();
  const out: MetricValues = {};
  for (const key of keys) {
    if (typeof key !== "string" || !METRIC_NAMES.some(name => name === key)) return bad();
    const n = field(input,key);
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || Object.is(n,-0) || n > 1_000_000_000_000) return bad();
    out[key as MetricName] = n;
  }
  return out;
}

/** The browser cannot provide source, account, a receipt, or recordedAt. */
export function parseMetricInput(raw: unknown, publishedAt: string, now: string): Pick<MetricSnapshot,"observedAt"|"values"> {
  if (!plain(raw) || Reflect.ownKeys(raw).length !== 2) return bad();
  const observedAt = field(raw,"observedAt");
  if (typeof observedAt !== "string") return bad();
  const time = instant(observedAt);
  if (time < instant(publishedAt) || time > instant(now)) return bad();
  return { observedAt, values: counts(field(raw,"values")) };
}

const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
function freshness(a: MetricObservation, b: MetricObservation) {
  return order(a.observedAt,b.observedAt) || Number(a.source === "provider") - Number(b.source === "provider") || order(a.recordedAt,b.recordedAt);
}

/** Cumulative values are observations, not increments. Newer corrections may be lower.
 * Prefer provider only for the same observation instant. Irreconcilable ties stay unknown. */
export function projectMetrics(snapshots: readonly MetricSnapshot[]): MetricProjection {
  const latest: MetricProjection = {}, conflicts = new Set<MetricName>();
  for (const s of snapshots) {
    if ((s.source !== "manual" && s.source !== "provider") || instant(s.recordedAt) < instant(s.observedAt)) return bad();
    const values = counts(s.values);
    for (const metric of METRIC_NAMES) {
      const value = values[metric];
      if (value === undefined) continue;
      const row = { source:s.source, observedAt:s.observedAt, recordedAt:s.recordedAt, value };
      const prior = latest[metric], cmp = prior ? freshness(row,prior) : 1;
      if (cmp > 0) { latest[metric] = row; conflicts.delete(metric); }
      else if (cmp === 0 && value !== prior!.value) conflicts.add(metric);
    }
  }
  for (const metric of conflicts) delete latest[metric];
  return latest;
}

const hour = 3_600_000;
// Prefer the most mature supported common window. Each pair bounds hours either side.
const windows = [[672,24], [168,8], [72,4], [24,2]] as const;
const sources = ["provider", "manual"] as const;
const priority: MetricName[] = ["views", "impressions", "reach", "saves", "shares", "clicks", "comments", "likes"];

function compareCohort(posts: MetricPost[]): MetricSuggestion | null {
  const { platform, accountId, kind } = posts[0];
  for (const [target,tolerance] of windows) for (const source of sources) {
    const measured = posts.map(p => {
      const published = instant(p.publishedAt);
      const subset = p.snapshots.filter(s => s.source === source && Math.abs((instant(s.observedAt)-published) / hour - target) <= tolerance);
      return { id:p.id, published, latest:projectMetrics(subset) };
    });
    for (const metric of priority) {
      const rows: Evidence[] = measured.flatMap(p => {
        const m = p.latest[metric];
        return m ? [{ ...m, postId:p.id, ageHours:Math.round((instant(m.observedAt)-p.published) / hour * 100) / 100 }] : [];
      }).sort((a,b) => a.value-b.value || order(a.postId,b.postId));
      if (rows.length < 3) continue;
      const low = rows[0], middle = rows[Math.floor((rows.length-1)/2)], high = rows[rows.length-1];
      // A descriptive prompt for review, not a significance test. Suppress tiny differences.
      const minimumGap = ["views","reach","impressions"].includes(metric) ? 20 : 5;
      if (high.value-middle.value < Math.max(minimumGap,middle.value*0.25)) continue;
      const evidence = [high,middle,low];
      return { platform, accountId, kind, source, metric, ageWindowHours:target, cohortSize:rows.length,
        title:`Review the difference in ${metric} before changing the next ${kind} post.`,
        reason:`Among ${rows.length} ${kind} posts on the same account and platform observed at ${target} ± ${tolerance} hours, the highest ${source} count was ${high.value} ${metric}; the middle-ranked count was ${middle.value}. These are cumulative counts, not rates or evidence of what caused the difference.`,
        postIds:evidence.map(e => e.postId), evidence };
    }
  }
  return null;
}

export function suggestFromResults(posts: readonly MetricPost[]): MetricSuggestion[] {
  const ids = new Set<string>(), duplicates = new Set<string>(), groups = new Map<string,MetricPost[]>();
  for (const p of posts) { if (ids.has(p.id)) duplicates.add(p.id); ids.add(p.id); }
  for (const p of posts) {
    if (!p.id.trim() || duplicates.has(p.id) || !p.platform.trim() || p.platform === "unspecified" || p.platform === "other" ||
        !p.accountId.trim() || (p.kind !== "original" && p.kind !== "repost") || !p.snapshots.length) continue;
    const key = JSON.stringify([p.platform,p.accountId,p.kind]);
    const cohort = groups.get(key) ?? []; cohort.push(p); groups.set(key,cohort);
  }
  const result: MetricSuggestion[] = [];
  for (const key of [...groups.keys()].sort(order)) {
    const cohort = groups.get(key)!;
    if (cohort.length < 3) continue;
    const suggestion = compareCohort(cohort);
    if (suggestion) result.push(suggestion);
    if (result.length === 8) break;
  }
  return result;
}
