export type SyncOperationStatus =
  "queued" | "syncing" | "confirmed" | "failed" | "expired_review" | "discarded";

export interface SyncQueueOperation {
  uid: string;
  operationId: string;
  syncLeaseId: string;
  baseGeneration: number;
  entityType: "checkin";
  entityKey: string;
  day: string;
  occurrenceId?: string;
  recordedTimezone: string;
  payload: Record<string, unknown>;
  baseFieldValues?: Record<string, unknown>;
  status: SyncOperationStatus;
  errorCode?: string;
  errorMessage?: string;
  conflictingFields?: string[];
  createdAtIso: string;
  updatedAtIso: string;
}

const DB_NAME = "hg-sync-queue-db";
const STORE_NAME = "operations";
const LS_KEY = "hg.sync.queue.v1";

function compositeKey(uid: string, operationId: string): string {
  return `${uid}:${operationId}`;
}

function broadcastUpdate(uid: string) {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel("hg-sync-queue");
      ch.postMessage({ type: "queue_updated", uid });
      ch.close();
    }
  } catch {
    /* BroadcastChannel is optional */
  }
}

export interface QueueStorageDriver {
  getAll(): Promise<SyncQueueOperation[]>;
  put(op: SyncQueueOperation): Promise<void>;
  remove(uid: string, operationId: string): Promise<void>;
}

function createLocalStorageDriver(): QueueStorageDriver {
  return {
    async getAll() {
      const raw = globalThis.localStorage?.getItem(LS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as SyncQueueOperation[]) : [];
    },
    async put(op) {
      const rows = await this.getAll();
      const idx = rows.findIndex((r) => r.uid === op.uid && r.operationId === op.operationId);
      if (idx >= 0) rows[idx] = op;
      else rows.push(op);
      globalThis.localStorage?.setItem(LS_KEY, JSON.stringify(rows));
    },
    async remove(uid, operationId) {
      const rows = (await this.getAll()).filter(
        (r) => !(r.uid === uid && r.operationId === operationId),
      );
      if (rows.length) globalThis.localStorage?.setItem(LS_KEY, JSON.stringify(rows));
      else globalThis.localStorage?.removeItem(LS_KEY);
    },
  };
}

function createIndexedDbDriver(): QueueStorageDriver {
  const openDb = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const req = globalThis.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "storageKey" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed."));
    });

  return {
    async getAll() {
      const db = await openDb();
      try {
        return await new Promise<SyncQueueOperation[]>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAll();
          req.onsuccess = () => {
            const rows = Array.isArray(req.result) ? req.result : [];
            resolve(
              rows.map((r) => {
                const copy = { ...r } as Record<string, unknown>;
                delete copy["storageKey"];
                return copy as unknown as SyncQueueOperation;
              }),
            );
          };
          req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed."));
        });
      } finally {
        db.close();
      }
    },
    async put(op) {
      const db = await openDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          const req = store.put({ ...op, storageKey: compositeKey(op.uid, op.operationId) });
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error ?? new Error("IndexedDB write failed."));
        });
      } finally {
        db.close();
      }
    },
    async remove(uid, operationId) {
      const db = await openDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          const req = store.delete(compositeKey(uid, operationId));
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error ?? new Error("IndexedDB delete failed."));
        });
      } finally {
        db.close();
      }
    },
  };
}

export function getDefaultSyncQueueDriver(): QueueStorageDriver {
  if (typeof globalThis.indexedDB !== "undefined") {
    return createIndexedDbDriver();
  }
  return createLocalStorageDriver();
}

async function withTabLock<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  const locks = (
    globalThis.navigator as
      { locks?: { request: (name: string, cb: () => Promise<T>) => Promise<T> } } | undefined
  )?.locks;
  if (locks && typeof locks.request === "function") {
    return locks.request(`hg-sync-queue:${uid}`, fn);
  }
  return fn();
}

export class DurableSyncQueue {
  private readonly driver: QueueStorageDriver;

  constructor(driver: QueueStorageDriver = getDefaultSyncQueueDriver()) {
    this.driver = driver;
  }

  async listForUser(uid: string): Promise<SyncQueueOperation[]> {
    if (!uid) return [];
    const all = await this.driver.getAll();
    return all.filter((op) => op.uid === uid);
  }

  async enqueue(op: SyncQueueOperation): Promise<SyncQueueOperation> {
    if (!op.uid || !op.operationId || !op.syncLeaseId) {
      throw new Error("INVALID_SYNC_OP: uid, operationId, and syncLeaseId are required.");
    }
    return withTabLock(op.uid, async () => {
      const existing = (await this.listForUser(op.uid)).find(
        (r) => r.operationId === op.operationId,
      );
      if (existing && existing.syncLeaseId !== op.syncLeaseId) {
        // DEC-034 TC-SYNC-02: Never silently renew or replace the lease on an existing operationId
        throw new Error(
          "IMMUTABLE_SYNC_LEASE: Cannot replace syncLeaseId on an existing operationId.",
        );
      }
      await this.driver.put(op);
      broadcastUpdate(op.uid);
      return op;
    });
  }

  async transition(
    uid: string,
    operationId: string,
    nextStatus: SyncOperationStatus,
    details?: {
      errorCode?: string;
      errorMessage?: string;
      conflictingFields?: string[];
      syncLeaseId?: string;
    },
  ): Promise<SyncQueueOperation> {
    return withTabLock(uid, async () => {
      const existing = (await this.listForUser(uid)).find((r) => r.operationId === operationId);
      if (!existing) {
        throw new Error(`SYNC_OP_NOT_FOUND: ${operationId}`);
      }
      if (details?.syncLeaseId && details.syncLeaseId !== existing.syncLeaseId) {
        throw new Error(
          "IMMUTABLE_SYNC_LEASE: Cannot replace syncLeaseId on an existing operationId.",
        );
      }
      const updated: SyncQueueOperation = {
        ...existing,
        status: nextStatus,
        updatedAtIso: new Date().toISOString(),
        ...(details?.errorCode !== undefined ? { errorCode: details.errorCode } : {}),
        ...(details?.errorMessage !== undefined ? { errorMessage: details.errorMessage } : {}),
        ...(details?.conflictingFields !== undefined
          ? { conflictingFields: details.conflictingFields }
          : {}),
      };
      await this.driver.put(updated);
      broadcastUpdate(uid);
      return updated;
    });
  }

  async discard(uid: string, operationId: string): Promise<SyncQueueOperation> {
    return this.transition(uid, operationId, "discarded");
  }

  async remove(uid: string, operationId: string): Promise<void> {
    await withTabLock(uid, async () => {
      await this.driver.remove(uid, operationId);
      broadcastUpdate(uid);
    });
  }
}

export function exportPendingDraftJson(op: SyncQueueOperation): string {
  return JSON.stringify(
    {
      format: "hg-pending-draft-v1",
      exportedAt: new Date().toISOString(),
      operationId: op.operationId,
      day: op.day,
      status: op.status,
      errorCode: op.errorCode ?? null,
      payload: op.payload,
    },
    null,
    2,
  );
}
