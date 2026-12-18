"use client";

import { useEffect, useRef, useState } from "react";
import { box, defaults, zoneNames, type Zones } from "./analysis";
import { clipPath, InspectionError, scan } from "./scan";
import s from "./Inspection.module.css";

type Props = { clipId: string; onSeek: (seconds: number) => void };
type Report = Awaited<ReturnType<typeof scan>>;
const stamp = (time: number) => time.toFixed(2) + " s";

export default function Inspection(props: Props) {
  return <Inspector key={props.clipId} {...props} />;
}

function Inspector({ clipId, onSeek }: Props) {
  const active = useRef<AbortController | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [result, setResult] = useState<Report>();
  const [notice, setNotice] = useState("");
  const [zones, setZones] = useState(defaults);
  const [scanned, setScanned] = useState(defaults);
  const busy = percent !== null;
  useEffect(() => {
    // A hot module refresh preserves React state even though it aborts the decoder.
    if (active.current?.signal.aborted) {
      active.current = null;
      queueMicrotask(() => {
        if (!active.current) { setPercent(null); setNotice("Inspection interrupted. Start a fresh scan."); }
      });
    }
    return () => active.current?.abort();
  }, []);

  async function inspect() {
    if (active.current || !clipPath(clipId)) return;
    const controller = new AbortController();
    active.current = controller;
    setPercent(0);
    setNotice("");
    try {
      const report = await scan(clipId, zones, controller.signal, setPercent);
      if (controller.signal.aborted) return;
      setResult(report);
      setScanned(zones);
    } catch (error) {
      if (controller.signal.aborted) return;
      setNotice(error instanceof InspectionError ? error.message : "Inspection unavailable. Check local playback and retry.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (!controller.signal.aborted) setPercent(null);
      }
    }
  }

  function cancel() {
    active.current?.abort();
    active.current = null;
    setPercent(null);
    setNotice("Inspection cancelled. No partial results shown.");
  }

  if (!clipPath(clipId)) return <p>Select a saved clip to inspect its frames.</p>;
  const showResults = result && !busy && scanned === zones && !notice;
  return <section className={s.panel} aria-label="Visual inspection">
    <div className={s.row}>
      <h3>Visual inspection</h3>
      {busy ? <button type="button" onClick={cancel}>Cancel inspection</button> :
        <button type="button" onClick={inspect}>{result ? "Inspect again" : "Inspect clip"}</button>}
    </div>
    <p>Local frame checks for flashes, flicker, freezes, cuts and sudden changes. No uploads or automatic approvals.</p>
    <div role="status">
      {busy ? (percent === 0 ? "Opening saved clip…" : `Checking frames · ${percent}%`) :
        notice || (result && (scanned !== zones ? "Areas changed. Inspect again to update findings." :
          `${result.count} samples · ${(1 / result.step).toFixed(1)} per second · ${result.findings.length} review points`))}
    </div>
    {busy && <progress aria-label="Inspection progress" value={percent} max={100} />}
    {showResults && result && <div>
      <strong>Local motion model</strong>
      <p>Frame pairs scored out of {result.count - 1}: hand area {result.checked.Hand}, tool area {result.checked.Tool}.
        {" "}{result.checked.Hand || result.checked.Tool
          ? "The model learns from earlier movement in each shot. Check the starting boxes below."
          : "Pixel checks only. The model needs a longer shot with visible detail in the boxes."}</p>
    </div>}
    {showResults && result && (result.findings.length ?
      <ol className={s.list}>{result.findings.map(f =>
        <li key={f.label + f.time}>
          <button type="button" aria-label={`Seek to ${stamp(f.time)}: ${f.label}`} onClick={() => onSeek(f.time)}>
            {stamp(f.time)}
          </button>
          <div><strong>{f.label}</strong><p>{f.detail}</p></div>
        </li>)}</ol> : <p>No unusual changes detected at this sampling rate. Review the clip before deciding.</p>)}
    {showResults && !!result?.omitted && <p>{result.omitted} more review points omitted. Try shorter sections.</p>}
    {result && !busy && <Regions report={result} zones={zones} change={setZones} showTracks={!!showResults} />}
    <p className={s.note}>Pixel checks use fixed areas. The model follows patterns near the hand and tool boxes,
      not anatomy or object identity. Tracking can drift.
      Movement, cuts and deliberate holds can trigger flags. Sampling can miss short flashes and small defects.
      Not a flash safety test.</p>
  </section>;
}

function Regions({ report, zones, change, showTracks }: {
  report: Report; zones: Zones; change: (zones: Zones) => void; showTracks: boolean;
}) {
  const [index, setIndex] = useState(() => Math.max(0, report.stills.findIndex(s => s.tracks.anomaly)));
  const [name, setName] = useState<keyof Zones>(report.stills[index].tracks.anomaly ?? "Hand");
  const canvas = useRef<HTMLCanvasElement>(null);
  const { image, tracks } = report.stills[index];
  const tracked = name !== "Face" && showTracks ? tracks[name] : undefined;
  const point = zones[name];
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(image, 0, 0);
    ctx.strokeStyle = "#ffea65";
    ctx.strokeRect((point.x - box.x) * image.width, (point.y - box.y) * image.height,
      box.x * 2 * image.width, box.y * 2 * image.height);
    if (tracked) {
      ctx.save();
      ctx.setLineDash([3, 2]);
      ctx.strokeStyle = "#49ffff";
      ctx.strokeRect((tracked.x - box.x) * image.width, (tracked.y - box.y) * image.height,
        box.x * 2 * image.width, box.y * 2 * image.height);
      ctx.restore();
    }
  }, [image, point, tracked]);

  function place(x: number, y: number) {
    change({ ...zones, [name]: { x: Math.max(box.x, Math.min(1 - box.x, x)), y: Math.max(box.y, Math.min(1 - box.y, y)) } });
  }

  return <details>
    <summary>Review tracking and adjust face, hand and tool areas</summary>
    <p>Choose a frame and area. Tap the image or use the sliders to move the yellow box.
      This is the start position for each shot. A dashed blue box shows the tracked patch when available.
      Select Inspect again after adjusting.</p>
    <div className={s.editor}>
      <canvas ref={canvas} width={image.width} height={image.height} aria-label={name + " sample area"}
        style={{ width: Math.min(320, 300 * image.width / image.height) }}
        onPointerDown={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          place((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
        }} />
      <div className={s.inputs}>
        <label>Reference frame<select value={index} onChange={e => {
          const next = Number(e.target.value);
          setIndex(next);
          const alert = report.stills[next].tracks.anomaly;
          if (showTracks && alert) setName(alert);
        }}>
          {report.stills.map(({ time, tracks }, i) => <option key={i} value={i}>
            {stamp(time)}{showTracks && tracks.anomaly ? " · " + tracks.anomaly + " flag" : ""}
          </option>)}
        </select></label>
        <label>Area<select value={name} onChange={e => setName(e.target.value as keyof Zones)}>
          {zoneNames.map(n => <option key={n}>{n}</option>)}
        </select></label>
        {(["x", "y"] as const).map(axis => <label key={axis}>
          {axis === "x" ? "Horizontal" : "Vertical"} · {Math.round(point[axis] * 100)}%
          <input type="range" min={box[axis] * 100} max={100 - box[axis] * 100}
            value={Math.round(point[axis] * 100)} onChange={e => axis === "x" ?
              place(e.target.valueAsNumber / 100, point.y) : place(point.x, e.target.valueAsNumber / 100)} />
        </label>)}
        <button type="button" onClick={() => change(defaults)}>Reset areas</button>
      </div>
    </div>
  </details>;
}
