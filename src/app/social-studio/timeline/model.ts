export type Source = {
  projectId?: string;
  clipId: string;
  sha256: string;
  title: string;
  renderId: string;
};

export type Segment = {
  id: string;
  clipId: string;
  sha256: string;
  inMs: number;
  outMs: number;
};

export type Cut = {
  version: 1;
  owner: { clipId: string; sha256: string };
  audio: "source";
  segments: Segment[];
};

export const MAX_SEGMENTS = 32;

const hex = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new Error("Invalid review data.");
  }
  return v as Record<string, unknown>;
};

function exact(v: Record<string, unknown>, keys: string[]) {
  if (
    Object.keys(v).length !== keys.length ||
    keys.some(k => !Object.hasOwn(v, k))
  ) {
    throw new Error("Unsupported review fields.");
  }
}

export function videoUrl(clipId: string) {
  if (!hex(clipId)) throw new Error("Invalid registered clip ID.");
  return "/api/codexforge/social-clips/" + clipId + "/video";
}

export function sourcesFrom(value: unknown): Source[] {
  const data = record(value);
  if (
    data.ok !== true ||
    !Array.isArray(data.clips) ||
    data.clips.length > 256
  ) {
    throw new Error("Saved clips could not be verified.");
  }
  const seen = new Set<string>();
  return data.clips.map(value => {
    const s = record(value);
    if (
      !hex(s.clipId) ||
      !hex(s.sha256) ||
      typeof s.title !== "string" ||
      s.title.length > 240 ||
      typeof s.renderId !== "string" ||
      s.renderId.length > 128 ||
      seen.has(s.clipId)
    ) {
      throw new Error("Invalid saved clip metadata.");
    }
    seen.add(s.clipId);
    return {
      ...(typeof s.projectId === "string" ? { projectId: s.projectId } : {}),
      clipId: s.clipId,
      sha256: s.sha256,
      title: s.title,
      renderId: s.renderId,
    };
  });
}

export function durationMs(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86400) {
    throw new Error("Video duration is unavailable or unsupported.");
  }
  return Math.floor(seconds * 1000);
}

export function storageKey(source: Source) {
  return "vivienne.review-cut.v1:" + source.clipId + ":" + source.sha256;
}

export const ADA_HASHES = new Set<string>();

export function initialCut(source: Source, duration: number): Cut {
  if (ADA_HASHES.has(source.sha256) && duration === 10000) {
    const points = [0, 1500, 3250, 6500, 10000];
    return {
      version: 1,
      owner: { clipId: source.clipId, sha256: source.sha256 },
      audio: "source",
      segments: points.slice(1).map((outMs, i) => ({
        id: "segment-" + i,
        clipId: source.clipId,
        sha256: source.sha256,
        inMs: points[i],
        outMs,
      })),
    };
  }
  return {
    version: 1,
    owner: { clipId: source.clipId, sha256: source.sha256 },
    audio: "source",
    segments: [{
      id: "original",
      clipId: source.clipId,
      sha256: source.sha256,
      inMs: 0,
      outMs: duration,
    }],
  };
}

export function parseCut(
  text: string,
  owner: Source,
  sources: readonly Source[],
): Cut {
  if (text.length > 32768) throw new Error("Saved review is too large.");
  const v = record(JSON.parse(text));
  exact(v, ["version", "owner", "audio", "segments"]);
  const o = record(v.owner);
  exact(o, ["clipId", "sha256"]);
  if (
    v.version !== 1 ||
    v.audio !== "source" ||
    o.clipId !== owner.clipId ||
    o.sha256 !== owner.sha256 ||
    !Array.isArray(v.segments) ||
    !v.segments.length ||
    v.segments.length > MAX_SEGMENTS
  ) {
    throw new Error("Saved review does not match this clip.");
  }

  const ids = new Set<string>();
  const segments = v.segments.map(value => {
    const s = record(value);
    exact(s, ["id", "clipId", "sha256", "inMs", "outMs"]);
    if (
      typeof s.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(s.id) ||
      ids.has(s.id) ||
      !sources.some(c => c.clipId === s.clipId && c.sha256 === s.sha256) ||
      !Number.isSafeInteger(s.inMs) ||
      !Number.isSafeInteger(s.outMs) ||
      (s.inMs as number) < 0 ||
      (s.outMs as number) <= (s.inMs as number) ||
      (s.outMs as number) > 86400000
    ) {
      throw new Error(
        "Saved review contains an invalid or unavailable source range.",
      );
    }
    ids.add(s.id);
    return {
      id: s.id,
      clipId: s.clipId as string,
      sha256: s.sha256 as string,
      inMs: s.inMs as number,
      outMs: s.outMs as number,
    };
  });
  return {
    version: 1,
    owner: { clipId: owner.clipId, sha256: owner.sha256 },
    audio: "source",
    segments,
  };
}

export function checkRanges(
  cut: Cut,
  durations: Readonly<Record<string, number>>,
) {
  for (const s of cut.segments) {
    if (
      !Number.isSafeInteger(durations[s.clipId]) ||
      s.outMs > durations[s.clipId] ||
      !Number.isSafeInteger(s.inMs) ||
      !Number.isSafeInteger(s.outMs) ||
      s.inMs < 0 ||
      s.outMs <= s.inMs
    ) {
      throw new Error("An edit falls outside the verified video duration.");
    }
  }
}

export function trim(
  cut: Cut,
  index: number,
  inMs: number,
  outMs: number,
  durations: Record<string, number>,
): Cut {
  if (!cut.segments[index]) throw new Error("Select a shot.");
  const next = {
    ...cut,
    segments: cut.segments.map((s, i) =>
      i === index ? { ...s, inMs, outMs } : s,
    ),
  };
  checkRanges(next, durations);
  return next;
}

export function split(
  cut: Cut,
  index: number,
  atMs: number,
  id: string,
): Cut {
  const s = cut.segments[index];
  if (
    !s ||
    !Number.isSafeInteger(atMs) ||
    atMs <= s.inMs ||
    atMs >= s.outMs ||
    cut.segments.length >= MAX_SEGMENTS ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(id) ||
    cut.segments.some(s => s.id === id)
  ) {
    throw new Error("Split inside a shot; at most 32 shots are supported.");
  }
  const segments = cut.segments.slice();
  segments.splice(
    index,
    1,
    { ...s, outMs: atMs },
    { ...s, id, inMs: atMs },
  );
  return { ...cut, segments };
}

export function replace(
  cut: Cut,
  index: number,
  source: Source,
  duration: number,
): Cut {
  if (!cut.segments[index]) throw new Error("Select a shot.");
  return {
    ...cut,
    segments: cut.segments.map((s, i) =>
      i === index
        ? {
            ...s,
            clipId: source.clipId,
            sha256: source.sha256,
            inMs: 0,
            outMs: duration,
          }
        : s,
    ),
  };
}

export function totalMs(cut: Cut) {
  return cut.segments.reduce((n, s) => n + s.outMs - s.inMs, 0);
}

export function moveShot(cut: Cut, from: number, to: number): Cut {
  if (![from, to].every(n => Number.isInteger(n) && n >= 0 && n < cut.segments.length)) {
    throw Error("Choose an adjacent shot.");
  }
  const segments = cut.segments.slice();
  const [shot] = segments.splice(from, 1);
  segments.splice(to, 0, shot);
  return {...cut,segments};
}
