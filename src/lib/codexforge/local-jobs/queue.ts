import type { JobInput, Reply } from "./analysis";
import type { JobLabel } from "./history";
import { heavy, pressure, readSnapshot, requestResources, type Snapshot } from "./resources";

type Entry = { label: JobLabel; input: JobInput };
export const capacity = 8;
export type QueueView = {
  items: JobLabel[];
  paused: boolean;
  running: boolean;
  checking: boolean;
  snapshot: Snapshot | null;
  waiting: string | null;
};

export const initialQueue: QueueView = {
  items: [], paused: false, running: false, checking: false, snapshot: null, waiting: null,
};

// Only this tab's workers and in-memory inputs belong to this queue.
export class LocalQueue {
  private entries: (Entry & { heavy: boolean })[] = [];
  private worker?: Worker;
  private paused = false;
  private snapshot: Snapshot | null = null;
  private probe?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private changed: (view: QueueView) => void;
  private finished: (label: JobLabel, reply: Reply) => void;
  private discarded: (id: string) => Promise<void>;

  constructor(changed: (view: QueueView) => void, finished: (label: JobLabel, reply: Reply) => void,
    discarded: (id: string) => Promise<void>) {
    this.changed = changed;
    this.finished = finished;
    this.discarded = discarded;
  }

  add(entry: Entry) {
    if (this.entries.length >= capacity || this.entries.some(e => e.label.id === entry.label.id)) return false;
    this.entries.push({ ...entry, heavy: heavy(entry.input) });
    this.advance();
    return true;
  }

  async cancel(id: string) {
    const index = this.entries.findIndex(entry => entry.label.id === id);
    if (index < 0) return false;
    if (!index) this.terminate();
    this.entries.splice(index, 1);
    const cleanup = this.discarded(id);
    this.advance();
    await cleanup;
    return true;
  }

  pause() {
    this.paused = true;
    this.terminate();
    this.publish();
  }

  resume() {
    this.paused = false;
    this.snapshot = null;
    this.advance();
  }

  async stop() {
    this.terminate();
    const cleanup = this.entries.map(entry => this.discarded(entry.label.id));
    this.entries = [];
    this.paused = false;
    this.publish();
    await Promise.all(cleanup);
  }

  dispose() {
    clearTimeout(this.timer);
    this.probe?.abort();
    this.probe = undefined;
    this.snapshot = null;
    this.terminate();
    this.entries = [];
  }

  async refresh() {
    if (this.probe) return;
    clearTimeout(this.timer);
    const probe = this.probe = new AbortController();
    this.publish();
    const timeout = setTimeout(() => probe.abort(), 4500);
    const snapshot = await requestResources(probe.signal).catch(() => null);
    clearTimeout(timeout);
    if (this.probe !== probe) return;
    this.snapshot = snapshot;
    this.probe = undefined;
    this.timer = setTimeout(() => void this.refresh(), 10000);
    this.advance(true);
  }

  private publish() {
    const waiting = !this.paused && !this.worker && this.entries[0]?.heavy;
    this.changed({
      items: this.entries.map(entry => entry.label),
      paused: this.paused,
      running: !!this.worker,
      checking: !!this.probe,
      snapshot: this.snapshot,
      waiting: waiting ? (this.probe ? "Checking this PC" : pressure(this.snapshot)) : null,
    });
  }

  private terminate() {
    this.worker?.terminate();
    this.worker = undefined;
  }

  private advance(afterProbe = false) {
    const next = this.entries[0];
    if (!next || this.worker || this.paused) return this.publish();
    if (next.heavy) {
      if (this.probe) return this.publish();
      const reading = readSnapshot(this.snapshot);
      if (!afterProbe && (!reading || Date.now() - reading.sampledAt > 3000)) {
        void this.refresh();
        return;
      }
      if (pressure(reading)) return this.publish();
    }
    let worker: Worker | undefined;
    const finish = (reply: Reply) => {
      // A late event from a paused attempt must not finish its replacement.
      if (this.entries[0] !== next || this.worker !== worker) return;
      this.terminate();
      this.entries.shift();
      this.finished(next.label, reply);
      this.advance();
    };
    const fail = () => finish({ error: "Couldn’t run the local worker. Check browser support and try again." });
    try {
      worker = new Worker(new URL("./job.worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<Reply>) => finish(data);
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.postMessage(next.input);
      this.publish();
    } catch {
      fail();
    }
  }
}
