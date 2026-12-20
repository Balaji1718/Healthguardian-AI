import type { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";

// Firestore owns the write queue. Keep only receipts for this tab, never a second health log.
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

export function trackCheckin(uid: string, day: string, token: string) {
  update([
    ...usePending.getState().rows.filter((r) => r.uid !== uid || r.day !== day),
    { uid, day, token },
  ]);
}

export function refreshReadings(qc: QueryClient, uid: string) {
  for (const name of [
    "checkins",
    "healthRecords",
    "verifiedMedicalResults",
    "dashboard",
    "risk",
    "baselines",
    "goals",
    "notifications",
    "guidance",
  ]) {
    void qc.invalidateQueries({ queryKey: [name, uid] });
  }
}
