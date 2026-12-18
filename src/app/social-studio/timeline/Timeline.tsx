"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { sampleFrames } from "../director/frames";
import {
  ADA_HASHES,
  checkRanges,
  durationMs,
  initialCut,
  moveShot,
  parseCut,
  replace,
  sourcesFrom,
  split,
  storageKey,
  totalMs,
  trim,
  videoUrl,
  type Cut,
  type Segment,
  type Source,
} from "./model";
import s from "./Timeline.module.css";

type Props = {
  clipId: string;
  onSeek: (seconds: number) => void;
  visible?: boolean;
};

type Loaded = {
  owner: Source;
  sources: Source[];
  cut: Cut;
  durations: Record<string, number>;
  raw: string | null;
};

const message = (e: unknown) =>
  e instanceof Error ? e.message : "The review could not be completed.";

function readDuration(id: string, signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    let done = false;

    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      let duration = 0;
      try {
        if (!error) duration = durationMs(video.duration);
      } catch (e) {
        error = new Error(message(e));
      }
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      if (error) reject(error);
      else resolve(duration);
    };

    const abort = () => finish(new Error("Clip loading was cancelled."));
    const timer = setTimeout(
      () => finish(new Error(
        "Video metadata timed out. Retry when the local clip is available.",
      )),
      15000,
    );
    signal.addEventListener("abort", abort, { once: true });
    video.preload = "metadata";
    video.onloadedmetadata = () => finish();
    video.onerror = () =>
      finish(new Error("The registered video could not be read."));
    if (signal.aborted) abort();
    else video.src = videoUrl(id);
  });
}

export default function Timeline(props: Props) {
  return <LoadTimeline key={props.clipId} {...props} />;
}

function LoadTimeline({ clipId, onSeek, visible = true }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    const timeout = setTimeout(() => controller.abort(), 45000);

    (async () => {
      videoUrl(clipId);
      const response = await fetch("/api/codexforge/social-studio", {
        signal: controller.signal,
        cache: "no-store",
        mode: "same-origin",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("Saved clips could not be loaded.");

      const all = sourcesFrom(await response.json());
      const project = all.find(c => c.clipId === clipId)?.projectId;
      const sources = all.filter(c => c.projectId && c.projectId === project);
      const owner = sources.find(c => c.clipId === clipId);
      if (!owner) {
        throw new Error(
          "This clip is absent from the safe Studio library. No source has been substituted.",
        );
      }

      const raw = localStorage.getItem(storageKey(owner));
      const saved = raw === null ? null : parseCut(raw, owner, sources);
      const ids = [
        ...new Set([
          clipId,
          ...(saved?.segments.map(s => s.clipId) ?? []),
        ]),
      ];
      const entries = await Promise.all(
        ids.map(async id => [
          id,
          await readDuration(id, controller.signal),
        ] as const),
      );
      const durations = Object.fromEntries(entries);
      const cut = saved ?? initialCut(owner, durations[clipId]);
      checkRanges(cut, durations);

      if (!controller.signal.aborted) {
        setLoaded({ owner, sources, cut, durations, raw });
      }
    })()
      .catch(e => {
        if (!live) return;
        if (!controller.signal.aborted) setError(message(e));
        else {
          setError(
            "Loading stopped or timed out. Retry to read the saved review.",
          );
        }
      })
      .finally(() => clearTimeout(timeout));

    return () => {
      live = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [clipId, retry]);

  if (error) {
    return (
      <section className={s.timeline}>
        <h2>Review timeline</h2>
        <p role="alert">{error}</p>
        <p>Existing local review data has not been overwritten.</p>
        <button onClick={() => { setError(""); setRetry(n => n + 1); }}>Retry loading</button>
      </section>
    );
  }
  if (!loaded) {
    return <p role="status">Reading the registered clip and local review cut…</p>;
  }
  return (
    <Editor
      key={loaded.owner.clipId + loaded.owner.sha256}
      initial={loaded}
      visible={visible}
      onSeek={onSeek}
    />
  );
}

function Editor({
  initial,
  visible,
  onSeek,
}: {
  initial: Loaded;
  visible: boolean;
  onSeek: Props["onSeek"];
}) {
  const [cut, setCut] = useState(initial.cut);
  const [history, setHistory] = useState<Cut[]>([]);
  const [selected, setSelected] = useState(0);
  const [replacement, setReplacement] = useState(initial.owner.clipId);
  const [durations, setDurations] = useState(initial.durations);
  const [requestedPlay, setPlaying] = useState(false);
  const playing = requestedPlay && visible;
  if (!visible && requestedPlay) setPlaying(false);
  const [playback, setPlayback] = useState<{
    segments: Segment[];
    index: number;
    start: number;
    token: number;
  } | null>(null);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState(
    "Review only. Originals and drafts are unchanged.",
  );
  const [busy, setBusy] = useState(false);

  const baseline = useRef(initial.raw);
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef(0);
  const editAbort = useRef<AbortController | null>(null);
  const segment = cut.segments[selected] ?? cut.segments[0];
  const active = playback?.segments[playback.index] ?? segment;
  const currentSource = initial.sources.find(c => c.clipId === active.clipId)!;
  const key = storageKey(initial.owner);
  const [frames, setFrames] = useState<Record<string,string>>({});
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    async function thumbnails() {
      const ids = new Set(cut.segments.map(shot => shot.clipId));
      const next: Record<string,string> = {};
      for (const id of ids) {
        if (controller.signal.aborted) return;
        const times = Array.from(new Set(cut.segments.filter(shot => shot.clipId === id).map(shot => shot.inMs)));
        try {
          await sampleFrames(id, times, controller.signal, (ms, url) => {next[id+"."+ms] = url;});
        } catch { /* Keep the labelled cuts usable when thumbnails cannot be decoded. */ }
      }
      if (!controller.signal.aborted) setFrames(next);
    }
    void thumbnails();
    return () => controller.abort();
  }, [cut, visible]);

  useEffect(() => () => {
    editAbort.current?.abort();
  }, []);

  useEffect(() => {
    const handler = (event: StorageEvent) => {
      if (event.key === key && event.newValue !== baseline.current) {
        setPlaying(false);
        setError(
          "Another tab changed this review. Download your cut before reloading; saving will not overwrite it.",
        );
      }
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, [key]);

  useEffect(() => {
    if (!playing) {
      video.current?.pause();
      return;
    }
    let frame = 0;
    let cancelled = false;
    const advance = () => {
      if (cancelled) return;
      const v = video.current;
      if (v && !v.seeking) {
        setPosition(Math.round(v.currentTime * 1000));
        if (v.currentTime * 1000 >= active.outMs || v.ended) {
          v.pause();
          if (
            playback &&
            playback.index + 1 < playback.segments.length
          ) {
            const index = playback.index + 1;
            setSelected(index);
            setPlayback({
              ...playback,
              index,
              start: playback.segments[index].inMs,
            });
          } else {
            setPlaying(false);
          }
          return;
        }
      }
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [playing, active, playback]);

  function stop() {
    setPlaying(false);
    video.current?.pause();
  }

  function commit(next: Cut) {
    checkRanges(next, durations);
    stop();
    setPlayback(null);
    setHistory(old => [...old, cut].slice(-40));
    setCut(next);
    setError("");
    setStatus("Unsaved review edits. Save locally or download the cut list.");
  }

  function play() {
    try {
      checkRanges(cut, durations);
      setError("");
      setSelected(0);
      setPlayback({
        segments: cut.segments,
        index: 0,
        start: cut.segments[0].inMs,
        token: ++session.current,
      });
      setPlaying(true);
    } catch (e) {
      setError(message(e));
    }
  }

  async function beginPlayback() {
    if (!playing || !video.current) return;
    const current = video.current;
    try {
      await current.play();
    } catch {
      if (video.current === current) {
        setPlaying(false);
        setError(
          "Playback was blocked. Press Play cut again or check sound permissions.",
        );
      }
    }
  }

  function seek(ms: number) {
    stop();
    setPlayback({
      segments: [segment],
      index: 0,
      start: ms,
      token: ++session.current,
    });
    setPosition(ms);
    if (
      video.current &&
      video.current.readyState > 0 &&
      active.id === segment.id &&
      active.clipId === segment.clipId
    ) {
      video.current.currentTime = ms / 1000;
    }
    if (segment.clipId === initial.owner.clipId) onSeek(ms / 1000);
  }

  async function changeSource() {
    const source = initial.sources.find(c => c.clipId === replacement);
    if (!source) return;
    stop();
    setBusy(true);
    setError("");
    const controller = new AbortController();
    editAbort.current = controller;
    try {
      const duration = await readDuration(source.clipId, controller.signal);
      if (controller.signal.aborted) return;
      const nextDurations = { ...durations, [source.clipId]: duration };
      let next = replace(cut, selected, source, duration);
      const matched = ADA_HASHES.has(source.sha256) && ADA_HASHES.has(segment.sha256) && duration === 10000 && duration === durations[segment.clipId];
      if (matched) next = trim(next, selected, segment.inMs, segment.outMs, nextDurations);
      checkRanges(next, nextDurations);
      setDurations(nextDurations);
      setHistory(old => [...old, cut].slice(-40));
      setCut(next);
      setPlayback(null);
      setStatus(matched ? "Swapped the same time range. The other shots are unchanged." : "Shot replaced. Trim its source range, then save the review.");
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      if (!navigator.locks) {
        throw new Error(
          "Safe local saving is unavailable in this browser. Download the cut list instead.",
        );
      }
      await navigator.locks.request(key, async () => {
        if (localStorage.getItem(key) !== baseline.current) {
          throw new Error(
            "Another tab changed this review. Download your edits before reloading.",
          );
        }
        checkRanges(cut, durations);
        const raw = JSON.stringify(cut);
        parseCut(raw, initial.owner, initial.sources);
        localStorage.setItem(key, raw);
        baseline.current = raw;
      });
      setStatus(
        "Review cut saved in this browser for this exact clip and source hash.",
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function exportVideo() {
    if (busy || playing) return;
    const controller = new AbortController();
    editAbort.current = controller;
    setError("");
    setBusy(true);
    setStatus("Assembling your review on this PC…");
    try {
      checkRanges(cut, durations);
      const result = await fetch("/api/codexforge/social-studio/cut", {
        method:"POST",mode:"same-origin",redirect:"error",cache:"no-store",signal:controller.signal,
        headers:{"Content-Type":"application/json","X-Vivienne-Review":"cut-v1"}, body:JSON.stringify(cut),
      });
      if (!result.ok) throw Error((await result.json()).error?.message ?? "Export failed.");
      const file = await result.blob();
      if (file.type !== "video/mp4" || !file.size) throw Error("Incomplete review file.");
      if (controller.signal.aborted) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = "review-" + initial.owner.sha256.slice(0,8) + ".mp4";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href),60000);
      setStatus("Review MP4 ready. Check your downloads. Source videos and drafts are unchanged.");
    } catch (e) {
      if (!controller.signal.aborted) { setStatus(""); setError(message(e)); }
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  function download() {
    try {
      checkRanges(cut, durations);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(cut, null, 2)], {
          type: "application/json",
        }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download =
        "review-cut-" + initial.owner.clipId.slice(0, 12) + ".json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus("Portable cut list downloaded. This is not an MP4 or an approval.");
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <section
      className={s.timeline}
      aria-label="Nondestructive review timeline"
    >
      <h2>Review timeline</h2>
      <p>
        {initial.owner.title}
      </p>
      <p>
        {ADA_HASHES.has(initial.owner.sha256) &&
        durations[initial.owner.clipId] === 10000
          ? "Verified shot boundaries loaded."
          : "Split the video to choose your shot boundaries."}{" "}
        Source audio is retained. Original videos, approvals and drafts are
        never changed.
      </p>

      <video
        className={s.video}
        ref={video}
        key={
          active.id +
          active.clipId +
          (playback ? playback.token + ":" + playback.index : "selected")
        }
        src={videoUrl(active.clipId)}
        playsInline
        preload="metadata"
        aria-label={"Review source: " + currentSource.title}
        onLoadedMetadata={event => {
          const v = event.currentTarget;
          try {
            if (active.outMs > durationMs(v.duration)) {
              throw new Error(
                "This range exceeds the loaded source. Playback stopped.",
              );
            }
            v.currentTime = (playback?.start ?? active.inMs) / 1000;
            setPosition(Math.round(v.currentTime * 1000));
            if (
              Math.abs(
                v.currentTime * 1000 - (playback?.start ?? active.inMs),
              ) < 1
            ) {
              void beginPlayback();
            }
          } catch (e) {
            stop();
            setError(message(e));
          }
        }}
        onSeeked={() => void beginPlayback()}
        onError={() => {
          stop();
          setError(
            "The registered video is unavailable. No replacement was loaded.",
          );
        }}
      />

      <p>
        {currentSource.title} · source time {(position / 1000).toFixed(3)} s
        {" · "}edit length {(totalMs(cut) / 1000).toFixed(3)} s
      </p>
      <div className={s.actions}>
        <button onClick={play} disabled={busy}>Play cut with sound</button>
        <button onClick={stop}>Pause / stop</button>
      </div>
      <p className={s.note}>
        Browser playback may pause between sources and is not frame-accurate
        mastering. Export uses the exact millisecond cut list.
      </p>

      <fieldset disabled={busy || playing}>
        <legend>Shot edits</legend>
        <ol className={s.shots}>
          {cut.segments.map((shot, i) => (
            <li key={shot.id} style={{flexGrow:shot.outMs - shot.inMs}}>
              <button
                aria-pressed={selected === i}
                title={initial.sources.find(c => c.clipId === shot.clipId)?.title}
                onClick={() => {
                  stop();
                  setPlayback(null);
                  setSelected(i);
                  setPosition(shot.inMs);
                }}
              >
                <span className={s.still}>{frames[shot.clipId+"."+shot.inMs] &&
                  <Image unoptimized width={180} height={320} alt="" src={frames[shot.clipId+"."+shot.inMs]} />}</span>
                <strong>Shot {i + 1} · {shot.clipId === initial.owner.clipId ? "Original" : "Alternate"}</strong>
                <span>{shot.inMs / 1000} – {shot.outMs / 1000} s</span>
              </button>
            </li>
          ))}
        </ol>
        <div className={s.actions}>
          {([-1, 1] as const).map(delta => <button key={delta} type="button"
            disabled={selected+delta < 0 || selected+delta >= cut.segments.length}
            onClick={() => {commit(moveShot(cut, selected, selected+delta)); setSelected(selected+delta);}}>
            Move shot {selected+1} {delta < 0 ? "earlier" : "later"}
          </button>)}
        </div>

        <form
          key={segment.id + segment.inMs + segment.outMs + segment.clipId}
          className={s.actions}
          onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            try {
              commit(trim(
                cut,
                selected,
                Number(data.get("in")),
                Number(data.get("out")),
                durations,
              ));
            } catch (e) {
              setError(message(e));
            }
          }}
        >
          <label>
            In (ms)
            <input
              name="in"
              type="number"
              min={0}
              step={1}
              defaultValue={segment.inMs}
              required
            />
          </label>
          <label>
            Out, exclusive (ms)
            <input
              name="out"
              type="number"
              min={1}
              step={1}
              max={durations[segment.clipId]}
              defaultValue={segment.outMs}
              required
            />
          </label>
          <button type="submit">Apply trim</button>
        </form>

        <label>
          Seek selected shot
          <input
            type="range"
            min={segment.inMs}
            max={segment.outMs - 1}
            step={1}
            value={Math.max(
              segment.inMs,
              Math.min(segment.outMs - 1, position),
            )}
            onChange={e => seek(Number(e.target.value))}
          />
        </label>

        <button onClick={() => {
          try {
            commit(split(cut, selected, position, crypto.randomUUID()));
          } catch (e) {
            setError(message(e));
          }
        }}>
          Split at playhead
        </button>

        <label>
          Replacement registered source
          <select
            value={replacement}
            onChange={e => setReplacement(e.target.value)}
          >
            {initial.sources.map(c => (
              <option key={c.clipId} value={c.clipId}>
                {c.title} · {c.sha256.slice(0, 6)}
              </option>
            ))}
          </select>
        </label>
        <button onClick={() => void changeSource()}>
          Replace selected shot with this source
        </button>
        <p>
          Matching versions keep the selected time range. Other replacements start at full length for trimming.
        </p>

        <div className={s.actions}>
          <button
            disabled={!history.length}
            onClick={() => {
              const prior = history.at(-1);
              if (prior) {
                stop();
                setPlayback(null);
                setCut(prior);
                setHistory(h => h.slice(0, -1));
                setSelected(0);
                setStatus("Undo applied; save to keep this version.");
              }
            }}
          >
            Undo
          </button>
          <button onClick={() => {
            commit(initialCut(
              initial.owner,
              durations[initial.owner.clipId],
            ));
            setSelected(0);
          }}>
            Reset to original
          </button>
          <button onClick={() => void save()}>Save review locally</button>
          <button onClick={download}>Download cut list</button>
          <button onClick={() => void exportVideo()}>Export review MP4</button>
        </div>
      </fieldset>

      {playing && <p role="status">Pause playback to edit shots.</p>}
      {busy && <progress aria-label="Working on this PC" />}
      {error && <p role="alert">{error}</p>}
      <p role="status">{status}</p>
    </section>
  );
}
