import {
  checkinIdForDate,
  createNotification,
  listNotifications,
  updateNotification,
} from "@/services/firebase/repositories";
import { getCurrentUserIdToken } from "@/services/firebase/auth";
import type { AppNotification } from "@/models";
import type { DetectedPattern } from "@/features/healthRisk/engine";

/** Notifications are persisted and deduplicated by the backend before push delivery.
 * The queue requires an external scheduler when hosting can sleep.
 */

export function notificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<
  NotificationPermission | "unsupported"
> {
  if (typeof Notification === "undefined") return "unsupported";
  try {
    const result = await Notification.requestPermission();
    window.dispatchEvent(new Event("healthguardian:notification-permission"));
    return result;
  } catch {
    return "unsupported";
  }
}

const APP_NOTIFICATION_ICON = "/pwa-192.png";

export async function showBrowserNotification(title: string, body: string): Promise<boolean> {
  if (typeof window === "undefined" || typeof Notification === "undefined") return false;
  if (Notification.permission !== "granted") return false;

  // 1. Try Service Worker showNotification (works on mobile Chrome, Android PWA, modern mobile browsers)
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
      ]);
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, {
          body,
          icon: APP_NOTIFICATION_ICON,
          badge: APP_NOTIFICATION_ICON,
          // @ts-expect-error vibrate is supported in service worker notifications on mobile
          vibrate: [200, 100, 200],
          tag: "healthguardian-alert",
          data: { url: "/app/notifications" },
        });
        return true;
      }
    } catch {
      // Fall through to Desktop Notification constructor
    }
  }

  // 2. Desktop Notification API fallback
  try {
    const notif = new Notification(title, {
      body,
      icon: APP_NOTIFICATION_ICON,
      tag: "healthguardian-alert",
    });
    notif.onclick = () => {
      window.focus();
      if (window.location.pathname !== "/app/notifications") {
        window.location.href = "/app/notifications";
      }
    };
    return true;
  } catch {
    return false;
  }
}

export async function dispatchServerPush(
  uid: string,
  title: string,
  body: string,
  data: Record<string, string> = {},
): Promise<{ ok: boolean; delivered?: boolean; reason?: string }> {
  try {
    const idToken = await getCurrentUserIdToken();
    const res = await fetch("/api/notifications/dispatch-push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ uid, title, body, data }),
    });
    if (!res.ok) {
      return { ok: false, reason: "http_" + res.status };
    }
    const json = await res.json();
    return { ok: Boolean(json.ok), delivered: Boolean(json.delivered), reason: json.reason };
  } catch (err) {
    return { ok: false, reason: (err as Error).message };
  }
}

export async function scheduleServerTestPush(
  uid: string,
  delaySeconds = 10,
  lang = "en",
): Promise<{ ok: boolean; message?: string }> {
  try {
    const idToken = await getCurrentUserIdToken();
    const res = await fetch("/api/notifications/schedule-test-push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({ uid, delaySeconds, lang }),
    });
    if (!res.ok) return { ok: false, message: "Could not schedule server push." };
    const json = await res.json();
    return { ok: Boolean(json.ok), message: json.message };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function pushNotification(
  uid: string,
  n: Omit<AppNotification, "status"> & { status?: AppNotification["status"] },
) {
  const idToken = await getCurrentUserIdToken();
  const res = await fetch("/api/notifications/events", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken || ""}` },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      uid,
      title: n.title,
      message: n.message,
      type: n.type,
      category: n.category,
      priority: n.priority,
      dueAt: n.scheduledAt ? new Date(n.scheduledAt as Date).getTime() : undefined,
      eventKey: n.id || `${n.type}:${n.category}:${checkinIdForDate(new Date())}`,
    }),
  });
  if (!res.ok) throw new Error(`Notification save failed: ${res.status}`);
  return (await res.json()).id as string;
}

export async function sendTestNotification(uid: string, lang = "en"): Promise<boolean> {
  const titles: Record<string, string> = {
    en: "HealthGuardian AI Notification Test",
    ta: "HealthGuardian AI அறிவிப்பு சோதனை",
    hi: "HealthGuardian AI अधिसूचना परीक्षण",
  };
  const bodies: Record<string, string> = {
    en: "Notifications are working properly on this device. You will receive health reminders and trend insights here.",
    ta: "இந்தச் சாதனத்தில் அறிவிப்புகள் சரியாகச் செயல்படுகின்றன. உங்கள் சுகாதார நினைவூட்டல்கள் இங்கே தோன்றும்.",
    hi: "इस डिवाइस पर सूचनाएं ठीक से काम कर रही हैं। உங்களுக்கு சுகாதார நினைவூட்டல்கள் இங்கே தோன்றும்.",
  };

  const title = titles[lang] || titles["en"] || "HealthGuardian AI Notification Test";
  const message =
    bodies[lang] || bodies["en"] || "Notifications are working properly on this device.";

  // 1. Dispatch real server FCM push through Google push servers to registered device tokens
  const serverPush = await dispatchServerPush(uid, title, message, {
    type: "test_alert",
    url: "/app/notifications",
  });

  // 2. Also trigger local browser notification for immediate active window response
  const localDelivered = serverPush.ok ? false : await showBrowserNotification(title, message);
  const delivered = Boolean(serverPush.delivered || localDelivered);

  if (uid) {
    await createNotification(uid, {
      type: "reminder",
      category: "lifestyle",
      title,
      message,
      priority: "low",
      status: delivered ? "delivered" : "pending",
      ...(delivered ? { deliveredAt: new Date() } : {}),
    } as AppNotification);
  }
  return delivered;
}

export function scheduleDelayedNotification(
  uid: string,
  delaySeconds = 10,
  lang = "en",
  onDelivered?: (delivered: boolean) => void,
): void {
  void scheduleServerTestPush(uid, delaySeconds, lang).then((res) => {
    onDelivered?.(res.ok);
  });
}

const DEDUPE_KEY = "hg_pattern_alerts";

/** Context-aware alerts, deduplicated per day so we never spam the user. */
export async function syncPatternNotifications(uid: string, patterns: DetectedPattern[]) {
  if (typeof window === "undefined") return;
  const today = checkinIdForDate(new Date());
  let seen: Record<string, string> = {};
  try {
    seen = JSON.parse(window.localStorage.getItem(DEDUPE_KEY) ?? "{}") as Record<string, string>;
  } catch {
    seen = {};
  }
  for (const p of patterns
    .filter((x) => x.severity >= 1)
    .sort((a, b) => b.severity - a.severity)
    .slice(0, 1)) {
    const key = `${uid}:${p.factor}`;
    if (seen[key] === today) continue;
    seen[key] = today;
    await pushNotification(uid, {
      type: "pattern_alert",
      category: p.category,
      title: "Something in your health data may need attention",
      message: "Open HealthGuardian to review the pattern we noticed in your recent entries.",
      priority: p.severity === 2 ? "high" : "medium",
    });
  }
  window.localStorage.setItem(DEDUPE_KEY, JSON.stringify(seen));
}

export async function markRead(uid: string, id: string) {
  await updateNotification(uid, id, { status: "read" });
}

export async function dismiss(uid: string, id: string) {
  await updateNotification(uid, id, { status: "dismissed" });
}

export const loadNotifications = listNotifications;
