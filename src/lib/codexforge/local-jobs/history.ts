import type { Kind, Output } from "./analysis";

export type JobLabel = { id: string; title: string; kind: Kind };
export type Saved = JobLabel & { finished: number; summary: string };

// Recovery and results share a transaction so a committed result is never replayable.
export async function transaction<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("vivienne-local-jobs", 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (!oldVersion) {
        request.result.createObjectStore("history", { keyPath: "id" });
        request.result.createObjectStore("outputs");
      }
      request.result.createObjectStore("recovery", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["history", "outputs", "recovery"], mode);
      tx.onabort = () => reject(tx.error);
      try {
        const request = work(tx);
        tx.oncomplete = () => resolve(request.result);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export function listResults(): Promise<Saved[]> {
  return transaction("readonly", tx => tx.objectStore("history").getAll());
}

export function readResult(id: string): Promise<Output | undefined> {
  return transaction("readonly", tx => tx.objectStore("outputs").get(id));
}

export function saveResult(label: Saved, output: Output) {
  return transaction("readwrite", tx => {
    tx.objectStore("outputs").add(output, label.id);
    tx.objectStore("recovery").delete(label.id);
    return tx.objectStore("history").add(label);
  });
}

export function removeResult(id: string) {
  return transaction("readwrite", tx => {
    tx.objectStore("outputs").delete(id);
    return tx.objectStore("history").delete(id);
  });
}
