import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePending, update, type Receipt, refreshReadings } from "./pending";
import { toast } from "sonner";
import { translate, useTranslation } from "@/locales/i18n";
import { useAppStore } from "@/store/app";
import { observeCheckin, refreshCheckin } from "@/services/firebase/repositories";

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

export function CheckinSync({ uid }: { uid: string }) {
  const rows = usePending((s) => s.rows);
  return (
    <>
      {rows
        .filter((r) => r.uid === uid)
        .map((receipt) => (
          <PendingDay key={receipt.token} receipt={receipt} />
        ))}
    </>
  );
}
