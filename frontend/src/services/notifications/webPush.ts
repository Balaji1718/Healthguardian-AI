import {
  getMessaging,
  getToken,
  isSupported,
  onMessage,
  type MessagePayload,
} from "firebase/messaging";
import { getFirebaseApp } from "@/services/firebase/config";

import { getCurrentUserIdToken } from "@/services/firebase/auth";

const vapidKey = import.meta.env["VITE_FIREBASE_VAPID_KEY"] as string | undefined;
const LEGACY_TOKEN_KEY = "hg_push_token";
const tokenKeyForUid = (uid: string) => `hg_push_token:${uid}`;

export async function unsubscribeWebPush(uid?: string) {
  let token: string | null = null;
  try {
    token =
      (uid ? localStorage.getItem(tokenKeyForUid(uid)) : null) ||
      localStorage.getItem(LEGACY_TOKEN_KEY);
  } catch {
    return;
  }
  if (!token) return;
  try {
    const idToken = await getCurrentUserIdToken();
    const res = await fetch("/api/notifications/tokens/revoke", {
      method: "POST",
      signal: AbortSignal.timeout(3000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken || ""}` },
      body: JSON.stringify({ token }),
    });
    if (!res.ok) {
      console.warn("Could not unsubscribe device token on server:", res.status);
    }
  } catch (err) {
    // Bounded <=3s timeout: offline/failed unregister must never block logout
    console.warn("Push token unregister skipped during logout:", err);
  } finally {
    try {
      if (uid) localStorage.removeItem(tokenKeyForUid(uid));
      localStorage.removeItem(LEGACY_TOKEN_KEY);
    } catch {
      /* Ignore */
    }
  }
}

export async function registerWebPush(uid: string): Promise<{
  ok: boolean;
  token?: string;
  reason?: string;
}> {
  if (typeof window === "undefined" || !vapidKey || !("serviceWorker" in navigator)) {
    return { ok: false, reason: "web_push_not_configured" };
  }

  if (!(await isSupported())) return { ok: false, reason: "browser_not_supported" };

  const permission = Notification.permission;
  if (permission !== "granted") return { ok: false, reason: "permission_not_granted" };

  try {
    const existingReg = await navigator.serviceWorker.getRegistration("/sw.js");
    const registration =
      existingReg ?? (await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }));
    const messaging = getMessaging(getFirebaseApp());
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: registration,
    });

    if (!token) return { ok: false, reason: "token_unavailable" };

    const idToken = await getCurrentUserIdToken();
    const res = await fetch("/api/notifications/tokens/register", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken || ""}` },
      body: JSON.stringify({ token, origin: window.location.origin }),
    });
    if (!res.ok) throw new Error("Server registration failed");
    localStorage.setItem(tokenKeyForUid(uid), token);
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    return { ok: true, token };
  } catch (error) {
    console.warn("Web push registration failed:", error);
    return { ok: false, reason: "registration_failed" };
  }
}

export async function ensureWebPushSubscribed(uid: string): Promise<boolean> {
  if (typeof window === "undefined" || typeof Notification === "undefined" || !uid) return false;
  if (Notification.permission === "granted") {
    const res = await registerWebPush(uid);
    return res.ok;
  }
  return false;
}

export async function listenForForegroundPush(
  onNotification: (payload: MessagePayload) => void,
): Promise<(() => void) | null> {
  if (typeof window === "undefined" || !(await isSupported())) return null;

  try {
    const messaging = getMessaging(getFirebaseApp());
    return onMessage(messaging, onNotification);
  } catch (error) {
    console.warn("Foreground push listener unavailable:", error);
    return null;
  }
}
