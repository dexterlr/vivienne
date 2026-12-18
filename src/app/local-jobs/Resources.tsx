import { pressure } from "@/lib/codexforge/local-jobs/resources";
import type { QueueView } from "@/lib/codexforge/local-jobs/queue";
import s from "./jobs.module.css";

const percent = (value?: number | null) => value == null ? "Unavailable" : value + "%";
const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1) + " GiB";
const lock = (value?: boolean | null) => value == null ? "Unknown" : value ? "Reserved" : "No lock";

export default function Resources({ view, onRefresh }: { view: QueueView; onRefresh: () => void }) {
  const { snapshot: pc, checking } = view;
  const reason = pressure(pc);
  return <section className={s.card} aria-labelledby="pc-resources">
    <div className={s.row}>
      <h2 id="pc-resources">PC resources</h2>
      <button type="button" disabled={checking} onClick={onRefresh}>Check now</button>
    </div>
    <div>
      <strong className={s.eyebrow}>{checking ? "Checking this PC…" : reason ?? "No pressure detected"}</strong>
      <p>{pc && <>Sampled {new Date(pc.sampledAt).toLocaleTimeString()} · </>}Checks every 10 seconds.</p>
    </div>
    <dl className={s.sensors}>
      <div><dt>CPU in use</dt><dd>{percent(pc?.cpuPercent)}</dd></div>
      <div><dt>Memory available</dt><dd>{pc?.freeBytes != null && pc.totalBytes
        ? gib(pc.freeBytes) + " of " + gib(pc.totalBytes) : "Unavailable"}</dd></div>
      {pc?.gpus.length ? pc.gpus.map((gpu, i) => <div key={i}>
        <dt>GPU {i + 1} in use</dt><dd>{percent(gpu.percent)}</dd>
        <dt>GPU memory in use</dt><dd>{gpu.usedMiB != null && gpu.totalMiB
          ? gpu.usedMiB + " of " + gpu.totalMiB + " MiB" : "Unavailable"}</dd>
      </div>) : <div><dt>GPU</dt><dd>Unavailable</dd></div>}
      <div><dt>Creative renderer</dt><dd>{lock(pc?.creativeLocked)}</dd></div>
      <div><dt>Local AI runs</dt><dd>{pc?.aiRunLocked ? "Possible activity" : lock(pc?.aiRunLocked)}</dd></div>
    </dl>
    <details>
      <summary>When will jobs wait?</summary>
      <p>Research, CSV, charts and inputs of 128 KiB or more wait for CPU below 85% and free memory
        of at least 2 GiB and 10%. They also wait if GPU or GPU memory reaches 90%, or a Vivienne lock is present.</p>
      <p>Missing CPU or memory readings hold these jobs. GPU and lock readings are optional.
        Locks indicate a reservation, not proof of processing. AI locks may also cover approvals or cloud runs.
        Other apps may be busy without a lock.</p>
    </details>
  </section>;
}
