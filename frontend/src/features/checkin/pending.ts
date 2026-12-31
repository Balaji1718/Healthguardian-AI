import type { QueryClient } from "@tanstack/react-query";
import { healthQueryKeys } from "@/features/health/queryKeys";
import { create } from "zustand";
import { DurableSyncQueue, type SyncQueueOperation } from "./syncQueue";

// Firestore + hg-sync-queue (IndexedDB) own durable sync state.
export type Receipt = { uid: string; day: string; token: string };
const key = "hg.checkin.pending.v1";
function restore(): Receipt[] {
  try {
    const rows = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return rows.filter(
      (r: Receipt) =>
        typeof r.uid === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(r.day) &&
        /^[a-zA-Z0-9]{20}$/.test(r.token),
    );
  } catch {
    return [];
  }
}
export const usePending = create<{ rows: Receipt[] }>(() => ({ rows: restore() }));
export function update(rows: Receipt[]) {
  usePending.setState({ rows });
  try {
    if (rows.length) sessionStorage.setItem(key, JSON.stringify(rows));
    else sessionStorage.removeItem(key);
  } catch {
    /* Restricted storage still allows in-tab tracking. */
  }
}

let cachedQueue: DurableSyncQueue | null = null;
export function getSyncQueue(): DurableSyncQueue {
  if (!cachedQueue) cachedQueue = new DurableSyncQueue();
  return cachedQueue;
}
export const useSyncQueueStore = create<{
  operations: SyncQueueOperation[];
  storageError: string | null;
}>(() => ({ operations: [], storageError: null }));

export async function hydrateSyncQueue(uid: string) {
  if (!uid) {
    useSyncQueueStore.setState({ operations: [], storageError: null });
    return;
  }
  try {
    const operations = await getSyncQueue().listForUser(uid);
    useSyncQueueStore.setState({ operations, storageError: null });
  } catch (err) {
    useSyncQueueStore.setState({
      storageError: err instanceof Error ? err.message : "Failed to load offline sync queue.",
    });
  }
}

export async function trackQueuedOperation(op: SyncQueueOperation) {
  await getSyncQueue().enqueue(op);
  await hydrateSyncQueue(op.uid);
}

export async function discardQueuedOperation(uid: string, operationId: string) {
  await getSyncQueue().discard(uid, operationId);
  await hydrateSyncQueue(uid);
}

export interface DrainSyncDeps {
  getIdToken: () => Promise<string | null>;
  commitFn: (
    idToken: string,
    input: {
      operationId: string;
      syncLeaseId: string;
      baseGeneration: number;
      day: string;
      occurrenceId?: string;
      recordedTimezone: string;
      payload: Record<string, unknown>;
      baseFieldValues?: Record<string, unknown>;
    },
  ) => Promise<{
    statusCode: number;
    ok: boolean;
    status?: string;
    code?: string;
    idempotent?: boolean;
    conflictingFields?: string[];
  }>;
  onConfirmed?: (op: SyncQueueOperation) => Promise<void> | void;
}

const activeDrains = new Map<string, Promise<void>>();

export function drainSyncQueueForUser(uid: string, deps: DrainSyncDeps): Promise<void> {
  if (!uid) return Promise.resolve();
  const inFlight = activeDrains.get(uid);
  if (inFlight) return inFlight;

  const run = (async () => {
    const queue = getSyncQueue();
    // WP07-OBS-001: Re-check for newly queued operations before releasing activeDrains
    while (true) {
      const ops = (await queue.listForUser(uid)).filter((op) => op.status === "queued");
      if (!ops.length) break;

      const idToken = await deps.getIdToken();
      if (!idToken) break;

      for (const op of ops) {
        await queue.transition(uid, op.operationId, "syncing");
        await hydrateSyncQueue(uid);
        try {
          const res = await deps.commitFn(idToken, {
            operationId: op.operationId,
            syncLeaseId: op.syncLeaseId,
            baseGeneration: op.baseGeneration,
            day: op.day,
            ...(op.occurrenceId ? { occurrenceId: op.occurrenceId } : {}),
            recordedTimezone: op.recordedTimezone,
            payload: op.payload,
            ...(op.baseFieldValues ? { baseFieldValues: op.baseFieldValues } : {}),
          });

          if (res.ok && res.status === "confirmed") {
            const confirmed = await queue.transition(uid, op.operationId, "confirmed");
            await hydrateSyncQueue(uid);
            if (deps.onConfirmed) {
              await deps.onConfirmed(confirmed);
            }
          } else if (res.statusCode === 409 || res.status === "expired_review") {
            await queue.transition(uid, op.operationId, "expired_review", {
              errorCode: res.code ?? "EXPIRED_OFFLINE_OP",
              errorMessage: "Offline edit requires user review before applying.",
              ...(res.conflictingFields ? { conflictingFields: res.conflictingFields } : {}),
            });
            await hydrateSyncQueue(uid);
          } else {
            await queue.transition(uid, op.operationId, "failed", {
              errorCode: res.code ?? `HTTP_${res.statusCode}`,
              errorMessage: "Sync failed temporarily. You can retry or export this draft.",
            });
            await hydrateSyncQueue(uid);
          }
        } catch (err) {
          await queue.transition(uid, op.operationId, "failed", {
            errorCode: "NETWORK_ERROR",
            errorMessage:
              err instanceof Error ? err.message : "Network error during synchronization.",
          });
          await hydrateSyncQueue(uid);
        }
      }
    }
  })().finally(() => {
    activeDrains.delete(uid);
  });

  activeDrains.set(uid, run);
  return run;
}

export async function retryFailedOperation(
  uid: string,
  operationId: string,
  deps: DrainSyncDeps,
): Promise<void> {
  const queue = getSyncQueue();
  const ops = await queue.listForUser(uid);
  const target = ops.find((o) => o.operationId === operationId);
  if (!target || target.status !== "failed") return;
  await queue.transition(uid, operationId, "queued");
  await hydrateSyncQueue(uid);
  await drainSyncQueueForUser(uid, deps);
}

export function subscribeSyncQueueBroadcast(uid: string, onUpdate: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  try {
    const ch = new BroadcastChannel("hg-sync-queue");
    const handler = (ev: MessageEvent<{ type?: string; uid?: string }>) => {
      if (ev.data?.type === "queue_updated" && ev.data?.uid === uid) {
        onUpdate();
      }
    };
    ch.addEventListener("message", handler);
    return () => {
      ch.removeEventListener("message", handler);
      ch.close();
    };
  } catch {
    return () => {};
  }
}

export function trackCheckin(uid: string, day: string, token: string) {
  update([
    ...usePending.getState().rows.filter((r) => r.uid !== uid || r.day !== day),
    { uid, day, token },
  ]);
}

export function refreshReadings(qc: QueryClient, uid: string) {
  for (const key of [
    healthQueryKeys.checkins(uid),
    healthQueryKeys.healthRecords(uid),
    healthQueryKeys.verifiedMedicalResults(uid),
    healthQueryKeys.analysis(uid),
    healthQueryKeys.dashboard(uid),
    healthQueryKeys.risk(uid),
    healthQueryKeys.baselines(uid),
    healthQueryKeys.goals(uid),
    healthQueryKeys.notifications(uid),
    healthQueryKeys.guidance(uid),
    healthQueryKeys.assessments(uid),
  ]) {
    void qc.invalidateQueries({ queryKey: key });
  }
}
