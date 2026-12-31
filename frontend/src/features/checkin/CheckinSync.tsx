import { useCallback, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getAuth } from "firebase/auth";
import {
  usePending,
  update,
  type Receipt,
  refreshReadings,
  useSyncQueueStore,
  hydrateSyncQueue,
  discardQueuedOperation,
  drainSyncQueueForUser,
  retryFailedOperation,
  subscribeSyncQueueBroadcast,
} from "./pending";
import { exportPendingDraftJson, type SyncQueueOperation } from "./syncQueue";
import { toast } from "sonner";
import { translate, useTranslation } from "@/locales/i18n";
import { useAppStore } from "@/store/app";
import {
  commitQueuedCheckin,
  observeCheckin,
  refreshCheckin,
} from "@/services/firebase/repositories";
import type { DailyCheckin } from "@/models";

function PendingDay({ receipt }: { receipt: Receipt }) {
  const qc = useQueryClient();
  const { t } = useTranslation();
  const { uid, day, token } = receipt;
  useEffect(() => {
    let active = true;
    const stop = observeCheckin(uid, day, token, (data) => {
      const state = useAppStore.getState();
      const rows = usePending.getState().rows;
      if (!active || state.user?.uid !== uid || !rows.includes(receipt)) return;
      update(rows.filter((r) => r !== receipt));
      refreshReadings(qc, uid);
      if (!data) {
        toast.error(day + " · " + translate(state.language, "checkin.unconfirmed"), {
          duration: Infinity,
          closeButton: true,
        });
        return;
      }
      toast.success(day + " · " + translate(state.language, "checkin.confirmed"));
      void refreshCheckin(uid, new Date(day + "T00:00:00"), data).then(() => {
        for (const name of ["goals", "notifications"])
          void qc.invalidateQueries({ queryKey: [name, uid] });
      });
    });
    return () => {
      active = false;
      stop();
    };
  }, [qc, receipt, uid, day, token]);
  return (
    <div role="status" className="mb-3 rounded-md border bg-muted p-3 text-sm">
      {day} · {t("checkin.pending")}
    </div>
  );
}

function ReviewOperationCard({
  op,
  onRetry,
}: {
  op: SyncQueueOperation;
  onRetry: (operationId: string) => void;
}) {
  const handleExport = () => {
    const json = exportPendingDraftJson(op);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `healthguardian-pending-${op.day}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="alert"
      className="mb-3 flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-950 dark:text-amber-100"
    >
      <div className="font-medium">
        {op.day} · Sync requires review ({op.errorCode ?? op.status})
      </div>
      <div className="text-xs opacity-85">
        {op.errorMessage ||
          "This offline check-in could not be applied automatically under DEC-034 safety rules."}
      </div>
      <div className="flex flex-wrap gap-2">
        {op.status === "failed" && (
          <button
            type="button"
            onClick={() => onRetry(op.operationId)}
            className="rounded border border-primary/40 px-2.5 py-1 text-xs font-medium hover:bg-primary/10"
          >
            Retry Sync
          </button>
        )}
        <button
          type="button"
          onClick={handleExport}
          className="rounded border border-amber-600/40 px-2.5 py-1 text-xs font-medium hover:bg-amber-500/20"
        >
          Export Pending JSON
        </button>
        <button
          type="button"
          onClick={() => void discardQueuedOperation(op.uid, op.operationId)}
          className="rounded border border-destructive/40 px-2.5 py-1 text-xs font-medium text-destructive hover:bg-destructive/10"
        >
          Discard Draft
        </button>
      </div>
    </div>
  );
}

export function CheckinSync({ uid }: { uid: string }) {
  const qc = useQueryClient();
  const rows = usePending((s) => s.rows);
  const operations = useSyncQueueStore((s) => s.operations);
  const storageError = useSyncQueueStore((s) => s.storageError);

  const buildDrainDeps = useCallback(
    () => ({
      getIdToken: async () => {
        const user = getAuth().currentUser;
        if (!user || user.uid !== uid) return null;
        return user.getIdToken();
      },
      commitFn: commitQueuedCheckin,
      onConfirmed: async (op: SyncQueueOperation) => {
        refreshReadings(qc, uid);
        const state = useAppStore.getState();
        toast.success(op.day + " · " + translate(state.language, "checkin.confirmed"));
        await refreshCheckin(
          uid,
          new Date(op.day + "T00:00:00"),
          op.payload as Partial<DailyCheckin>,
        );
        for (const name of ["goals", "notifications"]) {
          void qc.invalidateQueries({ queryKey: [name, uid] });
        }
      },
    }),
    [qc, uid],
  );

  useEffect(() => {
    const runDrain = () => {
      void hydrateSyncQueue(uid).then(() => drainSyncQueueForUser(uid, buildDrainDeps()));
    };
    runDrain();
    const stopBroadcast = subscribeSyncQueueBroadcast(uid, runDrain);
    if (typeof window !== "undefined") {
      window.addEventListener("online", runDrain);
      return () => {
        window.removeEventListener("online", runDrain);
        stopBroadcast();
      };
    }
    return stopBroadcast;
  }, [uid, buildDrainDeps]);

  const hasQueuedForUser = operations.some((op) => op.uid === uid && op.status === "queued");

  useEffect(() => {
    if (hasQueuedForUser) {
      void drainSyncQueueForUser(uid, buildDrainDeps());
    }
  }, [uid, hasQueuedForUser, buildDrainDeps]);

  const queuedOrSyncing = operations.filter(
    (op) => op.uid === uid && (op.status === "queued" || op.status === "syncing"),
  );
  const reviewOps = operations.filter(
    (op) => op.uid === uid && (op.status === "expired_review" || op.status === "failed"),
  );

  return (
    <>
      {storageError && (
        <div
          role="alert"
          className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          Offline sync queue storage error: {storageError}
        </div>
      )}
      {rows
        .filter((r) => r.uid === uid)
        .map((receipt) => (
          <PendingDay key={receipt.token} receipt={receipt} />
        ))}
      {queuedOrSyncing.map((op) => (
        <div
          key={op.operationId}
          role="status"
          className="mb-3 rounded-md border bg-muted p-3 text-sm"
        >
          {op.day} · {op.status === "syncing" ? "Syncing..." : "Queued for sync"}
        </div>
      ))}
      {reviewOps.map((op) => (
        <ReviewOperationCard
          key={op.operationId}
          op={op}
          onRetry={(opId) => void retryFailedOperation(uid, opId, buildDrainDeps())}
        />
      ))}
    </>
  );
}
