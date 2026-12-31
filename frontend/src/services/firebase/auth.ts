import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reauthenticateWithCredential,
  EmailAuthProvider,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import { clearIndexedDbPersistence, terminate } from "firebase/firestore";
import { getDb, getFirebaseAuth } from "./config";
import { ensureUserRoot } from "./repositories";
import {
  adoptPendingDeviceMode,
  clearDeviceModeForUser,
  clearPendingDeviceMode,
  getDeviceMode,
  type DeviceMode,
} from "@/services/localStorage/deviceMode";
import { cacheClear, deleteAllLocalDocuments } from "@/services/localStorage/documents";
import { removeFolderHandle } from "@/services/localStorage/folderAccess";
import { getSyncQueue } from "@/features/checkin/pending";
import type { SyncQueueOperation } from "@/features/checkin/syncQueue";

export { getFirebaseAuth };

export async function register(
  email: string,
  password: string,
  displayName: string,
  deviceMode?: DeviceMode,
) {
  const auth = getFirebaseAuth();
  const mode = deviceMode ?? getDeviceMode();
  try {
    await setPersistence(
      auth,
      mode === "trusted" ? browserLocalPersistence : browserSessionPersistence,
    );
  } catch (err) {
    console.warn("Could not set Firebase Auth persistence:", err);
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (displayName) await updateProfile(cred.user, { displayName });
    adoptPendingDeviceMode(cred.user.uid);
    await ensureUserRoot(cred.user.uid, email, displayName || email.split("@")[0]!);
    return cred.user;
  } catch (err) {
    // WP05-OBS-007: Clear pending device mode on registration failure
    clearPendingDeviceMode();
    throw err;
  }
}

export async function login(email: string, password: string, deviceMode?: DeviceMode) {
  const auth = getFirebaseAuth();
  const mode = deviceMode ?? getDeviceMode();
  try {
    await setPersistence(
      auth,
      mode === "trusted" ? browserLocalPersistence : browserSessionPersistence,
    );
  } catch (err) {
    console.warn("Could not set Firebase Auth persistence:", err);
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    adoptPendingDeviceMode(cred.user.uid);
    await ensureUserRoot(cred.user.uid, cred.user.email ?? email, cred.user.displayName ?? "");
    return cred.user;
  } catch (err) {
    clearPendingDeviceMode();
    throw err;
  }
}

export async function getUnsyncedOperationsForLogout(uid: string): Promise<SyncQueueOperation[]> {
  if (!uid) return [];
  try {
    const ops = await getSyncQueue().listForUser(uid);
    return ops.filter(
      (op) =>
        op.status === "queued" ||
        op.status === "syncing" ||
        op.status === "failed" ||
        op.status === "expired_review",
    );
  } catch {
    return [];
  }
}

export async function clearSharedDeviceLocalState(uid: string): Promise<void> {
  if (!uid) return;
  await Promise.allSettled([
    deleteAllLocalDocuments(uid),
    cacheClear(uid),
    removeFolderHandle(uid),
  ]);
  try {
    const ops = await getSyncQueue().listForUser(uid);
    for (const op of ops) {
      await getSyncQueue().remove(uid, op.operationId);
    }
  } catch {
    /* Best-effort queue wipe */
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(`hg.sync.lease.${uid}`);
      localStorage.removeItem(`hasCompletedGuide:${uid}`);
      localStorage.removeItem("hasCompletedGuide");
      localStorage.removeItem(`hg_push_token:${uid}`);
      localStorage.removeItem("hg_push_token");
      const draftIdxRaw = localStorage.getItem(`hg:report-drafts:${uid}`);
      if (draftIdxRaw) {
        try {
          const ids = JSON.parse(draftIdxRaw);
          if (Array.isArray(ids)) {
            for (const id of ids) {
              if (typeof id === "string") localStorage.removeItem(`hg:report-draft:${uid}:${id}`);
            }
          }
        } catch {
          /* Ignore malformed draft index */
        }
        localStorage.removeItem(`hg:report-drafts:${uid}`);
      }
    }
  } catch {
    /* Ignore restricted storage */
  }
  clearDeviceModeForUser(uid);
  try {
    const db = getDb();
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch {
    /* Multi-tab or uninitialized Firestore cache may skip IDB clear */
  }
}

export const logout = async (options?: {
  uid?: string;
  discardUnsynced?: boolean;
  mode?: DeviceMode;
  onSharedReset?: () => void;
}) => {
  const uid = options?.uid ?? getFirebaseAuth().currentUser?.uid ?? "";
  const mode = options?.mode ?? getDeviceMode(uid);

  const { unsubscribeWebPush } = await import("@/services/notifications/webPush");
  await Promise.race([
    unsubscribeWebPush(uid).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);

  if (uid && (options?.discardUnsynced || mode === "shared")) {
    try {
      const ops = await getSyncQueue().listForUser(uid);
      for (const op of ops) {
        if (mode === "shared") {
          await getSyncQueue().remove(uid, op.operationId);
        } else if (op.status !== "confirmed" && op.status !== "discarded") {
          await getSyncQueue().discard(uid, op.operationId);
        }
      }
    } catch {
      /* Do not block logout */
    }
  }

  await signOut(getFirebaseAuth());
  clearPendingDeviceMode();

  if (uid && mode === "shared") {
    await clearSharedDeviceLocalState(uid);
    if (options?.onSharedReset) {
      options.onSharedReset();
    } else if (typeof window !== "undefined" && window.location?.replace) {
      window.location.replace("/auth");
    }
  }
};

export async function sendPasswordResetOtp(email: string) {
  const res = await fetch("/api/auth/otp/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  return res.json() as Promise<{
    ok: boolean;
    message?: string;
    error?: string;
    cooldownRemainingSeconds?: number;
    expiresInSeconds?: number;
  }>;
}

export async function verifyPasswordResetOtp(email: string, otp: string) {
  const res = await fetch("/api/auth/otp/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, otp }),
  });
  return res.json() as Promise<{
    ok: boolean;
    resetSessionToken?: string;
    message?: string;
    error?: string;
    attemptsLeft?: number;
  }>;
}

export async function resetPasswordWithToken(resetSessionToken: string, newPassword: string) {
  const res = await fetch("/api/auth/otp/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ resetSessionToken, newPassword }),
  });
  return res.json() as Promise<{
    ok: boolean;
    message?: string;
    error?: string;
  }>;
}

export const resetPassword = (email: string) => sendPasswordResetOtp(email);

export const watchAuth = (cb: (u: User | null) => void) =>
  onAuthStateChanged(getFirebaseAuth(), cb);

/**
 * Re-authenticate with password and force-refresh the Firebase ID token so
 * server-side `auth_time <= 5m` verification succeeds on POST /api/account/delete.
 */
export async function reauthenticateWithPassword(password: string) {
  const auth = getFirebaseAuth();
  const user = auth.currentUser;
  if (!user?.email) throw new Error("Not signed in");
  const cred = EmailAuthProvider.credential(user.email, password);
  await reauthenticateWithCredential(user, cred);
  const idToken = await user.getIdToken(true);
  return { user, idToken };
}

/**
 * WP-02 (GAP-001B): Reauth-first account deletion.
 * Password reauthentication MUST succeed before any server or local deletion runs.
 */
export async function deleteAccount(password: string, options?: { onReset?: () => void }) {
  const { user, idToken } = await reauthenticateWithPassword(password);

  const { unsubscribeWebPush } = await import("@/services/notifications/webPush");
  await Promise.race([
    unsubscribeWebPush(user.uid).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);

  const res = await fetch("/api/account/delete", {
    method: "POST",
    signal: AbortSignal.timeout(30000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(
      body.error || `ACCOUNT_DELETE_INCOMPLETE: Account deletion failed (${res.status}).`,
    );
  }

  await signOut(getFirebaseAuth()).catch(() => {});
  clearPendingDeviceMode();
  await clearSharedDeviceLocalState(user.uid);
  if (options?.onReset) {
    options.onReset();
  } else if (typeof window !== "undefined" && window.location?.replace) {
    window.location.replace("/");
  }
}

export async function getCurrentUserIdToken(): Promise<string | null> {
  const user = getFirebaseAuth().currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}
