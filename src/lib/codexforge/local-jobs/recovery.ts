import { jobs, maxBytes, readSource, type JobInput } from "./analysis";
import { transaction, type JobLabel } from "./history";

type RecordData = JobLabel & { version: 1; savedAt: number; search: string; source: string };
export type Checkpoint = RecordData & { digest: string };
export type RecoveryRow = (JobLabel & { savedAt: number; digest: string }) | {id: string; invalid: true};
const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);

function checkFields(r: RecordData) {
  if (r.version !== 1 || !validId(r.id) || !Number.isSafeInteger(r.savedAt) || r.savedAt <= 0 ||
      !Number.isFinite(new Date(r.savedAt).getTime()) ||
      typeof r.kind !== "string" || !Object.hasOwn(jobs,r.kind) ||
      typeof r.title !== "string" || !r.title.trim() || r.title.length > 255 ||
      /[\\/\p{Cc}]/u.test(r.title) ||
      !(r.title === jobs[r.kind] + " · pasted text" || /\.(txt|csv|md)$/i.test(r.title)) ||
      typeof r.search !== "string" || r.search.length > 120 || /\p{Cc}/u.test(r.search) ||
      (r.kind !== "research" && r.search !== "") ||
      typeof r.source !== "string" || r.source.length > maxBytes) throw Error("Invalid recovery data.");
}

async function fingerprint(r: RecordData) {
  const bytes = new TextEncoder().encode(JSON.stringify([r.version,r.id,r.kind,r.title,r.savedAt,r.search,r.source]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2,"0")).join("");
}

export async function checkpoint(label: JobLabel, input: JobInput): Promise<Checkpoint> {
  if (label.kind !== input.kind) throw Error("Mismatched job type.");
  const source = await readSource(input.source);
  const data: RecordData = { ...label, version:1, savedAt:Date.now(), search:input.search, source };
  checkFields(data);
  return { ...data, digest:await fingerprint(data) };
}

export async function validate(value: unknown): Promise<Checkpoint> {
  const r = value as Checkpoint;
  if (!r || typeof r !== "object" || Object.keys(r).length !== 8 ||
      typeof r.digest !== "string" || r.digest.length !== 64) throw Error("Invalid checkpoint.");
  checkFields(r);
  await readSource(r.source);
  if (r.digest !== await fingerprint(r)) throw Error("Changed checkpoint.");
  return r;
}

// Hold an exclusive Web Lock until the owning tab finishes, cancels or disappears.
// Never queue a lock request: an old click must not run later when another tab closes.
function claim(id: string): Promise<() => void> {
  return new Promise((resolve,reject) => {
    navigator.locks.request("vivienne-local-job:" + id, { ifAvailable:true }, lock => {
      if (!lock) { reject(Error("Another tab owns this job.")); return; }
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
}

function storeCheckpoint(record: Checkpoint, limit: number) {
  return transaction("readwrite", tx => {
    const store = tx.objectStore("recovery");
    const count = store.count();
    count.onsuccess = () => {
      if (count.result >= limit) tx.abort();
      else store.add(record);
    };
    return count;
  });
}

function forget(id: string) {
  return transaction("readwrite", tx => tx.objectStore("recovery").delete(id));
}

async function restore(id: string) {
  const raw = await transaction("readonly", tx => {
    const existing = tx.objectStore("history").getKey(id);
    existing.onsuccess = () => { if (existing.result !== undefined) tx.abort(); };
    return tx.objectStore("recovery").get(id);
  });
  const record = await validate(raw);
  if (record.id !== id) throw Error("Invalid recovery ID.");
  return record;
}

async function listRecovery(limit: number): Promise<RecoveryRow[]> {
  const keys = await transaction("readonly", tx => tx.objectStore("recovery").getAllKeys(undefined, limit));
  const { held } = await navigator.locks.query();
  const rows: RecoveryRow[] = [];
  for (const id of keys) {
    if (typeof id !== "string" || held?.some(lock => lock.name === "vivienne-local-job:" + id)) continue;
    try {
      const { title, kind, savedAt, digest } = await restore(id);
      rows.push({ id, title, kind, savedAt, digest });
    } catch {
      // Only offer discard for unverified data. Never render its name, text or search.
      rows.push({ id, invalid: true });
    }
  }
  return rows.sort((a,b) => ("savedAt" in a ? a.savedAt : Infinity) - ("savedAt" in b ? b.savedAt : Infinity));
}

export type RecoveryView = {
  available: boolean;
  busy: boolean;
  rows: RecoveryRow[];
  warning: string;
};
export const emptyRecovery: RecoveryView = { available:false, busy:false, rows:[], warning:"" };

type Submission = {label: JobLabel; input: JobInput};
type Action = {start: Submission} | {resume: RecoveryRow} | {discard: RecoveryRow};

// A checkpoint is dormant, never a runnable queue entry. Only an explicit
// action can transfer it to this tab, under an exclusive per-ID lock.
export class Recovery {
  private owned = new Map<string, () => void>();
  private view = emptyRecovery;
  private generation = 0;
  private limit: number;
  private update: (view: RecoveryView) => void;

  constructor(limit: number, update: (view: RecoveryView) => void) {
    this.limit = limit;
    this.update = update;
  }

  private publish(changes: Partial<RecoveryView>) {
    this.view = { ...this.view, ...changes };
    this.update(this.view);
  }

  async refresh() {
    if (this.view.busy || !navigator.locks || !crypto.subtle) return;
    const generation = this.generation;
    this.publish({busy:true});
    try {
      const rows = await listRecovery(this.limit);
      if (this.generation === generation) this.publish({available:true, rows, warning:""});
    } catch {
      if (this.generation === generation) this.publish({available:false, warning:"Couldn’t check saved inputs. Reload to try again."});
    } finally {
      if (this.generation === generation) this.publish({busy:false});
    }
  }

  async act(action: Action, enqueue: (entry: Submission) => boolean) {
    if (!this.view.available || this.view.busy) return;
    const generation = this.generation;
    const id = "start" in action ? action.start.label.id : "resume" in action ? action.resume.id : action.discard.id;
    this.publish({busy:true, warning:""});
    let release: (() => void) | undefined;
    try {
      release = await claim(id);
      if (generation !== this.generation) return;
      if ("discard" in action) {
        await forget(id);
      } else {
        let data: Checkpoint;
        if ("start" in action) {
          data = await checkpoint(action.start.label, action.start.input);
          if (generation !== this.generation) return;
          await storeCheckpoint(data, this.limit);
        } else {
          data = await restore(id);
          if ("invalid" in action.resume || action.resume.digest !== data.digest) throw Error("Stale job.");
        }
        if (generation !== this.generation) return;
        const {kind, title, source, search} = data;
        this.owned.set(id, release);
        if (!enqueue({label:{id, title, kind}, input:{kind, source, search}})) {
          this.owned.delete(id);
          throw Error("Queue full.");
        }
        release = undefined;
      }
      if (generation === this.generation) this.publish({rows:this.view.rows.filter(row => row.id !== id)});
      return true;
    } catch {
      if (generation === this.generation) this.publish({warning:"start" in action
        ? "Couldn’t save this input. Nothing started. Check the input, browser storage and the " + this.limit + "-job recovery limit."
        : "Couldn’t use this saved input. It may have changed or be open in another tab. Check again."});
    } finally {
      release?.();
      if (generation === this.generation) this.publish({busy:false});
    }
  }

  // Detach synchronously so navigating away cannot unlock a pending write.
  async settle(id: string, save?: () => Promise<unknown>) {
    const release = this.owned.get(id);
    this.owned.delete(id);
    let committed = false;
    try {
      if (save) {
        await save();
        committed = true;
      }
    } finally {
      if (release) {
        if (!committed) {
          try { await forget(id); }
          catch { this.publish({warning:"Couldn’t clear a saved input. Check again and discard it before leaving."}); }
        }
        release();
      }
    }
  }

  dispose() {
    this.generation++;
    this.view = emptyRecovery;
    for (const release of this.owned.values()) release();
    this.owned.clear();
  }
}
